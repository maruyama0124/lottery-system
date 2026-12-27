"""認証サービス (REQ-001)

ログイン手段は LINE ログイン (D-021 / D-042) と Apple でサインイン (D-078)。
どちらも ID トークンを検証して得たユーザーIDで本人を特定し、登録項目と承認 (D-077) は共通にする。
"""
import logging

from sqlalchemy.orm import Session

from src.core.apple import verify_id_token as verify_apple_id_token
from src.core.config import get_settings
from src.core.errors import ConflictError
from src.core.line import verify_id_token
from src.core.security import create_access_token
from src.db.models import User
from src.repositories.user_repository import UserRepository
from src.schemas.auth import (
    AppleRegisterRequest,
    LineLoginResponse,
    LineRegisterRequest,
    TokenResponse,
)

logger = logging.getLogger(__name__)


class AuthService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.users = UserRepository(db)

    def line_login(self, id_token: str) -> LineLoginResponse:
        """LIFF から受け取った ID トークンでログインする (D-021)。

        未登録なら registered=False を返し、フロントは初回登録画面へ進む。
        """
        profile = verify_id_token(id_token)
        user = self.users.get_by_line_user_id(profile.user_id)
        return self._login_result(user, display_name=profile.display_name)

    def line_register(self, data: LineRegisterRequest) -> TokenResponse:
        """初回登録 (D-021)。

        本名・学年・性別は LINE から取得できないため入力させる。
        LINE の表示名はニックネームであることが多く、代表が結果を確認できないため。
        """
        profile = verify_id_token(data.id_token)
        existing = self.users.get_by_line_user_id(profile.user_id)
        return self._register(existing, data, line_user_id=profile.user_id)

    def apple_login(self, id_token: str, nonce: str) -> LineLoginResponse:
        """Apple でサインイン (D-078)。Apple は表示名を ID トークンに含めないため display_name は返さない"""
        profile = verify_apple_id_token(id_token, nonce)
        user = self.users.get_by_apple_user_id(profile.user_id)
        return self._login_result(user, display_name=None)

    def apple_register(self, data: AppleRegisterRequest) -> TokenResponse:
        """Apple での初回登録 (D-078)。項目・承認・退会後の再登録の扱いは LINE と同じ"""
        profile = verify_apple_id_token(data.id_token, data.nonce)
        existing = self.users.get_by_apple_user_id(profile.user_id)
        return self._register(existing, data, apple_user_id=profile.user_id)

    def _login_result(self, user: User | None, *, display_name: str | None) -> LineLoginResponse:
        if user is None or user.is_deleted:
            return LineLoginResponse(registered=False, display_name=display_name)
        return LineLoginResponse(
            registered=True, token=self._issue_access_token(user), display_name=display_name,
        )

    def _register(
        self, existing: User | None, data: LineRegisterRequest | AppleRegisterRequest,
        **identity: str,
    ) -> TokenResponse:
        if existing is not None and not existing.is_deleted:
            raise ConflictError("すでに登録されています")
        if existing is not None:
            # 退会済みの本人は同じ行を現役に戻し、履歴を引き継ぐ (D-076)
            self.users.restore(
                existing, name=data.name, grade=data.grade,
                gender=data.gender, is_manager=data.is_manager,
            )
            return self._issue_access_token(existing)
        user = self.users.create(
            **identity,
            name=data.name,
            grade=data.grade,
            gender=data.gender,
            is_manager=data.is_manager,
            is_approved=False,  # 管理者が DB で承認するまで投票できない (D-077)
        )
        return self._issue_access_token(user)

    def _issue_access_token(self, user: User) -> TokenResponse:
        return TokenResponse(
            access_token=create_access_token(user.id, user.role, user.gender),
            expires_in=get_settings().jwt_expires_minutes * 60,
        )
