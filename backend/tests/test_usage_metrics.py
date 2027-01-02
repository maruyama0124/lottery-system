"""利用状況の集計。代表だけが見られ、数だけを返す"""
from datetime import date, datetime, time, timedelta, timezone

from src.db.models import (Assignment, MonthlyMemberResult, Notification, NotificationDelivery, Practice,
                           PracticeMonth, PushSubscription, User, Vote)
from tests.conftest import auth_header

URL = "/api/v1/usage-metrics"


def _month(db, *, gender="male", ended=True):
    now = datetime.now(timezone.utc)
    pm = PracticeMonth(id=f"pmn_usage_{gender}", year_month="2099-01", gender=gender, status="published",
                       vote_starts_at=now - timedelta(days=10),
                       vote_ends_at=now - timedelta(days=1) if ended else now + timedelta(days=1))
    db.add(pm)
    db.flush()
    practices = []
    for i in range(2):
        p = Practice(id=f"prc_usage_{gender}_{i}", practice_month_id=pm.id, practice_date=date(2099, 1, 10 + i),
                     starts_at=time(18), ends_at=time(21), location="体育館", capacity=1)
        db.add(p)
        practices.append(p)
    db.flush()
    return pm, practices


def test_only_representatives_can_see_usage(client, make_user) -> None:
    _uid, member = make_user()
    assert client.get(URL, headers=auth_header(member)).status_code == 403
    assert client.get(URL).status_code == 401


def test_usage_counts_members_votes_lottery_and_notifications(client, db_session, make_user) -> None:
    _rep, rep = make_user(role="representative")
    a, _ = make_user()
    b, _ = make_user()
    make_user(gender="female", grade=1)
    make_user(is_observer=True)
    pending = User(id="usr_usage_pending", line_user_id="Upending", name="承認待ち", grade=1, gender="male",
                   is_approved=False)
    db_session.add(pending)
    db_session.flush()
    db_session.get(User, a).last_open_mode = "ios_app"
    db_session.get(User, a).last_opened_at = datetime.now(timezone.utc)

    pm, (p1, p2) = _month(db_session)
    db_session.add_all([
        Vote(id="vot_u1", user_id=a, practice_id=p1.id), Vote(id="vot_u2", user_id=a, practice_id=p2.id),
        Vote(id="vot_u3", user_id=b, practice_id=p1.id),
        Assignment(id="asg_u1", practice_id=p1.id, user_id=a, assigned_via="guaranteed", publish_state="published"),
        Assignment(id="asg_u2", practice_id=p2.id, user_id=b, assigned_via="manual", publish_state="published"),
        MonthlyMemberResult(id="mmr_u1", practice_month_id=pm.id, user_id=a, votes_count=2, wins_count=1, losses_count=1),
        MonthlyMemberResult(id="mmr_u2", practice_month_id=pm.id, user_id=b, votes_count=1, wins_count=0, losses_count=1),
        PushSubscription(id="psb_u1", user_id=a, channel="apns", token="tok-a", platform="ios"),
    ])
    db_session.flush()
    ntf = Notification(id="ntf_u1", practice_month_id=pm.id, kind="published", sent_at=datetime.now(timezone.utc))
    db_session.add(ntf)
    db_session.flush()
    db_session.add(NotificationDelivery(id="ntd_u1", notification_id=ntf.id, user_id=a, subscription_id="psb_u1",
                                        status="sent"))
    db_session.flush()

    res = client.get(URL, headers=auth_header(rep))
    assert res.status_code == 200
    body = res.json()

    m = body["members"]
    assert (m["active"], m["active_male"], m["active_female"], m["observers"], m["pending"]) == (4, 3, 1, 1, 1)
    assert body["push"] == {"members_with_push": 1, "members": 4}
    assert {"mode": "ios_app", "n": 1} in body["open_mode"]
    assert {"bucket": "d1", "n": 1} in body["recency"]
    assert body["deliveries"] == [{"kind": "published", "status": "sent", "n": 1}]
    assert body["push_platform"] == [{"channel": "apns", "platform": "ios", "n": 1}]

    month = body["months"][0]
    assert (month["practices"], month["capacity"], month["voters"], month["votes"]) == (2, 2, 2, 3)
    assert (month["eligible_now"], month["assigned"], month["manual"], month["zero_wins"]) == (3, 2, 1, 1)
    assert body["votes_per_voter"] == [{"days": 1, "n": 1}, {"days": 2, "n": 1}]
    assert {v["via"] for v in body["assigned_via"]} == {"guaranteed", "manual"}

    # 名前や識別子は返さない
    text = res.text
    for secret in ("テスト", "承認待ち", "Upending", "tok-a", a, b):
        assert secret not in text


