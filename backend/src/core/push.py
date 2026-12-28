"""通知の送信 (D-086) — iOS アプリへは APNs、ブラウザへは Web Push で送る。

どちらも「配信サーバーが受け付けたか」までしか分からない。本人が見たかどうかは記録しない。
送り先の鍵が設定されていない環境（ローカル・テスト）では送らずに failed を返す。
"""
import json
import logging
import time
from dataclasses import dataclass
from typing import Protocol

import httpx
import jwt

from src.core.config import get_settings

logger = logging.getLogger(__name__)

APNS_HOSTS = {"production": "https://api.push.apple.com", "sandbox": "https://api.sandbox.push.apple.com"}


@dataclass(frozen=True)
class PushMessage:
    title: str
    body: str
    url: str = "/"


@dataclass(frozen=True)
class PushTarget:
    channel: str  # apns / webpush
    token: str
    p256dh: str | None = None
    auth: str | None = None


@dataclass(frozen=True)
class PushResult:
    status: str  # sent / failed / expired
    status_code: int | None = None


class PushSender(Protocol):
    def send(self, target: PushTarget, message: PushMessage) -> PushResult: ...


class ApnsSender:
    """APNs のトークン認証 (.p8 の鍵で署名した JWT) で送る。

    Xcode から直接入れた開発版のアプリは sandbox 環境のトークンを持つ。本番 (App Store / TestFlight) と
    区別する情報が端末から来ないため、本番に送って BadDeviceToken が返ったときだけ sandbox に送り直す。
    """

    def __init__(self) -> None:
        self._token: tuple[float, str] | None = None
        self._client: httpx.Client | None = None

    def _auth_token(self) -> str:
        s = get_settings()
        now = time.time()
        # APNs の JWT は 20〜60 分ごとに作り直す決まり
        if self._token and now - self._token[0] < 40 * 60:
            return self._token[1]
        key = s.apns_private_key.replace("\\n", "\n")
        token = jwt.encode({"iss": s.apns_team_id, "iat": int(now)}, key, algorithm="ES256",
                           headers={"kid": s.apns_key_id})
        self._token = (now, token)
        return token

    def _post(self, env: str, target: PushTarget, payload: bytes) -> httpx.Response:
        if self._client is None:
            self._client = httpx.Client(http2=True, timeout=10)
        s = get_settings()
        return self._client.post(
            f"{APNS_HOSTS[env]}/3/device/{target.token}",
            content=payload,
            headers={
                "authorization": f"bearer {self._auth_token()}",
                "apns-topic": s.apns_bundle_id,
                "apns-push-type": "alert",
                "apns-priority": "10",
            },
        )

    def send(self, target: PushTarget, message: PushMessage) -> PushResult:
        s = get_settings()
        if not (s.apns_key_id and s.apns_team_id and s.apns_private_key):
            return PushResult("failed")
        payload = json.dumps({
            "aps": {"alert": {"title": message.title, "body": message.body}, "sound": "default"},
            "url": message.url,
        }, ensure_ascii=False).encode()
        try:
            res = self._post("production", target, payload)
            if res.status_code == 400 and _apns_reason(res) == "BadDeviceToken":
                res = self._post("sandbox", target, payload)
        except httpx.HTTPError as e:
            logger.warning("apns send error: %s", type(e).__name__)
            return PushResult("failed")
        if res.status_code == 200:
            return PushResult("sent", 200)
        # 410 はアプリが消された・通知を止めた端末。BadDeviceToken は両方の環境で無効なトークン
        if res.status_code == 410 or _apns_reason(res) in ("BadDeviceToken", "Unregistered"):
            return PushResult("expired", res.status_code)
        logger.warning("apns rejected: status=%s reason=%s", res.status_code, _apns_reason(res))
        return PushResult("failed", res.status_code)


def _apns_reason(res: httpx.Response) -> str | None:
    try:
        return res.json().get("reason")
    except ValueError:
        return None


class WebPushSender:
    """ブラウザの購読 (endpoint と鍵) に VAPID で署名して送る"""

    def send(self, target: PushTarget, message: PushMessage) -> PushResult:
        s = get_settings()
        if not (s.vapid_public_key and s.vapid_private_key and target.p256dh and target.auth):
            return PushResult("failed")
        from pywebpush import WebPushException, webpush

        try:
            res = webpush(
                subscription_info={"endpoint": target.token, "keys": {"p256dh": target.p256dh, "auth": target.auth}},
                data=json.dumps({"title": message.title, "body": message.body, "url": message.url}, ensure_ascii=False),
                vapid_private_key=s.vapid_private_key,
                vapid_claims={"sub": s.vapid_subject},
                ttl=24 * 60 * 60,
                timeout=10,
            )
            return PushResult("sent", getattr(res, "status_code", None))
        except WebPushException as e:
            code = e.response.status_code if e.response is not None else None
            # 404 / 410 は購読が切れている
            if code in (404, 410):
                return PushResult("expired", code)
            logger.warning("webpush rejected: status=%s", code)
            return PushResult("failed", code)
        except Exception as e:  # noqa: BLE001  通信エラーで他の宛先への送信を止めない
            logger.warning("webpush send error: %s", type(e).__name__)
            return PushResult("failed")


class ChannelSender:
    def __init__(self) -> None:
        self.apns = ApnsSender()
        self.webpush = WebPushSender()

    def send(self, target: PushTarget, message: PushMessage) -> PushResult:
        sender = self.apns if target.channel == "apns" else self.webpush
        return sender.send(target, message)


_default: ChannelSender | None = None


def get_push_sender() -> PushSender:
    """送信の実体。テストでは差し替える"""
    global _default
    if _default is None:
        _default = ChannelSender()
    return _default
