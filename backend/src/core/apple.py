"""Apple でサインインの ID トークン検証 (D-078)

ブラウザ (BFF) から届く ID トークンは、Apple の公開鍵で署名を確かめてから使う。
LINE と違い Apple には検証用 API がないため、JWKS を取得して自前で検証する。
"""
import logging
from dataclasses import dataclass
from functools import lru_cache

import jwt

from src.core.config import get_settings
from src.core.errors import UnauthorizedError

logger = logging.getLogger(__name__)

ISSUER = "https://appleid.apple.com"
JWKS_URL = "https://appleid.apple.com/auth/keys"


@dataclass(frozen=True)
class AppleProfile:
    user_id: str  # Apple のユーザーID (sub)。同じ Apple ID・同じチームなら常に同じ値


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    # 鍵は Apple 側で入れ替わるため、kid が見つからなければ取り直す (PyJWKClient の既定動作)
    return jwt.PyJWKClient(JWKS_URL, cache_keys=True)


def verify_id_token(id_token: str, nonce: str) -> AppleProfile:
    """署名・発行者・宛先 (aud)・有効期限・nonce を確かめ、Apple のユーザーIDを返す。

    nonce は BFF がサインイン開始時に発行して Cookie に保存した値で、
    別の場面で盗まれた ID トークンを使い回されないようにする。
    """
    audiences = get_settings().apple_audiences
    if not audiences:
        raise UnauthorizedError("Apple でのサインインが設定されていません")
    try:
        key = _jwks_client().get_signing_key_from_jwt(id_token).key
        payload = jwt.decode(
            id_token, key, algorithms=["RS256"], audience=audiences, issuer=ISSUER,
            options={"require": ["sub", "exp", "iat", "aud", "iss"]},
        )
    except (jwt.PyJWTError, jwt.PyJWKClientError):
        logger.warning("Apple の ID トークンの検証に失敗しました", exc_info=True)
        raise UnauthorizedError("Apple の認証に失敗しました") from None
    if not nonce or payload.get("nonce") != nonce:
        logger.warning("Apple の ID トークンの nonce が一致しません")
        raise UnauthorizedError("Apple の認証に失敗しました")
    return AppleProfile(user_id=payload["sub"])