def test_server_load_records_each_api_without_ids(client, make_user, monkeypatch) -> None:
    from src.core import perf, render_metrics
    perf.reset()
    _rep, rep = make_user(role="representative")
    member_id, member = make_user()
    client.get("/api/v1/health")
    client.get("/")
    client.head("/api/v1/users/me")
    client.get("/wp-login.php")
    client.get("/api/v1/users/me", headers=auth_header(member))
    client.get("/api/v1/practice-months/pmn_missing", headers=auth_header(member))
    assert client.get(SERVER := "/api/v1/usage-metrics/server", headers=auth_header(member)).status_code == 403

    client.get("/api/v1/users/me", headers=auth_header(rep))  # 見ている代表自身の操作は出さない
    monkeypatch.setattr(render_metrics, "fetch", lambda: None)
    body = client.get(SERVER, headers=auth_header(rep)).json()
    routes = {f"{r['method']} {r['route']}": r for r in body["routes"]}
    assert "GET /health" not in routes
    assert all(r["route"].startswith("/") and r["method"] not in ("HEAD", "OPTIONS") for r in body["routes"])
    assert set(routes) == {"GET /users/me", "GET /practice-months/{pm_id}", "GET /usage-metrics/server"}
    me = routes["GET /users/me"]
    assert all(r["name"] != "テスト 太郎1" for r in body["recent"])  # 代表は最初に作ったユーザー
    assert me["count"] == 1 and me["db_count_median"] >= 1 and me["total_ms_median"] > 0
    assert routes["GET /practice-months/{pm_id}"]["count"] == 1
    assert body["render"] is None and body["render_error"] is None
    assert member_id not in str(body) and "pmn_missing" not in str(body)
    me_rows = [r for r in body["recent"] if r["route"] == "/users/me"]
    assert me_rows and me_rows[0]["name"].startswith("テスト") and me_rows[0]["grade"] == 2
    assert body["recent"][0]["at"] >= body["recent"][-1]["at"]  # 新しい順
    pm_rows = [r for r in body["recent"] if r["route"] == "/practice-months/{pm_id}"]
    assert pm_rows and pm_rows[0]["path"] == "/practice-months/{不明な月}"  # ない月の ID は出さない
    assert me_rows[0]["path"] == "/users/me"


def test_request_logs_are_saved_normalized_and_old_rows_deleted(client, db_session, make_user, monkeypatch) -> None:
    from sqlalchemy import text

    from src.core import perf, render_metrics
    perf.reset()
    monkeypatch.setattr(render_metrics, "fetch", lambda: None)
    _rep, rep = make_user(role="representative")
    member_id, member = make_user()
    for _ in range(3):
        client.get("/api/v1/users/me", headers=auth_header(member))
    client.post("/api/v1/auth/line/login", json={})  # ログイン前の操作は誰か分からない
    assert perf.flush(db_session) == 4

    # 操作の種類は1行ずつにまとまり、記録はその ID と利用者の ID だけを持つ
    ops = db_session.execute(text("SELECT method, path FROM api_operations ORDER BY path")).all()
    assert [tuple(o) for o in ops] == [("POST", "/auth/line/login"), ("GET", "/users/me")]
    logs = db_session.execute(text("SELECT user_id FROM api_request_logs")).scalars().all()
    assert logs.count(member_id) == 3 and logs.count(None) == 1

    # 90日を過ぎた行は消し、範囲外の古い行は画面に出さない
    db_session.execute(text("INSERT INTO api_request_logs (id, user_id, operation_id, requested_at, status, total_ms, db_ms, db_count, cpu_ms) "
                            "SELECT 'arl_old', :u, id, now() - interval '91 days', 200, 1, 0, 0, 0 FROM api_operations WHERE path = '/users/me'"), {"u": member_id})
    db_session.execute(text("INSERT INTO api_request_logs (id, user_id, operation_id, requested_at, status, total_ms, db_ms, db_count, cpu_ms) "
                            "SELECT 'arl_week', :u, id, now() - interval '10 days', 200, 1, 0, 0, 0 FROM api_operations WHERE path = '/users/me'"), {"u": member_id})
    perf.reset()  # 次の flush で古い行の削除を行う
    perf.flush(db_session)
    ids = set(db_session.execute(text("SELECT id FROM api_request_logs")).scalars())
    assert "arl_old" not in ids and "arl_week" in ids

    week = client.get("/api/v1/usage-metrics/server", headers=auth_header(rep)).json()
    month = client.get("/api/v1/usage-metrics/server?days=30", headers=auth_header(rep)).json()
    count = lambda body: next(r["count"] for r in body["routes"] if r["route"] == "/users/me")  # noqa: E731
    assert week["days"] == 7 and count(week) == 3 and count(month) == 4
    assert month["since"] < week["since"]
    assert client.get("/api/v1/usage-metrics/server?days=91", headers=auth_header(rep)).status_code == 400


