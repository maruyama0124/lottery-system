"""users テーブルへのアクセス層"""
from sqlalchemy import func, select, Select
from sqlalchemy.orm import Session

from src.core.ids import generate_id
from src.db.models import User


class UserRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_id(self, user_id: str) -> User | None:
        user = self.db.get(User, user_id)
        return user if user and not user.is_deleted else None

    def get_by_line_user_id(self, line_user_id: str) -> User | None:
        """LINE ログインの本人特定 (D-021)"""
        stmt = select(User).where(User.line_user_id == line_user_id)
        return self.db.scalar(stmt)

    def get_by_apple_user_id(self, apple_user_id: str) -> User | None:
        """Apple でサインインの本人特定 (D-078)"""
        return self.db.scalar(select(User).where(User.apple_user_id == apple_user_id))

    def create(self, **profile: object) -> User:
        """LINE (line_user_id) か Apple (apple_user_id) のどちらかで本人を特定する (D-021 / D-078)"""
        user = User(id=generate_id("usr"), **profile)
        self.db.add(user)
        self.db.flush()
        return user

    def roster(
        self, *, grade: int | None = None, is_manager: bool | None = None,
        gender: str | None = None, q: str | None = None,
        page: int = 1, per_page: int = 50,
    ) -> tuple[list[User], int]:
        stmt: Select[tuple[User]] = select(User).where(
            User.is_deleted.is_(False), User.is_observer.is_(False),
            User.is_approved.is_(True),  # 承認待ちは名簿に出さない (D-077)
        )
        if grade is not None:
            stmt = stmt.where(User.grade == grade)
        if is_manager is not None:
            stmt = stmt.where(User.is_manager == is_manager)
        if gender is not None:
            stmt = stmt.where(User.gender == gender)
        if q:
            stmt = stmt.where(User.name.ilike(f"%{q}%"))
        stmt = stmt.order_by(User.gender, User.grade.desc(), User.name)
        total = self.db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
        rows = list(self.db.scalars(stmt.offset((page - 1) * per_page).limit(per_page)))
        return rows, total

    def list_for_update(self, user_ids: list[str]) -> list[User]:
        return list(self.db.scalars(select(User).where(
            User.id.in_(user_ids), User.is_deleted.is_(False)
        ).order_by(User.id).with_for_update()))

    def update_role(self, user: User, role: str) -> None:
        user.role = role
        self.db.flush()

    def deactivate(self, user: User) -> None:
        user.is_deleted = True
        self.db.flush()

    def withdrawn_ids(self, user_ids: set[str]) -> set[str]:
        """指定したユーザーのうち退会済み (論理削除) の ID"""
        if not user_ids:
            return set()
        return set(self.db.scalars(select(User.id).where(
            User.id.in_(user_ids), User.is_deleted.is_(True)
        )))

    def lock_active_representatives(self) -> list[User]:
        """退会で代表が0人にならないことを確かめるため、現役の代表行をロックして返す。

        2人の代表が同時に退会しても、両方が「他に代表がいる」と判断しないようにする。
        """
        return list(self.db.scalars(select(User).where(
            User.role == "representative", User.is_deleted.is_(False)
        ).order_by(User.id).with_for_update()))

    def restore(self, user: User, *, name: str, grade: int, gender: str, is_manager: bool) -> None:
        """退会済みの本人が LINE で再登録したとき、同じ行を現役に戻す。

        履歴 (投票・割当・月次実績) を引き継ぐため新しい行は作らない。
        代表権限は引き継がず member に戻し、承認も取り直す (D-077)。閲覧専用区分は管理者の設定なので変えない。
        """
        user.name = name
        user.grade = grade
        user.gender = gender
        user.is_manager = is_manager
        user.role = "member"
        user.is_approved = False  # 再登録も管理者の承認を経る (D-077)
        user.is_deleted = False
        self.db.flush()
