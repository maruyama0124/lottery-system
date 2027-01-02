"""利用状況の集計。数だけを返し、名前・ID・LINE / Apple の識別子・端末トークンは返さない"""
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

# 1回の問い合わせで JSON にまとめて返す。日付の区切りは日本時間
USAGE_METRICS_SQL = text("""
WITH active AS (
  -- 承認済みで閲覧専用でない、退会していない人 = 投票できるメンバー
  SELECT * FROM users u WHERE u.is_deleted IS FALSE AND u.is_approved IS TRUE AND u.is_observer IS FALSE
),
recent_months AS (
  -- 性別ごとに、締切を過ぎた直近3か月
  SELECT id, gender FROM (
    SELECT pm.id, pm.gender, row_number() OVER (PARTITION BY pm.gender ORDER BY pm.year_month DESC) AS rn
    FROM practice_months pm WHERE pm.is_deleted IS FALSE AND pm.vote_ends_at < now()
  ) t WHERE rn <= 3
)
SELECT json_build_object(
  'generated_at', now(),

  'members', (SELECT row_to_json(t) FROM (
    SELECT
      (SELECT count(*) FROM active)                                     AS active,
      (SELECT count(*) FROM active WHERE gender = 'male')               AS active_male,
      (SELECT count(*) FROM active WHERE gender = 'female')             AS active_female,
      (SELECT count(*) FROM active WHERE is_manager)                    AS managers,
      count(*) FILTER (WHERE u.is_deleted IS FALSE AND u.is_observer)   AS observers,
      count(*) FILTER (WHERE u.is_deleted IS FALSE AND NOT u.is_approved AND NOT u.is_observer) AS pending,
      max(EXTRACT(EPOCH FROM now() - u.created_at) / 86400)
        FILTER (WHERE u.is_deleted IS FALSE AND NOT u.is_approved AND NOT u.is_observer) AS pending_oldest_days,
      count(*) FILTER (WHERE u.is_deleted)                              AS withdrawn,
      count(*) FILTER (WHERE u.created_at >= now() - interval '30 days') AS registered_30d
    FROM users u
  ) t),

  'by_grade', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT gender, grade, count(*) AS n FROM active WHERE NOT is_manager GROUP BY 1, 2 ORDER BY 1, 2
  ) t),

  -- どこから開いているか (D-086)。退会者を除く全員
  'open_mode', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT coalesce(last_open_mode, 'unknown') AS mode, count(*) AS n
    FROM users WHERE is_deleted IS FALSE GROUP BY 1 ORDER BY n DESC
  ) t),

  'recency', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT CASE
             WHEN last_opened_at IS NULL THEN 'never'
             WHEN last_opened_at >= now() - interval '1 day' THEN 'd1'
             WHEN last_opened_at >= now() - interval '7 days' THEN 'd7'
             WHEN last_opened_at >= now() - interval '30 days' THEN 'd30'
             ELSE 'older'
           END AS bucket, count(*) AS n
    FROM active GROUP BY 1
  ) t),

  'push', (SELECT row_to_json(t) FROM (
    SELECT (SELECT count(DISTINCT ps.user_id) FROM push_subscriptions ps JOIN active a ON a.id = ps.user_id
              WHERE ps.is_deleted IS FALSE) AS members_with_push,
           (SELECT count(*) FROM active) AS members
  ) t),

  'push_platform', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT channel, platform, count(*) AS n FROM push_subscriptions WHERE is_deleted IS FALSE
    GROUP BY 1, 2 ORDER BY n DESC
  ) t),

  'deliveries', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT n.kind, d.status, count(*) AS n
    FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id
    WHERE d.is_deleted IS FALSE AND n.is_deleted IS FALSE GROUP BY 1, 2
  ) t),

  -- 月ごとの投票・抽選・手作業の調整 (直近24件)
  'months', (SELECT coalesce(json_agg(t ORDER BY t.year_month, t.gender), '[]') FROM (
    SELECT m.year_month, m.gender, m.status, m.vote_starts_at, m.vote_ends_at,
      (SELECT count(*) FROM practices p WHERE p.practice_month_id = m.id AND p.is_deleted IS FALSE) AS practices,
      (SELECT sum(p.capacity) FROM practices p WHERE p.practice_month_id = m.id AND p.is_deleted IS FALSE) AS capacity,
      (SELECT count(DISTINCT v.user_id) FROM votes v JOIN practices p ON p.id = v.practice_id JOIN users u ON u.id = v.user_id
         WHERE p.practice_month_id = m.id AND v.is_deleted IS FALSE AND p.is_deleted IS FALSE AND NOT u.is_observer) AS voters,
      (SELECT count(*) FROM votes v JOIN practices p ON p.id = v.practice_id JOIN users u ON u.id = v.user_id
         WHERE p.practice_month_id = m.id AND v.is_deleted IS FALSE AND p.is_deleted IS FALSE AND NOT u.is_observer) AS votes,
      (SELECT count(*) FROM active a WHERE a.gender = m.gender) AS eligible_now,
      (SELECT count(*) FROM lottery_executions x WHERE x.practice_month_id = m.id AND x.is_deleted IS FALSE) AS executions,
      (SELECT count(*) FROM assignments a JOIN practices p ON p.id = a.practice_id
         WHERE p.practice_month_id = m.id AND a.is_deleted IS FALSE AND p.is_deleted IS FALSE) AS assigned,
      (SELECT count(*) FROM assignments a JOIN practices p ON p.id = a.practice_id
         WHERE p.practice_month_id = m.id AND a.is_deleted IS FALSE AND p.is_deleted IS FALSE AND a.assigned_via = 'manual') AS manual,
      (SELECT count(*) FROM monthly_member_results r
         WHERE r.practice_month_id = m.id AND r.is_deleted IS FALSE AND r.votes_count > 0 AND r.wins_count = 0) AS zero_wins
    FROM (SELECT * FROM practice_months WHERE is_deleted IS FALSE ORDER BY year_month DESC LIMIT 24) m
  ) t),

  -- 各人がその月に初めて投票した時刻が、受付期間のどこに当たるか (日本時間)
  'vote_timing', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT CASE
             WHEN at < vote_starts_at + interval '1 day' THEN 'first_day'
             WHEN (at AT TIME ZONE 'Asia/Tokyo')::date = (vote_ends_at AT TIME ZONE 'Asia/Tokyo')::date
               THEN CASE WHEN (at AT TIME ZONE 'Asia/Tokyo')::time >= time '15:00'
                         THEN 'last_day_after_reminder' ELSE 'last_day_before_reminder' END
             ELSE 'middle'
           END AS bucket, count(*) AS n
    FROM (
      SELECT pm.id, v.user_id, min(v.created_at) AS at, pm.vote_starts_at, pm.vote_ends_at
      FROM votes v JOIN practices p ON p.id = v.practice_id JOIN practice_months pm ON pm.id = p.practice_month_id
      WHERE v.is_deleted IS FALSE AND p.is_deleted IS FALSE AND pm.is_deleted IS FALSE
      GROUP BY 1, 2, 4, 5
    ) f GROUP BY 1
  ) t),

  -- 1人1か月あたりの投票した日数
  'votes_per_voter', (SELECT coalesce(json_agg(t ORDER BY t.days), '[]') FROM (
    SELECT k AS days, count(*) AS n FROM (
      SELECT p.practice_month_id, v.user_id, count(*) AS k
      FROM votes v JOIN practices p ON p.id = v.practice_id
      WHERE v.is_deleted IS FALSE AND p.is_deleted IS FALSE GROUP BY 1, 2
    ) x GROUP BY 1
  ) t),

  'assigned_via', (SELECT coalesce(json_agg(t), '[]') FROM (
    SELECT assigned_via AS via, count(*) AS n FROM assignments WHERE is_deleted IS FALSE GROUP BY 1 ORDER BY n DESC
  ) t),

  -- 登録から30日以上たつ投票できるメンバーのうち、直近3か月に一度も投票していない人
  'inactive_voters', (SELECT n FROM (
    SELECT count(*) AS n FROM active u
    WHERE u.created_at < now() - interval '30 days'
      AND EXISTS (SELECT 1 FROM recent_months r WHERE r.gender = u.gender)
      AND NOT EXISTS (
        SELECT 1 FROM votes v JOIN practices p ON p.id = v.practice_id
        JOIN recent_months r ON r.id = p.practice_month_id
        WHERE v.user_id = u.id AND v.is_deleted IS FALSE)
  ) t)
)
""")


class UsageRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def metrics(self, excluded: list[str]) -> dict[str, Any]:
        return self.db.execute(USAGE_METRICS_SQL, {"excluded": excluded}).scalar_one()

    def people(self, excluded: list[str]) -> dict[str, Any]:
        return self.db.execute(USAGE_PEOPLE_SQL, {"excluded": excluded}).scalar_one()

    def targets(self, month_ids: list[str], practice_ids: list[str], user_ids: list[str]) -> dict[str, dict]:
        """操作の記録のパスの ID を、月・練習日・名前に引き当てる"""
        return {
            "months": {r.id: (r.year_month, r.gender) for r in self.db.execute(TARGET_MONTHS_SQL, {"ids": month_ids})},
            "practices": {r.id: r.practice_date for r in self.db.execute(TARGET_PRACTICES_SQL, {"ids": practice_ids})},
            "users": {r.id: r.name for r in self.db.execute(TARGET_USERS_SQL, {"ids": user_ids})},
        }

    def server_load(self, days: int, viewer_id: str | None, excluded: list[str]) -> dict[str, Any]:
        """直近 days 日の操作の記録。viewer_id (画面を見ている代表) と excluded の人の操作は除く"""
        params = {"days": days, "viewer": viewer_id, "limit": RECENT_LIMIT, "excluded": excluded}
        return {
            "since": self.db.execute(SERVER_SINCE_SQL, params).scalar(),
            "routes": [dict(r._mapping) for r in self.db.execute(SERVER_ROUTES_SQL, params)],
            "recent": [dict(r._mapping) for r in self.db.execute(SERVER_RECENT_SQL, params)],
        }


