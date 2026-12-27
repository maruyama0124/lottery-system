"""認証系スキーマ (openapi.yaml: LineLoginRequest / TokenResponse 等)"""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Gender = Literal["male", "female"]


class UserProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    grade: int
    gender: str
    is_manager: bool
    is_observer: bool  # 閲覧専用 (D-039)
    is_approved: bool  # 管理者の承認 (D-077)。false の間は投票できない
    # 登録に使ったログイン方法 (D-082)。LINE と Apple は別アカウントのため、本人が確かめられるようにする。
    # LINE・Apple のユーザーID そのものは返さない (NFR-002.2)
    login_method: Literal["line", "apple"] | None = None
    role: str
    created_at: datetime
    updated_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int  # 秒


class LineLoginRequest(BaseModel):
    """LIFF から受け取った ID トークンでログインする (D-021)"""

    id_token: str


class LineLoginResponse(BaseModel):
    """LINE・Apple 共通のログイン結果。未登録の場合は registered=False を返し、フロントは初回登録画面へ遷移する"""

    registered: bool
    token: TokenResponse | None = None
    display_name: str | None = None  # LINE の表示名 (初回登録画面の初期値に使う)


class LineRegisterRequest(BaseModel):
    """初回登録。本名・学年・性別は LINE から取得できないため入力させる (D-021)"""

    id_token: str
    name: str = Field(min_length=1, max_length=100)
    grade: int = Field(ge=1, le=3)
    gender: Gender
    is_manager: bool = False


class AppleLoginRequest(BaseModel):
    """Apple でサインイン (D-078)。nonce は BFF がサインイン開始時に発行した値"""

    id_token: str
    nonce: str = Field(min_length=1)


class AppleRegisterRequest(AppleLoginRequest):
    """Apple での初回登録。項目は LINE と同じ (D-078)"""

    name: str = Field(min_length=1, max_length=100)
    grade: int = Field(ge=1, le=3)
    gender: Gender
    is_manager: bool = False
