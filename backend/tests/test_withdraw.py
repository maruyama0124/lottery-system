"""本人による退会と再登録のテスト (REQ-007.4 / D-076)"""
import pytest

from src.core.line import LineProfile
from src.db.models import User
from tests.conftest import auth_header

LINE_USER_ID = "U0123456789abcdef0123456789abcdef"
REGISTER = {"id_token": "dummy", "name": "山田 太郎", "grade": 2, "gender": "male", "is_manager": False}


@pytest.fixture()
def fake_line(monkeypatch):
    monkeypatch.setattr(
        "src.services.auth_service.verify_id_token",
        lambda _token: LineProfile(user_id=LINE_USER_ID, display_name="たろう"),
    )


def test_member_can_withdraw_and_token_stops_working(client, make_user, db_session) -> None:
    uid, token = make_user()
    res = client.delete("/api/v1/users/me", headers=auth_header(token))
    assert res.status_code == 204, res.text
    assert db_session.get(User, uid).is_deleted is True  # 行は残し、履歴を保持する
    assert client.get("/api/v1/users/me", headers=auth_header(token)).status_code == 401


def test_withdraw_requires_login(client) -> None:
    assert client.delete("/api/v1/users/me").status_code == 401


def test_last_representative_cannot_withdraw(client, make_user, db_session) -> None:
    uid, token = make_user(role="representative")
    res = client.delete("/api/v1/users/me", headers=auth_header(token))
    assert res.status_code == 409, res.text
    assert db_session.get(User, uid).is_deleted is False


def test_representative_can_withdraw_when_another_remains(client, make_user) -> None:
    _uid, token = make_user(role="representative", gender="male")
    make_user(role="representative", gender="female")
    assert client.delete("/api/v1/users/me", headers=auth_header(token)).status_code == 204


def test_deleted_representative_is_not_counted_as_remaining(client, make_user, db_session) -> None:
    other_id, _ = make_user(role="representative")
    db_session.get(User, other_id).is_deleted = True
    db_session.flush()
    _uid, token = make_user(role="representative")
    assert client.delete("/api/v1/users/me", headers=auth_header(token)).status_code == 409


def test_withdrawn_user_can_register_again_with_same_history(client, fake_line, db_session) -> None:
    first = client.post("/api/v1/auth/line/register", json=REGISTER)
    token = first.json()["access_token"]
    uid = client.get("/api/v1/users/me", headers=auth_header(token)).json()["id"]
    user = db_session.get(User, uid)
    user.role = "representative"
    db_session.flush()
    other = User(id="usr_other_rep", line_user_id="Uother", name="別の代表", grade=3,
                 gender="female", is_manager=False, is_observer=False, role="representative")
    db_session.add(other)
    db_session.flush()
    assert client.delete("/api/v1/users/me", headers=auth_header(token)).status_code == 204

    login = client.post("/api/v1/auth/line/login", json={"id_token": "dummy"})
    assert login.json()["registered"] is False  # 退会後は登録画面に進む

    again = client.post("/api/v1/auth/line/register", json={**REGISTER, "name": "山田 次郎", "grade": 3})
    assert again.status_code == 201, again.text
    me = client.get("/api/v1/users/me", headers=auth_header(again.json()["access_token"])).json()
    assert me["id"] == uid  # 同じ行を現役に戻し、履歴を引き継ぐ
    assert (me["name"], me["grade"]) == ("山田 次郎", 3)
    assert me["role"] == "member"  # 代表権限は引き継がない
