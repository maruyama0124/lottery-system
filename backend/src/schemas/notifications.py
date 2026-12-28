"""通知のスキーマ (D-086)"""
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class PushSubscriptionRequest(BaseModel):
    """通知を受け取る端末の登録。apns は iOS アプリのデバイストークン、webpush はブラウザの購読"""

    channel: Literal["apns", "webpush"]
    token: str = Field(min_length=1, max_length=1024, description="apns: デバイストークン / webpush: endpoint URL")
    p256dh: str | None = Field(default=None, max_length=255)
    auth: str | None = Field(default=None, max_length=255)
    platform: Literal["ios", "android", "desktop", "other"]

    @model_validator(mode="after")
    def _webpush_keys(self) -> "PushSubscriptionRequest":
        if self.channel == "webpush" and not (self.p256dh and self.auth and self.token.startswith("https://")):
            raise ValueError("webpush requires an https endpoint, p256dh and auth")
        return self


class PushUnsubscribeRequest(BaseModel):
    token: str = Field(min_length=1, max_length=1024)


class OpenModeRequest(BaseModel):
    """最後にどの方法で開いたか (利用状況の集計用)"""

    mode: Literal["ios_app", "standalone", "browser", "line"]


class PushConfig(BaseModel):
    """ブラウザが購読を作るときに使う VAPID 公開鍵。未設定なら null (ブラウザへの通知は使えない)"""

    vapid_public_key: str | None