# 誰が・どの学年が使っているか (代表だけが見る)。名前・学年・性別までで、LINE / Apple の識別子や端末のトークンは返さない
USAGE_PEOPLE_SQL = text("""
WITH latest AS (
  -- 性別ごとに、受付が始まっている直近の月
  SELECT DISTINCT ON (gender) id, gender, year_month FROM practice_months
  WHERE is_deleted IS FALSE AND vote_starts_at <= now() ORDER BY gender, year_month DESC
),
recent_months AS (
  SELECT id, gender FROM (
    SELECT pm.id, pm.gender, row_number() OVER (PARTITION BY pm.gender ORDER BY pm.year_month DESC) AS rn
    FROM practice_months pm WHERE pm.is_deleted IS FALSE AND pm.vote_ends_at < now()
  ) t WHERE rn <= 3
)
SELECT json_build_object(
  'members', (SELECT coalesce(json_agg(t ORDER BY t.gender, t.grade, t.name), '[]') FROM (
    SELECT u.name, u.grade, u.gender, u.is_manager, u.is_observer, u.is_approved, u.role, u.created_at,
           u.last_opened_at, u.last_open_mode,
           EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id AND s.is_deleted IS FALSE) AS has_push,
           l.year_month AS latest_month,
           (SELECT count(*) FROM votes v JOIN practices p ON p.id = v.practice_id
              WHERE v.user_id = u.id AND p.practice_month_id = l.id AND v.is_deleted IS FALSE AND p.is_deleted IS FALSE) AS latest_votes,
           (SELECT count(*) FROM assignments a JOIN practices p ON p.id = a.practice_id
              WHERE a.user_id = u.id AND p.practice_month_id = l.id AND a.is_deleted IS FALSE AND p.is_deleted IS FALSE) AS latest_assigned,
           (SELECT count(DISTINCT p.practice_month_id) FROM votes v JOIN practices p ON p.id = v.practice_id
              JOIN recent_months r ON r.id = p.practice_month_id
              WHERE v.user_id = u.id AND v.is_deleted IS FALSE) AS recent_months_voted,
           (SELECT count(*) FROM recent_months r WHERE r.gender = u.gender) AS recent_months
    FROM users u LEFT JOIN latest l ON l.gender = u.gender
    WHERE u.is_deleted IS FALSE
  ) t),
  'executions', (SELECT coalesce(json_agg(t ORDER BY t.executed_at DESC), '[]') FROM (
    SELECT pm.year_month, pm.gender, x.created_at AS executed_at, coalesce(eu.name, '—') AS executed_by, x.is_active,
           (SELECT count(*) FROM assignments a WHERE a.lottery_execution_id = x.id AND a.is_deleted IS FALSE) AS assigned
    FROM lottery_executions x
    JOIN practice_months pm ON pm.id = x.practice_month_id
    LEFT JOIN users eu ON eu.id = x.executed_by
    WHERE x.is_deleted IS FALSE AND pm.is_deleted IS FALSE
    ORDER BY x.created_at DESC LIMIT 100
  ) t),
  -- 投票したのに参加日が0回だった人 (月の結果の記録から)
  'zero_wins', (SELECT coalesce(json_agg(t ORDER BY t.year_month DESC, t.gender, t.grade, t.name), '[]') FROM (
    SELECT pm.year_month, pm.gender, u.name, u.grade, r.votes_count
    FROM monthly_member_results r
    JOIN practice_months pm ON pm.id = r.practice_month_id
    JOIN users u ON u.id = r.user_id
    WHERE r.is_deleted IS FALSE AND pm.is_deleted IS FALSE AND r.votes_count > 0 AND r.wins_count = 0
  ) t)
)
""")


