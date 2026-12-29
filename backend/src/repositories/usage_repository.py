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

    def metrics(self) -> dict[str, Any]:
        return self.db.execute(USAGE_METRICS_SQL).scalar_one()
