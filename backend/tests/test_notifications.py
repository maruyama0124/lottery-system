"""通知 (D-086) — 端末の登録、送る相手、送る時刻、送信結果の記録"""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from src.core.config import get_settings
from src.core.push import PushResult
from src.db.models import Assignment, Notification, NotificationDelivery, PracticeMonth, PushSubscription, User
from src.services.notification_service import (
    NotificationService,
    build_message,
    vote_closing_due_at,
    vote_started_due_at,
)
from tests.api_helpers import save_participation
from tests.conftest import auth_header
from tests.test_lottery_api import setup_month_with_votes
from tests.test_practices import create_month

UTC = timezone.utc


class FakeSender:
    def __init__(self):
        self.sent = []
        self.results = {}

    def send(self, target, message):
        self.sent.append((target.token, message.body))
        return self.results.get(target.token, PushResult("sent", 200))


@pytest.fixture()
def sender(monkeypatch):
    fake = FakeSender()
    monkeypatch.setattr("src.services.notification_service.get_push_sender", lambda: fake)
    return fake


def subscribe(client, token, device, *, channel="apns"):
    body = {"channel": channel, "token": device, "platform": "ios"}
    if channel == "webpush":
        body.update(p256dh="p", auth="a", platform="android")
    return client.put("/api/v1/users/me/push-subscription", json=body, headers=auth_header(token))


def tokens_sent(sender):
    return {token for token, _ in sender.sent}


# ---------- 端末の登録 ----------

def test_register_rebind_and_unregister(client, make_user, db_session):
    a, a_token = make_user()
    b, b_token = make_user()
    assert subscribe(client, a_token, "dev1").status_code == 204
    assert subscribe(client, a_token, "dev1").status_code == 204  # 同じ端末の登録し直しは1行のまま
    assert subscribe(client, b_token, "dev1").status_code == 204  # 別の人がログインし直した端末は付け替える
    subs = db_session.scalars(select(PushSubscription)).all()
    assert [(s.user_id, s.is_deleted) for s in subs] == [(b, False)]

    # 他人の端末は止められない
    client.post("/api/v1/users/me/push-subscription/delete", json={"token": "dev1"}, headers=auth_header(a_token))
    db_session.refresh(subs[0])
    assert subs[0].is_deleted is False
    res = client.post("/api/v1/users/me/push-subscription/delete", json={"token": "dev1"}, headers=auth_header(b_token))
    assert res.status_code == 204
    db_session.refresh(subs[0])
    assert subs[0].is_deleted is True


def test_webpush_requires_keys_and_https_endpoint(client, make_user):
    _, token = make_user()
    bad = {"channel": "webpush", "token": "http://example.com/x", "platform": "android", "p256dh": "p", "auth": "a"}
    assert client.put("/api/v1/users/me/push-subscription", json=bad, headers=auth_header(token)).status_code == 400
    missing = {"channel": "webpush", "token": "https://push.example.com/x", "platform": "android"}
    assert client.put("/api/v1/users/me/push-subscription", json=missing, headers=auth_header(token)).status_code == 400
    assert subscribe(client, token, "https://push.example.com/x", channel="webpush").status_code == 204
    assert client.put("/api/v1/users/me/push-subscription", json=bad).status_code == 401


def test_record_open_mode(client, make_user, db_session):
    uid, token = make_user()
    assert client.post("/api/v1/users/me/open", json={"mode": "ios_app"}, headers=auth_header(token)).status_code == 204
    user = db_session.get(User, uid)
    db_session.refresh(user)
    assert user.last_open_mode == "ios_app" and user.last_opened_at is not None
    assert client.post("/api/v1/users/me/open", json={"mode": "x"}, headers=auth_header(token)).status_code == 400


def test_push_config_returns_public_key_only_when_set(client, make_user, monkeypatch):
    _, token = make_user()
    monkeypatch.setattr(get_settings(), "vapid_public_key", "")
    assert client.get("/api/v1/push/config", headers=auth_header(token)).json() == {"vapid_public_key": None}
    monkeypatch.setattr(get_settings(), "vapid_public_key", "PUB")
    assert client.get("/api/v1/push/config", headers=auth_header(token)).json() == {"vapid_public_key": "PUB"}


# ---------- 公開・再公開 ----------