def test_server_load_still_answers_when_render_is_unreachable(client, make_user, monkeypatch) -> None:
    import httpx
    from src.core import render_metrics

    def broken():
        raise httpx.ConnectError("down")

    monkeypatch.setattr(render_metrics, "fetch", broken)
    _rep, rep = make_user(role="representative")
    body = client.get("/api/v1/usage-metrics/server", headers=auth_header(rep)).json()
    assert body["render"] is None and body["render_error"]


def test_render_series_merge_instances_by_time() -> None:
    from src.core.render_metrics import _latest, _series
    rows = [{"values": [{"timestamp": "2026-12-01T00:00:00Z", "value": 0.1}, {"timestamp": "2026-12-01T01:00:00Z", "value": 0.2}]},
            {"values": [{"timestamp": "2026-12-01T01:00:00Z", "value": 0.3}]}]
    assert _series(rows) == [{"t": "2026-12-01T00:00:00Z", "v": 0.1}, {"t": "2026-12-01T01:00:00Z", "v": 0.3}]
    assert _latest(rows) == 0.3


def test_people_lists_members_lottery_runs_and_zero_win_voters(client, db_session, make_user) -> None:
    from src.db.models import LotteryExecution
    rep_id, rep = make_user(role="representative")
    a, _ = make_user()
    b, member = make_user(grade=1)
    pm, (p1, p2) = _month(db_session)
    db_session.add_all([
        Vote(id="vot_p1", user_id=a, practice_id=p1.id), Vote(id="vot_p2", user_id=b, practice_id=p2.id),
        PushSubscription(id="psb_p1", user_id=a, channel="apns", token="tok-p", platform="ios"),
        LotteryExecution(id="lex_p1", practice_month_id=pm.id, executed_by=rep_id, random_seed=1,
                         settings_snapshot={}, is_active=True),
        MonthlyMemberResult(id="mmr_p2", practice_month_id=pm.id, user_id=b, votes_count=1, wins_count=0, losses_count=1),
    ])
    db_session.flush()
    db_session.add(Assignment(id="asg_p1", practice_id=p1.id, user_id=a, assigned_via="guaranteed",
                              publish_state="published", lottery_execution_id="lex_p1"))
    db_session.flush()

    URL_P = "/api/v1/usage-metrics/people"
    assert client.get(URL_P, headers=auth_header(member)).status_code == 403
    res = client.get(URL_P, headers=auth_header(rep))
    assert res.status_code == 200
    body = res.json()
    people = {p["name"]: p for p in body["members"]}
    pa = people[db_session.get(User, a).name]
    assert (pa["has_push"], pa["latest_votes"], pa["latest_assigned"], pa["recent_months_voted"]) == (True, 1, 1, 1)
    assert body["executions"][0]["executed_by"] == db_session.get(User, rep_id).name
    assert body["executions"][0]["assigned"] == 1
    assert body["zero_wins"] == [{"year_month": "2099-01", "gender": "male", "name": db_session.get(User, b).name,
                                  "grade": 1, "votes_count": 1}]
    for secret in ("tok-p", "U0000", a, b):
        assert secret not in res.text


def test_excluded_users_are_not_recorded(client, db_session, make_user, monkeypatch) -> None:
    from sqlalchemy import text

    from src.core import perf
    from src.core.config import get_settings
    perf.reset()
    dev_id, dev = make_user()
    member_id, member = make_user()
    monkeypatch.setattr(get_settings(), "perf_exclude_user_ids", f" {dev_id} ,usr_other")
    client.get("/api/v1/users/me", headers=auth_header(dev))
    client.get("/api/v1/users/me", headers=auth_header(member))
    assert perf.flush(db_session) == 1
    assert db_session.execute(text("SELECT user_id FROM api_request_logs")).scalars().all() == [member_id]