# 操作の記録 (api_request_logs)。名前・学年・性別までを返し、利用者の ID は返さない
RECENT_LIMIT = 3000
_SERVER_WHERE = """
  l.requested_at >= now() - make_interval(days => :days)
  AND (CAST(:viewer AS varchar) IS NULL OR l.user_id IS DISTINCT FROM CAST(:viewer AS varchar))
  AND (l.user_id IS NULL OR l.user_id <> ALL(CAST(:excluded AS varchar[])))
"""
SERVER_SINCE_SQL = text(f"SELECT min(l.requested_at) FROM api_request_logs l WHERE {_SERVER_WHERE}")
SERVER_ROUTES_SQL = text(f"""
SELECT o.method, o.path AS route, count(*) AS count, count(*) FILTER (WHERE l.status >= 500) AS errors,
  -- 役割は今の users.role で数える。利用者のいない操作は、定期実行 (/internal/) とログイン前に分ける
  count(*) FILTER (WHERE u.role = 'member') AS member_count,
  count(*) FILTER (WHERE u.role = 'representative') AS representative_count,
  count(*) FILTER (WHERE u.id IS NULL AND o.path LIKE '/internal/%') AS auto_count,
  count(*) FILTER (WHERE u.id IS NULL AND o.path NOT LIKE '/internal/%') AS anonymous_count,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY l.total_ms)::numeric, 1)::float AS total_ms_median,
  round(percentile_cont(0.95) WITHIN GROUP (ORDER BY l.total_ms)::numeric, 1)::float AS total_ms_p95,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY l.db_ms)::numeric, 1)::float AS db_ms_median,
  coalesce(round(sum(l.db_ms) / nullif(sum(l.total_ms), 0), 3), 0)::float AS db_share,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY l.db_count)::float AS db_count_median,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY l.cpu_ms)::numeric, 1)::float AS cpu_ms_median
FROM api_request_logs l JOIN api_operations o ON o.id = l.operation_id
LEFT JOIN users u ON u.id = l.user_id
WHERE {_SERVER_WHERE}
GROUP BY o.method, o.path
ORDER BY count(*) DESC, o.path
""")
SERVER_RECENT_SQL = text(f"""
SELECT l.requested_at AS at, u.name, u.grade, u.gender, u.role, o.method, o.path AS route, l.path_params, l.status,
  l.total_ms::float AS total_ms, l.db_ms::float AS db_ms, l.db_count, l.cpu_ms::float AS cpu_ms
FROM api_request_logs l
JOIN api_operations o ON o.id = l.operation_id
LEFT JOIN users u ON u.id = l.user_id
WHERE {_SERVER_WHERE}
ORDER BY l.requested_at DESC
LIMIT :limit
""")


# パスの中の ID を、画面に出す名前に置き換えるための引き当て
TARGET_MONTHS_SQL = text("SELECT id, year_month, gender FROM practice_months WHERE id = ANY(:ids)")
TARGET_PRACTICES_SQL = text("SELECT id, practice_date FROM practices WHERE id = ANY(:ids)")
TARGET_USERS_SQL = text("SELECT id, name FROM users WHERE id = ANY(:ids)")


# ---- 除く人 (設定 PERF_EXCLUDE_USER_IDS。開発者自身) を、利用状況のすべての数字から外す ----
# 利用者に結びつく表を、除く人の行を外した CTE (x_...) に置き換える。抽選の実行の記録は月の記録として残し、実行した人の名前だけ出さない
_EXCLUDE_TABLES = {
    "users": "id",
    "votes": "user_id",
    "assignments": "user_id",
    "monthly_member_results": "user_id",
    "push_subscriptions": "user_id",
    "notification_deliveries": "user_id",
}
_EXCLUDE_CTES = ",\n".join(
    f"x_{t} AS (SELECT * FROM {t} WHERE {c} <> ALL(CAST(:excluded AS varchar[])))" for t, c in _EXCLUDE_TABLES.items()
)


def _excluding(sql: str) -> str:
    import re

    body = re.sub(r"\b(FROM|JOIN)\s+(" + "|".join(_EXCLUDE_TABLES) + r")\b", r"\1 x_\2", sql)
    assert body.lstrip().startswith("WITH ")
    return "WITH " + _EXCLUDE_CTES + ",\n" + body.lstrip()[len("WITH "):]


USAGE_METRICS_SQL = text(_excluding(USAGE_METRICS_SQL.text))
USAGE_PEOPLE_SQL = text(_excluding(USAGE_PEOPLE_SQL.text))
