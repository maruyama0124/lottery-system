"""D-085: 退会者も observer と同じく、公開済みの割当がある月の表には残す。"""
from sqlalchemy import select

from src.db.models import Assignment, PracticeMonth
from tests.api_helpers import save_participation
from tests.conftest import auth_header
from tests.test_lottery_api import setup_month_with_votes
from tests.test_observer_history import public_rows
from tests.test_practices import create_month


def me(client, token):
    return client.get('/api/v1/users/me', headers=auth_header(token)).json()['id']


def withdraw(client, token):
    assert client.delete('/api/v1/users/me', headers=auth_header(token)).status_code == 204


def drawn_month(client, make_user):
    rep, pm, members = setup_month_with_votes(client, make_user, practices=1)
    res = client.post(f"/api/v1/practice-months/{pm['id']}/lottery", json={'seed': 1}, headers=auth_header(rep))
    assert res.status_code == 201
    return rep, pm, members


def results(client, rep, pm):
    res = client.get(f"/api/v1/practice-months/{pm['id']}/results", headers=auth_header(rep))
    assert res.status_code == 200, res.text
    return res.json()


def test_withdrawn_member_stays_in_published_month_tables(client, make_user, db_session):
    rep, pm, members = drawn_month(client, make_user)
    assert client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=auth_header(rep)).status_code == 204
    leaver, viewer = members[0], members[1]
    uid = me(client, leaver)
    before = public_rows(client, viewer, pm)[uid]
    assert before['practice_ids']

    withdraw(client, leaver)

    # 会員の参加表と代表の結果表 (メンバー別・練習日別) に残る
    assert public_rows(client, viewer, pm)[uid] == before
    full = results(client, rep, pm)
    assert next(r for r in full['by_member'] if r['user_id'] == uid)['practice_ids'] == before['practice_ids']
    assert uid in {p['user_id'] for day in full['by_practice'] for p in day['participants']}
    # 名簿・割当の調整の対象には戻らない
    assert uid not in {u['id'] for u in client.get('/api/v1/users?per_page=200', headers=auth_header(rep)).json()['items']}
    assert save_participation(client, pm['id'], pm['practices'][0]['id'], uid, False, headers=auth_header(rep)).status_code == 404
    # 参加のない別の月には出さない
    later = create_month(client, rep, year_month='2026-09')
    db_session.get(PracticeMonth, later['id']).status = 'published'
    db_session.flush()
    assert uid not in public_rows(client, viewer, later)
    assert uid not in {r['user_id'] for r in results(client, rep, later)['by_member']}


def test_withdrawal_before_publish_drops_the_pending_assignment(client, make_user, db_session):
    rep, pm, members = drawn_month(client, make_user)
    leaver, viewer = members[0], members[1]
    uid = me(client, leaver)
    assert db_session.scalar(select(Assignment).where(Assignment.user_id == uid, Assignment.is_deleted.is_(False)))

    withdraw(client, leaver)
    assert client.post(f"/api/v1/practice-months/{pm['id']}/publish", headers=auth_header(rep)).status_code == 204

    # 公開前に退会した人は参加者として公開しない
    assert uid not in public_rows(client, viewer, pm)
    assert uid not in {p['user_id'] for day in results(client, rep, pm)['by_practice'] for p in day['participants']}
    assert db_session.scalar(select(Assignment).where(Assignment.user_id == uid, Assignment.is_deleted.is_(False))) is None
    # ほかの人の割当は公開される
    assert any(row['practice_ids'] for row in public_rows(client, viewer, pm).values())
