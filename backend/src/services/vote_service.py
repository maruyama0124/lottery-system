"""投票サービス (REQ-004)"""
from sqlalchemy.orm import Session

from src.core.datetime_utils import utcnow
from src.core.errors import AppError, ConflictError, ForbiddenError
from src.db.models import User
from src.repositories.practice_repository import PracticeMonthRepository, PracticeRepository
from src.repositories.vote_repository import VoteRepository
from src.schemas.votes import VoteStatus
from src.services.practice_service import PracticeService


class VoteService:
    def __init__(self, db: Session) -> None:
        self.months = PracticeMonthRepository(db)
        self.practice_service = PracticeService(db)
        self.practices = PracticeRepository(db)
        self.votes = VoteRepository(db)

    def get_my_votes(self, user: User, pm_id: str) -> VoteStatus:
        pm = self.practice_service.get_month_for(user, pm_id)
        practices = self.practices.list_by_month(pm.id)
        practice_ids = [p.id for p in practices]
        voted = [
            v.practice_id
            for v in self.votes.list_user_votes(user.id, practice_ids)
            if not v.is_deleted
        ]
        locked = [p.id for p in practices if p.is_assignment_locked]
        has_votable_day = any(
            not p.is_assignment_locked and (
                user.is_manager or p.allowed_grades is None or user.grade in p.allowed_grades
            ) for p in practices
        )
        editable = (
            pm.gender == user.gender and not user.is_observer and user.is_approved
            and pm.vote_starts_at <= utcnow() <= pm.vote_ends_at
            and has_votable_day and (pm.status != "published" or bool(locked))
        )
        return VoteStatus(
            practice_month_id=pm.id, voted_practice_ids=sorted(voted),
            locked_practice_ids=sorted(locked), editable=editable
        )

    def update_my_votes(self, user: User, pm_id: str, practice_ids: list[str]) -> None:
        """投票の全置換 (REQ-004.2)。受付期間外は 409 (REQ-004.3)"""
        pm = self.practice_service.get_month_for(user, pm_id)
        # 閲覧は異性の月も可 (D-038) だが、投票は自分の性別グループに限る
        if pm.gender != user.gender:
            raise ForbiddenError("自分の性別グループ以外には投票できません")
        # 閲覧専用アカウント (D-039) は投票できない
        if user.is_observer:
            raise ForbiddenError("閲覧専用アカウントは投票できません")
        # 管理者の承認前は投票できない (D-077)
        if not user.is_approved:
            raise ForbiddenError("管理者の承認後に投票できます")
        self.months.refresh_for_update(pm)
        now = utcnow()
        if now < pm.vote_starts_at:
            raise ConflictError("投票受付はまだ開始されていません")
        if now > pm.vote_ends_at:
            raise ConflictError("投票は締め切られました")

        month_practices = {p.id: p for p in self.practices.list_by_month(pm.id)}
        if pm.status == "published" and not any(p.is_assignment_locked for p in month_practices.values()):
            raise ConflictError("公開済みの月の投票は変更できません")
        selected = set(practice_ids)
        unknown = selected - set(month_practices)
        if unknown:
            raise AppError(
                400,
                "VALIDATION_ERROR",
                "この月に存在しない練習日が含まれています",
                details=[{"field": "practice_ids", "reason": "unknown_practice"}],
            )

        locked = {pid for pid, p in month_practices.items() if p.is_assignment_locked}
        existing_locked = {
            v.practice_id for v in self.votes.list_user_votes(user.id, list(locked))
            if not v.is_deleted
        }
        if (selected & locked) != existing_locked:
            raise ConflictError("参加者が固定された練習日の投票は変更できません")

        # 学年限定の練習日 (D-037)。対象外の学年は投票できない。
        # マネージャーは定員外の別枠のため制限しない
        if not user.is_manager:
            blocked = [
                pid
                for pid in selected - locked
                if month_practices[pid].allowed_grades is not None
                and user.grade not in month_practices[pid].allowed_grades
            ]
            if blocked:
                raise AppError(
                    400,
                    "VALIDATION_ERROR",
                    "参加対象外の練習日が含まれています",
                    details=[{"field": "practice_ids", "reason": "grade_not_allowed"}],
                )

        self.votes.replace_user_votes(user.id, list(set(month_practices) - locked), selected - locked)