def test_path_ids_are_saved_and_shown_as_month_practice_and_member(client, db_session, make_user) -> None:
    from datetime import date

    from sqlalchemy import text

    from src.core import perf
    from src.services.usage_service import display_path
    perf.reset()
    _rep, rep = make_user(role="representative")
    target_id, _ = make_user()
    client.get("/api/v1/practice-months/pmn_x/participation", headers=auth_header(rep))
    perf.flush(db_session)
    saved = db_session.execute(text("SELECT path_params FROM api_request_logs")).scalar_one()
    assert saved == {"pm_id": "pmn_x"}

    found = {"months": {"pmn_1": ("2027-01", "male")}, "practices": {"prc_1": date(2027, 1, 12)},
             "users": {target_id: "テスト 太郎2"}}
    assert display_path("/practice-months/{pm_id}/results", {"pm_id": "pmn_1"}, found) == "/practice-months/{2027年1月 男子}/results"
    assert display_path("/practices/{practice_id}/genders", {"practice_id": "prc_1"}, found) == "/practices/{1月12日の練習}/genders"
    assert display_path("/users/{user_id}/role", {"user_id": target_id}, found) == "/users/{テスト 太郎2}/role"
    assert display_path("/practice-months/{pm_id}", {}, found) == "/practice-months/{月}"  # ID を記録する前の行


def test_excluded_user_is_left_out_of_every_dashboard_number(client, db_session, make_user, monkeypatch) -> None:
    from src.core.config import get_settings
    from src.db.models import LotteryExecution
    dev_id, dev = make_user(role="representative")  # 除く人 (開発者自身。代表として抽選もする)
    _rep2, rep2 = make_user(role="representative")
    b, _ = make_user(grade=1)
    pm, (p1, _p2) = _month(db_session)
    db_session.add_all([
        Vote(id="vot_x1", user_id=dev_id, practice_id=p1.id), Vote(id="vot_x2", user_id=b, practice_id=p1.id),
        PushSubscription(id="psb_x1", user_id=dev_id, channel="apns", token="tok-x", platform="ios"),
        LotteryExecution(id="lex_x1", practice_month_id=pm.id, executed_by=dev_id, random_seed=1,
                         settings_snapshot={}, is_active=True),
        MonthlyMemberResult(id="mmr_x1", practice_month_id=pm.id, user_id=dev_id, votes_count=1, wins_count=0, losses_count=1),
    ])
    db_session.flush()
    before = client.get("/api/v1/usage-metrics", headers=auth_header(rep2)).json()
    monkeypatch.setattr(get_settings(), "perf_exclude_user_ids", dev_id)
    after = client.get("/api/v1/usage-metrics", headers=auth_header(rep2)).json()
    people = client.get("/api/v1/usage-metrics/people", headers=auth_header(rep2)).json()

    dev_name = db_session.get(User, dev_id).name
    assert after["members"]["active"] == before["members"]["active"] - 1
    assert after["push"]["members_with_push"] == before["push"]["members_with_push"] - 1
    month = lambda body: next(m for m in body["months"] if m["year_month"] == "2099-01")  # noqa: E731
    assert (month(before)["voters"], month(after)["voters"]) == (2, 1)
    assert month(after)["zero_wins"] == 0 and month(after)["executions"] == 1  # 抽選の実行は月の記録として残す
    assert dev_name not in [p["name"] for p in people["members"]]
    assert people["executions"][0]["executed_by"] == "—" and people["zero_wins"] == []
    assert dev_name not in str(people)


def test_server_load_splits_calls_by_who_called(client, make_user, monkeypatch) -> None:
    """API ごとの回数を、メンバー・代表・定期実行・ログイン前に分け、操作の記録にも役割を載せる"""
    from src.core import perf, render_metrics
    perf.reset()
    _viewer_id, viewer = make_user(role="representative")
    _other_id, other_rep = make_user(role="representative")
    _member_id, member = make_user()
    client.get("/api/v1/users/me", headers=auth_header(member))
    client.get("/api/v1/users/me", headers=auth_header(member))
    client.get("/api/v1/users/me", headers=auth_header(other_rep))
    client.post("/api/v1/internal/notifications/run")  # 合言葉なしでも、呼ばれた記録は残る
    client.post("/api/v1/auth/line/login", json={})
    monkeypatch.setattr(render_metrics, "fetch", lambda: None)
    body = client.get("/api/v1/usage-metrics/server", headers=auth_header(viewer)).json()
    routes = {f"{r['method']} {r['route']}": r for r in body["routes"]}
    who = lambda key: tuple(routes[key][k] for k in  # noqa: E731
                            ("member_count", "representative_count", "auto_count", "anonymous_count"))
    assert who("GET /users/me") == (2, 1, 0, 0)
    assert who("POST /internal/notifications/run") == (0, 0, 1, 0)
    assert who("POST /auth/line/login") == (0, 0, 0, 1)
    roles = {r["role"] for r in body["recent"] if r["route"] == "/users/me"}
    assert roles == {"member", "representative"}
    assert all(r["role"] is None for r in body["recent"] if r["route"].startswith(("/internal/", "/auth/")))
