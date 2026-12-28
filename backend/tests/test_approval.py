"""新規登録者の承認 (D-077)

承認は管理者が DB で行う。未承認の間は投票・抽選・名簿・手動割当の対象外で、
練習の日程・場所や参加表も見られない (D-089)。
"""
from datetime import datetime, timedelta, timezone

import pytest

from src.core.line import LineProfile
from src.db.models import Practice, PracticeMonth, User
from tests.conftest import auth_header

LINE_USER_ID = "U0123456789abcdef0123456789abcdef"
REGISTER = {"id_token": "dummy", "name": "山田 太郎", "grade": 2, "gender": "male", "is_manager": False}


@pytest.fixture()
def fake_line(monkeypatch):
    monkeypatch.setattr(
        "src.services.auth_service.verify_id_token",
        lambda _token: LineProfile(user_id=LINE_USER_ID, display_name="たろう"),
    )


@pytest.fixture()
def open_month(db_session):
    now = datetime.now(timezone.utc)
    pm = PracticeMonth(id="pmn_approval", year_month="2099-01", gender="male",
                       vote_starts_at=now - timedelta(days=1), vote_ends_at=now + timedelta(days=1))
    db_session.add(pm)
    db_session.flush()  # 練習日の外部キーより先に月を確定させる
    practice = Practice(id="prc_approval", practice_month_id=pm.id,
                        practice_date=datetime(2099, 1, 10).date(),
                        starts_at=datetime(2099, 1, 10, 18).time(), ends_at=datetime(2099, 1, 10, 21).time(),
                        location="体育館")
    db_session.add(practice)
    db_session.flush()
    return pm, practice


def _register(client) -> tuple[str, str]:
    token = client.post("/api/v1/auth/line/register", json=REGISTER).json()["access_token"]
    me = client.get("/api/v1/users/me", headers=auth_header(token)).json()
    return me["id"], token


def test_new_registration_is_unapproved(client, fake_line) -> None:
    _uid, token = _register(client)
    me = client.get("/api/v1/users/me", headers=auth_header(token)).json()
    assert me["is_approved"] is False


def test_unapproved_user_cannot_see_schedule_results_or_vote(client, fake_line, open_month) -> None:
    pm, practice = open_month
    _uid, token = _register(client)
    h = auth_header(token)
    base = f"/api/v1/practice-months/{pm.id}"
    for path in ["/api/v1/practice-months", base, f"{base}/votes/me", f"{base}/results/me", f"{base}/participation"]:
        res = client.get(path, headers=h)
        assert res.status_code == 403, (path, res.text)
        assert "体育館" not in res.text
    res = client.put(f"{base}/votes/me", json={"practice_ids": [practice.id]}, headers=h)
    assert res.status_code == 403, res.text
    # 本人情報・退会・通知の設定は承認前でも使える
    assert client.get("/api/v1/users/me", headers=h).status_code == 200


def test_approved_user_and_observer_can_see_schedule(client, fake_line, open_month, db_session) -> None:
    pm, _practice = open_month
    uid, token = _register(client)
    user = db_session.get(User, uid)
    user.is_observer = True  # 閲覧専用は承認の有無によらず閲覧できる (D-039)
    db_session.flush()
    assert client.get(f"/api/v1/practice-months/{pm.id}", headers=auth_header(token)).status_code == 200

def test_approved_by_db_can_vote(client, fake_line, open_month, db_session) -> None:
    pm, practice = open_month
    uid, token = _register(client)
    db_session.get(User, uid).is_approved = True  # 管理者による DB 更新
    db_session.flush()
    res = client.put(f"/api/v1/practice-months/{pm.id}/votes/me",
                     json={"practice_ids": [practice.id]}, headers=auth_header(token))
    assert res.status_code == 204, res.text


def test_unapproved_user_is_hidden_from_roster(client, fake_line, make_user) -> None:
    uid, _token = _register(client)
    _rep, rep_token = make_user(role="representative")
    roster = client.get("/api/v1/users", headers=auth_header(rep_token)).json()
    assert uid not in {u["id"] for u in roster["items"]}


def test_unapproved_user_is_excluded_from_lottery_members(fake_line, client, db_session) -> None:
    from src.repositories.lottery_repository import LotteryRepository
    uid, _token = _register(client)
    assert uid not in {u.id for u in LotteryRepository(db_session).list_members("male")}


def test_reregistration_after_withdrawal_requires_approval_again(client, fake_line, db_session) -> None:
    uid, token = _register(client)
    db_session.get(User, uid).is_approved = True
    db_session.flush()
    assert client.delete("/api/v1/users/me", headers=auth_header(token)).status_code == 204
    again = client.post("/api/v1/auth/line/register", json=REGISTER).json()["access_token"]
    me = client.get("/api/v1/users/me", headers=auth_header(again)).json()
    assert me["id"] == uid
    assert me["is_approved"] is False
