"""通知エンドポイント (D-086) — 端末の登録・解除、開いた方法の記録、定期実行"""
import hmac
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.orm import Session

from src.api.deps import CurrentUser
from src.core.config import get_settings
from src.core.errors import UnauthorizedError
from src.db.session import get_db
from src.schemas.notifications import OpenModeRequest, PushConfig, PushSubscriptionRequest, PushUnsubscribeRequest
from src.services.notification_service import NotificationService

router = APIRouter()

DbDep = Annotated[Session, Depends(get_db)]


@router.get("/push/config", tags=["通知"], summary="Web Push の公開鍵の取得", response_model=PushConfig)
def push_config(_user: CurrentUser) -> PushConfig:
    return PushConfig(vapid_public_key=get_settings().vapid_public_key or None)


@router.put("/users/me/push-subscription", tags=["通知"], summary="通知を受け取る端末の登録", status_code=status.HTTP_204_NO_CONTENT)
def subscribe(data: PushSubscriptionRequest, user: CurrentUser, db: DbDep) -> Response:
    NotificationService(db).register(
        user, channel=data.channel, token=data.token, p256dh=data.p256dh, auth=data.auth, platform=data.platform
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/users/me/push-subscription/delete", tags=["通知"], summary="通知を受け取る端末の解除", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe(data: PushUnsubscribeRequest, user: CurrentUser, db: DbDep) -> Response:
    """通知の停止。トークン (endpoint URL を含む) を URL に載せないため、本文で受ける POST にしている"""
    NotificationService(db).unregister(user, data.token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/users/me/open", tags=["通知"], summary="アプリを開いた方法の記録", status_code=status.HTTP_204_NO_CONTENT)
def record_open(data: OpenModeRequest, user: CurrentUser, db: DbDep) -> Response:
    NotificationService(db).record_open(user, data.mode)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/internal/notifications/run", tags=["定期実行・ヘルスチェック"], summary="定期の通知の実行 (notify-cron)", status_code=status.HTTP_204_NO_CONTENT)
def run_scheduled(db: DbDep, authorization: Annotated[str | None, Header()] = None) -> Response:
    """定期実行 (Fly.io の notify-cron) から1時間ごとに呼ぶ。合言葉 (CRON_SECRET) が一致しなければ 401"""
    secret = get_settings().cron_secret
    given = (authorization or "").removeprefix("Bearer ")
    if not secret or not hmac.compare_digest(given.encode(), secret.encode()):
        raise UnauthorizedError()
    NotificationService(db).run_due()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