def test_publish_notifies_only_voting_members_of_the_month(client, make_user, db_session, sender):
    rep, pm, members = setup_month_with_votes(client, make_user, practices=1, n_members=3)
    for i, token in enumerate(members):
        subscribe(client, token, f"member{i}")
    observer, observer_token = make_user(is_observer=True)
    pending, pending_token = make_user()
    female, female_token = make_user(gender="female")
    leaver, leaver_token = make_user()
    db_session.get(User, pending).is_approved = False
    db_session.flush()
    for token, device in [(observer_token, "observer"), (pending_token, "pending"),
                          (female_token, "female"), (leaver_token, "leaver")]:
        subscribe(client, token, device)
    assert client.delete("/api/v1/users/me", headers=auth_header(leaver_token)).status_code == 204

    assert client.post(f"/api/v1/practice-months/{pm['id']}/lottery", json={"seed": 1}, headers=auth_header(rep)).status_code == 201
    assert client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=auth_header(rep)).status_code == 204

    assert tokens_sent(sender) == {"member0", "member1", "member2"}
    assert all(body == "8月の練習の抽選結果を公開しました。" for _, body in sender.sent)
    ntf = db_session.scalar(select(Notification))
    assert ntf.kind == "published" and ntf.practice_month_id == pm["id"]
    deliveries = db_session.scalars(select(NotificationDelivery)).all()
    assert {d.status for d in deliveries} == {"sent"} and len(deliveries) == 3


def test_republish_notifies_only_members_whose_days_changed(client, make_user, db_session, sender):
    rep, pm, members = setup_month_with_votes(client, make_user, practices=1, n_members=3)
    ids = []
    for i, token in enumerate(members):
        subscribe(client, token, f"member{i}")
        ids.append(client.get("/api/v1/users/me", headers=auth_header(token)).json()["id"])
    header = auth_header(rep)
    client.post(f"/api/v1/practice-months/{pm['id']}/lottery", json={"seed": 1}, headers=header)
    client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=header)
    sender.sent.clear()

    pid = pm["practices"][0]["id"]
    assert save_participation(client, pm["id"], pid, ids[0], False, headers=header).status_code == 204
    assert client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=header).status_code == 204
    assert sender.sent == [("member0", "8月の練習の参加日が変更されました。")]

    # 変更がない再公開では送らない
    sender.sent.clear()
    assert client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=header).status_code == 204
    assert sender.sent == []
    assert [n.kind for n in db_session.scalars(select(Notification).order_by(Notification.id))] == ["published", "republished"]


def test_expired_device_is_disabled_and_failed_delivery_is_retried(client, make_user, db_session, sender):
    rep, pm, members = setup_month_with_votes(client, make_user, practices=1, n_members=2)
    subscribe(client, members[0], "gone")
    subscribe(client, members[1], "flaky")
    sender.results = {"gone": PushResult("expired", 410), "flaky": PushResult("failed", 500)}
    client.post(f"/api/v1/practice-months/{pm['id']}/lottery", json={"seed": 1}, headers=auth_header(rep))
    client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=auth_header(rep))

    assert db_session.scalar(select(PushSubscription).where(PushSubscription.token == "gone")).is_deleted is True
    statuses = {d.status_code: d.status for d in db_session.scalars(select(NotificationDelivery))}
    assert statuses == {410: "expired", 500: "failed"}


def test_background_failure_leaves_pending_for_the_next_run(client, make_user, db_session, sender):
    rep, pm, members = setup_month_with_votes(client, make_user, practices=1, n_members=1)
    subscribe(client, members[0], "dev")
    service = NotificationService(db_session)
    month = db_session.get(PracticeMonth, pm["id"])
    ntf_id = service.create_for_publish(month, was_published=False, changed_user_ids=set())
    db_session.commit()
    assert service.deliver(now=datetime.now(UTC)) == 0  # 作った直後は公開側の送信に任せる
    assert service.deliver(now=datetime.now(UTC) + timedelta(minutes=5)) == 1
    assert db_session.scalar(select(NotificationDelivery)).status == "sent"
    assert ntf_id


# ---------- 定期実行 (受付開始・締切当日) ----------

def jst(y, m, d, h, mi=0):
    return datetime(y, m, d, h, mi, tzinfo=timezone(timedelta(hours=9)))


