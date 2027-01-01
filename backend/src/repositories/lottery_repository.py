"""lottery_executions / assignments / monthly_member_results / lottery_settings へのアクセス層"""
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, bindparam, insert, or_, select, update
from sqlalchemy.orm import Session

from src.core.ids import generate_id
from src.db.models import (
    Assignment,
    LotteryExecution,
    LotterySettings,
    MonthlyMemberResult,
    Practice,
    User,
    Vote,
)


class LotteryRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def has_active_for_practice(self, practice_id: str) -> bool:
        return self.db.scalar(select(Assignment.id).where(
            Assignment.practice_id == practice_id, Assignment.is_deleted.is_(False)
        ).limit(1)) is not None

    def update_assignment_fields(self, assignment: Assignment, **fields: Any) -> None:
        """公開状態の変更を登録する。変更内容の判断はServiceが行う。"""
        for key, value in fields.items():
            setattr(assignment, key, value)

    def flush(self) -> None:
        self.db.flush()

    # ---------- 実行履歴 ----------

    def list_executions(self, pm_id: str) -> list[LotteryExecution]:
        stmt = (
            select(LotteryExecution)
            .where(
                LotteryExecution.practice_month_id == pm_id,
                LotteryExecution.is_deleted.is_(False),
            )
            .order_by(LotteryExecution.created_at.desc())
        )
        return list(self.db.scalars(stmt))

    def get_active_execution(self, pm_id: str) -> LotteryExecution | None:
        stmt = select(LotteryExecution).where(
            LotteryExecution.practice_month_id == pm_id,
            LotteryExecution.is_active.is_(True),
            LotteryExecution.is_deleted.is_(False),
        )
        return self.db.scalar(stmt)

    def deactivate_executions(self, pm_id: str) -> None:
        for ex in self.list_executions(pm_id):
            ex.is_active = False
        self.db.flush()

    def create_execution(
        self,
        *,
        pm_id: str,
        executed_by: str,
        random_seed: int,
        snapshot: dict[str, Any],
    ) -> LotteryExecution:
        ex = LotteryExecution(
            id=generate_id("lot"),
            practice_month_id=pm_id,
            executed_by=executed_by,
            random_seed=random_seed,
            settings_snapshot=snapshot,
            is_active=True,
        )
        self.db.add(ex)
        self.db.flush()
        return ex

    # ---------- 割当 ----------


    def list_assignments_for_update(self, practice_ids: list[str]) -> list[Assignment]:
        """削除済みの再利用候補も含めて一括取得する。"""
        return list(self.db.scalars(
            select(Assignment).where(Assignment.practice_id.in_(practice_ids))
            .order_by(Assignment.id).with_for_update()
            .execution_options(populate_existing=True)
        ))

    def apply_assignment_batch(self, updates: list[dict[str, Any]], additions: list[dict[str, Any]]) -> None:
        # 全行で同じ列を更新し、executemanyによってDBとの往復をまとめる。
        table = Assignment.__table__
        if updates:
            self.db.execute(update(table).where(table.c.id == bindparam("key_id")).values(
                is_deleted=bindparam("new_deleted"), publish_state=bindparam("new_state"),
                assigned_via=bindparam("new_via"), lottery_execution_id=bindparam("new_execution"),
            ), updates)
        if additions:
            self.db.execute(insert(table), additions)
        self.db.expire_all()

    def list_assignments(
        self, practice_ids: list[str], *, visible_only: bool = False
    ) -> list[Assignment]:
        """practice_ids の割当を返す。

        visible_only=True はメンバー向けの参照用で、公開済みの行だけを返す (D-044)。
        公開後に外した行 (removing) は再公開までメンバーには見えたままなので含める。
        """
        if not practice_ids:
            return []
        stmt = select(Assignment).where(
            Assignment.practice_id.in_(practice_ids), Assignment.is_deleted.is_(False)
        )
        if visible_only:
            stmt = stmt.where(Assignment.publish_state.in_(["published", "removing"]))
        return list(self.db.scalars(stmt))

    def delete_assignments_for_practices(self, practice_ids: list[str]) -> None:
        """再実行時の前回結果破棄 (REQ-005.12)。手動調整分も含めて破棄する"""
        for a in self.list_assignments(practice_ids):
            a.is_deleted = True
        self.db.flush()

    def create_assignment(
        self, *, practice_id: str, user_id: str, via: str, execution_id: str | None
    ) -> Assignment:
        # 過去に削除された同一 (practice, user) の行があれば再利用する (部分一意インデックス対応)
        stmt = select(Assignment).where(
            Assignment.practice_id == practice_id, Assignment.user_id == user_id
        )
        for existing in self.db.scalars(stmt):
            if existing.is_deleted:
                existing.is_deleted = False
                existing.assigned_via = via
                existing.lottery_execution_id = execution_id
                existing.publish_state = "pending"
                self.db.flush()
                return existing
        a = Assignment(
            id=generate_id("asg"),
            practice_id=practice_id,
            user_id=user_id,
            lottery_execution_id=execution_id,
            assigned_via=via,
        )
        self.db.add(a)
        self.db.flush()
        return a

    # ---------- 投票・メンバー (抽選入力) ----------

    def list_votes_for_practices(self, practice_ids: list[str]) -> list[Vote]:
        if not practice_ids:
            return []
        stmt = select(Vote).where(
            Vote.practice_id.in_(practice_ids), Vote.is_deleted.is_(False)
        )
        return list(self.db.scalars(stmt))

    def list_members(self, gender: str) -> list[User]:
        # 閲覧専用アカウントは抽選の対象にしない。表示用は別に取得する (D-070)。
        stmt = select(User).where(
            User.gender == gender,
            User.is_deleted.is_(False),
            User.is_observer.is_(False),
            User.is_approved.is_(True),  # 承認待ちは抽選の対象にしない (D-077)
        )
        return list(self.db.scalars(stmt))

    def list_result_members(self, gender: str, assignments: list[Assignment]) -> list[User]:
        """現役メンバーと、対象月に公開済み割当が残るobserver (D-070)・退会者 (D-085)。

        抽選入力のlist_membersとは分離し、observerを抽選へ戻さない。
        removingは再公開まで公開中。pendingだけでは表示対象にしない。
        """
        historical_ids = {
            a.user_id for a in assignments
            if not a.is_deleted and a.publish_state in ("published", "removing")
        }
        # 退会者も参加した月の表には残す (D-085)。退会していない現役メンバーだけは参加がなくても並べる
        stmt = select(User).where(
            User.gender == gender,
            or_(
                and_(User.is_deleted.is_(False), User.is_observer.is_(False), User.is_approved.is_(True)),
                User.id.in_(historical_ids),
            ),
        )
        return list(self.db.scalars(stmt))

    # ---------- 月次実績 (落選救済の入力: REQ-005.9) ----------

    def get_prev_stats_by_month(self, pm_id: str) -> dict[str, tuple[int, int]]:
        """user_id -> (前月の投票数, 前月の落選数) (REQ-005.9 / D-034)"""
        stmt = select(MonthlyMemberResult).where(
            MonthlyMemberResult.practice_month_id == pm_id,
            MonthlyMemberResult.is_deleted.is_(False),
        )
        return {r.user_id: (r.votes_count, r.losses_count) for r in self.db.scalars(stmt)}

    def get_month_wins_votes(self, pm_id: str) -> dict[str, tuple[int, int]]:
        """user_id -> (当選数, 投票数)。結果一覧で前月実績を参考表示するためのもの"""
        stmt = select(MonthlyMemberResult).where(
            MonthlyMemberResult.practice_month_id == pm_id,
            MonthlyMemberResult.is_deleted.is_(False),
        )
        return {r.user_id: (r.wins_count, r.votes_count) for r in self.db.scalars(stmt)}

    def upsert_monthly_results(
        self, pm_id: str, results: dict[str, tuple[int, int, int]]
    ) -> None:
        """user_id -> (votes, wins, losses) を保存 (結果公開時に確定)"""
        stmt = select(MonthlyMemberResult).where(
            MonthlyMemberResult.practice_month_id == pm_id
        )
        existing = {r.user_id: r for r in self.db.scalars(stmt)}
        for user_id, (votes, wins, losses) in results.items():
            row = existing.get(user_id)
            if row is None:
                self.db.add(
                    MonthlyMemberResult(
                        id=generate_id("mmr"),
                        practice_month_id=pm_id,
                        user_id=user_id,
                        votes_count=votes,
                        wins_count=wins,
                        losses_count=losses,
                    )
                )
            else:
                row.votes_count, row.wins_count, row.losses_count = votes, wins, losses
                row.is_deleted = False
        self.db.flush()

    # ---------- 設定 ----------

    def get_settings(self, gender: str) -> LotterySettings | None:
        stmt = select(LotterySettings).where(
            LotterySettings.gender == gender, LotterySettings.is_deleted.is_(False)
        )
        return self.db.scalar(stmt)

    def get_or_create_settings(self, gender: str) -> LotterySettings:
        settings = self.get_settings(gender)
        if settings is None:
            settings = LotterySettings(
                id=generate_id("set"), gender=gender, rescue_alpha=Decimal("0.5")
            )
            self.db.add(settings)
            self.db.flush()
        return settings

    def labels_for_warnings(self, user_ids: set[str], practice_ids: set[str]) -> tuple[dict[str, str], dict[str, Any]]:
        """抽選の警告に出る ID を、名前と練習日に引き当てる。退会者・削除済みの日も含める"""
        names = dict(self.db.execute(select(User.id, User.name).where(User.id.in_(user_ids))).all()) if user_ids else {}
        dates = dict(
            self.db.execute(select(Practice.id, Practice.practice_date).where(Practice.id.in_(practice_ids))).all()
        ) if practice_ids else {}
        return names, dates
