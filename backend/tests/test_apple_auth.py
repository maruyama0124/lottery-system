"""Apple でサインイン (D-078)

署名検証は手元で作った RSA 鍵で行い、Apple のサーバーには接続しない。
"""
import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from src.core import apple
from src.core.errors import UnauthorizedError
from src.db.models import User
from tests.conftest import auth_header

CLIENT_ID = "com.example.lottery.web"
APPLE_SUB = "001234.abcdef.0123"
REGISTER = {"id_token": "dummy", "nonce": "n1", "name": "山田 花子", "grade": 1, "gender": "female", "is_manager": False}


@pytest.fixture()
def signing(monkeypatch):
    """Apple の代わりに手元の鍵で署名し、JWKS 取得を差し替える"""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(apple, "_jwks_client", lambda: SimpleNamespace(
        get_signing_key_from_jwt=lambda _token: SimpleNamespace(key=key.public_key())))
    monkeypatch.setenv("APPLE_CLIENT_IDS", CLIENT_ID)
    from src.core.config import get_settings
    get_settings.cache_clear()
    def _sign(**claims):
        body = {"iss": apple.ISSUER, "aud": CLIENT_ID, "sub": APPLE_SUB, "nonce": "n1",
                "iat": int(time.time()), "exp": int(time.time()) + 600, **claims}
        return jwt.encode({k: v for k, v in body.items() if v is not None}, key, algorithm="RS256")
    yield _sign
    get_settings.cache_clear()


def test_valid_token_returns_apple_user_id(signing) -> None:
    assert apple.verify_id_token(signing(), "n1").user_id == APPLE_SUB


@pytest.mark.parametrize("claims, nonce", [
    ({"aud": "other.app"}, "n1"),                       # 別アプリ向け
    ({"iss": "https://evil.example.com"}, "n1"),        # 発行者が違う
    ({"exp": int(time.time()) - 10}, "n1"),             # 期限切れ
    ({}, "n2"),                                          # nonce が一致しない
    ({"nonce": None}, "n1"),                             # nonce がない
])
def test_invalid_tokens_are_rejected(signing, claims, nonce) -> None:
    token = signing(**claims)  # 値が None の項目はトークンから外す
    with pytest.raises(UnauthorizedError):
        apple.verify_id_token(token, nonce)


def test_tampered_signature_is_rejected(signing) -> None:
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    forged = jwt.encode({"iss": apple.ISSUER, "aud": CLIENT_ID, "sub": "someone", "nonce": "n1",
                         "iat": int(time.time()), "exp": int(time.time()) + 600}, other, algorithm="RS256")
    with pytest.raises(UnauthorizedError):
        apple.verify_id_token(forged, "n1")


def test_not_configured_is_rejected(monkeypatch) -> None:
    monkeypatch.setenv("APPLE_CLIENT_IDS", "")
    from src.core.config import get_settings
    get_settings.cache_clear()
    try:
        with pytest.raises(UnauthorizedError):
            apple.verify_id_token("x", "n1")
    finally:
        get_settings.cache_clear()


@pytest.fixture()
def fake_apple(monkeypatch):
    def _verify(id_token: str, nonce: str):
        if id_token == "invalid":
            raise UnauthorizedError("Apple の認証に失敗しました")
        return apple.AppleProfile(user_id=APPLE_SUB)
    monkeypatch.setattr("src.services.auth_service.verify_apple_id_token", _verify)


def test_apple_login_unregistered_then_register(client, fake_apple, db_session) -> None:
    login = client.post("/api/v1/auth/apple/login", json={"id_token": "dummy", "nonce": "n1"})
    assert login.status_code == 200 and login.json()["registered"] is False

    res = client.post("/api/v1/auth/apple/register", json=REGISTER)
    assert res.status_code == 201, res.text
    me = client.get("/api/v1/users/me", headers=auth_header(res.json()["access_token"])).json()
    user = db_session.get(User, me["id"])
    assert (user.apple_user_id, user.line_user_id) == (APPLE_SUB, None)
    assert me["is_approved"] is False  # Apple でも承認を経る (D-077)
    assert me["login_method"] == "apple"  # 方法だけを返し、Apple のユーザーIDは返さない (D-082)
    assert APPLE_SUB not in str(me)

    again = client.post("/api/v1/auth/apple/login", json={"id_token": "dummy", "nonce": "n1"})
    assert again.json()["registered"] is True
    assert client.post("/api/v1/auth/apple/register", json=REGISTER).status_code == 409


def test_apple_login_rejects_invalid_token_and_missing_nonce(client, fake_apple) -> None:
    assert client.post("/api/v1/auth/apple/login", json={"id_token": "invalid", "nonce": "n1"}).status_code == 401
    assert client.post("/api/v1/auth/apple/login", json={"id_token": "dummy", "nonce": ""}).status_code == 400


def test_withdrawn_apple_user_can_register_again(client, fake_apple) -> None:
    token = client.post("/api/v1/auth/apple/register", json=REGISTER).json()["access_token"]
    uid = client.get("/api/v1/users/me", headers=auth_header(token)).json()["id"]
    assert client.delete("/api/v1/users/me", headers=auth_header(token)).status_code == 204
    assert client.post("/api/v1/auth/apple/login", json={"id_token": "dummy", "nonce": "n1"}).json()["registered"] is False
    again = client.post("/api/v1/auth/apple/register", json=REGISTER).json()["access_token"]
    assert client.get("/api/v1/users/me", headers=auth_header(again)).json()["id"] == uid


def test_line_user_profile_shows_login_method_without_line_id(client, make_user, db_session) -> None:
    """LINE で登録した人は login_method=line。LINE のユーザーIDそのものは返さない (D-082)"""
    user_id, token = make_user()
    me = client.get("/api/v1/users/me", headers=auth_header(token)).json()
    assert me["login_method"] == "line"
    assert db_session.get(User, user_id).line_user_id not in str(me)