def scheduled_month(client, make_user, db_session, *, starts, ends):
    _, rep = make_user(role="representative")
    pm = create_month(client, rep)
    month = db_session.get(PracticeMonth, pm["id"])
    month.vote_starts_at, month.vote_ends_at = starts, ends
    db_session.flush()
    return month


def test_due_times_follow_japan_time():
    pm = PracticeMonth(year_month="2026-08", vote_starts_at=jst(2026, 7, 20, 0), vote_ends_at=jst(2026, 7, 31, 23, 59))
    assert vote_started_due_at(pm) == jst(2026, 7, 20, 8)
    assert vote_closing_due_at(pm) == jst(2026, 7, 31, 15)
    pm.vote_starts_at = jst(2026, 7, 20, 12)  # 受付開始が8時より遅ければ受付開始の時刻
    assert vote_started_due_at(pm) == jst(2026, 7, 20, 12)
    pm.vote_ends_at = jst(2026, 7, 31, 12)  # 締切が15時以前なら朝8時
    assert vote_closing_due_at(pm) == jst(2026, 7, 31, 8)
    pm.vote_ends_at = jst(2026, 7, 31, 7)  # 朝8時より前の締切には送らない
    assert vote_closing_due_at(pm) is None
    pm.vote_ends_at = jst(2026, 7, 31, 23, 59)
    assert build_message("vote_closing", pm).body == "8月の練習の投票受付は、本日23:59に締め切ります。"
    assert build_message("vote_started", pm).body == "8月の練習の投票受付を開始しました。締切は7/31 23:59です。"


def test_scheduled_notifications_are_sent_once_at_their_time(client, make_user, db_session, sender):
    month = scheduled_month(client, make_user, db_session, starts=jst(2026, 7, 20, 0), ends=jst(2026, 7, 31, 23, 59))
    _, member = make_user()
    _, other = make_user(gender="female")
    subscribe(client, member, "member")
    subscribe(client, other, "female")
    service = NotificationService(db_session)

    service.run_due(jst(2026, 7, 20, 7, 59))
    assert sender.sent == []
    service.run_due(jst(2026, 7, 20, 8, 5))
    service.run_due(jst(2026, 7, 20, 9, 5))  # 次の定期実行では送り直さない
    assert sender.sent == [("member", "8月の練習の投票受付を開始しました。締切は7/31 23:59です。")]

    sender.sent.clear()
    service.run_due(jst(2026, 7, 31, 14, 59))
    assert sender.sent == []
    service.run_due(jst(2026, 7, 31, 15, 5))
    service.run_due(jst(2026, 7, 31, 16, 5))
    assert sender.sent == [("member", "8月の練習の投票受付は、本日23:59に締め切ります。")]
    kinds = db_session.scalars(select(Notification.kind).where(Notification.practice_month_id == month.id)).all()
    assert sorted(kinds) == ["vote_closing", "vote_started"]


def test_late_run_skips_past_deadline_and_does_not_send_both_at_once(client, make_user, db_session, sender):
    scheduled_month(client, make_user, db_session, starts=jst(2026, 7, 31, 10), ends=jst(2026, 7, 31, 23, 59))
    _, member = make_user()
    subscribe(client, member, "member")
    service = NotificationService(db_session)
    # 受付開始の当日に締切がある月を15時過ぎに初めて見つけたときは、締切当日の通知だけを送る
    service.run_due(jst(2026, 7, 31, 16))
    assert sender.sent == [("member", "8月の練習の投票受付は、本日23:59に締め切ります。")]

    sender.sent.clear()
    scheduled_month_2 = db_session.scalar(select(PracticeMonth))
    scheduled_month_2.vote_ends_at = jst(2026, 7, 31, 20)
    db_session.flush()
    service.run_due(jst(2026, 8, 1, 9))  # 締切後の定期実行では送らない
    assert sender.sent == []


def test_cron_endpoint_requires_secret(client, monkeypatch, sender):
    monkeypatch.setattr(get_settings(), "cron_secret", "")
    assert client.post("/api/v1/internal/notifications/run").status_code == 401
    monkeypatch.setattr(get_settings(), "cron_secret", "s3cret")
    assert client.post("/api/v1/internal/notifications/run", headers={"Authorization": "Bearer nope"}).status_code == 401
    assert client.post("/api/v1/internal/notifications/run", headers={"Authorization": "Bearer s3cret"}).status_code == 204
