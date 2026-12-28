"""通知 (D-086) — 端末の登録、送る相手と時刻の判定、送信と結果の記録。

通知は4種類で、すべて投票と抽選の対象者（閲覧専用・承認待ち・退会者を除く）に送る。
- vote_started  … 受付開始日の 8:00 (日本時間)。受付開始がそれより遅ければ受付開始の時刻
- vote_closing  … 締切日の 15:00 (日本時間)。締切がそれ以前なら締切日の 8:00
- published     … 代表が公開したとき
- republished   … 代表が再公開したとき。参加日が変わった人だけ
受付開始と締切当日は定期実行 (run_due) で送り、月ごとに1回だけにする。
"""
import logging
from datetime import datetime, time, timedelta, timezone

from sqlalchemy.orm import Session

from src.core.datetime_utils import utcnow
from src.core.push import PushMessage, PushTarget, get_push_sender
from src.db.models import PracticeMonth, User
from src.repositories.notification_repository import NotificationRepository

logger = logging.getLogger(__name__)

JST = timezone(timedelta(hours=9))
APP_TITLE = "クエーさん"
VOTE_STARTED_AT = time(8, 0)
VOTE_CLOSING_AT = time(15, 0)
EARLY_CLOSING_AT = time(8, 0)
# 公開の直後に送る分と定期実行が同じ宛先を同時に送らないよう、定期実行はこの時間より前の送信待ちだけを拾う
RETRY_AFTER = timedelta(minutes=2)


def _at_jst(day, at: time) -> datetime:
    return datetime.combine(day, at, tzinfo=JST).astimezone(timezone.utc)


def vote_started_due_at(pm: PracticeMonth) -> datetime:
    start = pm.vote_starts_at.astimezone(JST)
    return max(pm.vote_starts_at, _at_jst(start.date(), VOTE_STARTED_AT))


def vote_closing_due_at(pm: PracticeMonth) -> datetime | None:
    """締切当日の通知を送る時刻。締切が朝 8 時以前なら送らない (None)"""
    end_day = pm.vote_ends_at.astimezone(JST).date()
    for at in (VOTE_CLOSING_AT, EARLY_CLOSING_AT):
        due = _at_jst(end_day, at)
        if due < pm.vote_ends_at:
            return due
    return None


def _month_label(pm: PracticeMonth) -> str:
    return f"{int(pm.year_month.split('-')[1])}月"


def build_message(kind: str, pm: PracticeMonth) -> PushMessage:
    month = _month_label(pm)
    end = pm.vote_ends_at.astimezone(JST)
    if kind == "vote_started":
        body = f"{month}の練習の投票受付を開始しました。締切は{end.month}/{end.day} {end:%H:%M}です。"
    elif kind == "vote_closing":
        body = f"{month}の練習の投票受付は、本日{end:%H:%M}に締め切ります。"
    elif kind == "published":
        body = f"{month}の練習の抽選結果を公開しました。"
    else:
        body = f"{month}の練習の参加日が変更されました。"
    return PushMessage(title=APP_TITLE, body=body, url="/")


class NotificationService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = NotificationRepository(db)

    # ---------- 端末の登録 (アプリ・ブラウザから) ----------

    def register(self, user: User, *, channel: str, token: str, p256dh: str | None,
                 auth: str | None, platform: str) -> None:
        """同じ端末を別の人が登録し直した場合は、その人の端末として付け替える"""
        fields = dict(user_id=user.id, channel=channel, p256dh=p256dh, auth=auth, platform=platform,
                      is_deleted=False)
        sub = self.repo.get_subscription_by_token(token)
        if sub is None:
            self.repo.add_subscription(token=token, **fields)
            return
        for key, value in fields.items():
            setattr(sub, key, value)
        self.repo.flush()

    def unregister(self, user: User, token: str) -> None:
        sub = self.repo.get_subscription_by_token(token)
        if sub is not None and sub.user_id == user.id:
            sub.is_deleted = True
            self.repo.flush()

    def record_open(self, user: User, mode: str) -> None:
        user.last_open_mode = mode
        user.last_opened_at = utcnow()
        self.repo.flush()

    # ---------- 送る通知の作成 ----------

    def _create(self, pm: PracticeMonth, kind: str, user_ids: set[str], now: datetime) -> str | None:
        """通知と宛先 (送信待ち) を記録する。受付開始・締切当日がすでにあれば作らない"""
        scheduled = kind in ("vote_started", "vote_closing")
        if scheduled and self.repo.has_notification(pm.id, kind):
            return None
        ntf = self.repo.try_add_notification(pm_id=pm.id, kind=kind, sent_at=now)
        if ntf is None:  # 定期実行が重なって、もう一方が先に記録した
            return None
        self.repo.add_deliveries(ntf, self.repo.list_active_subscriptions(user_ids))
        logger.info("notification created: id=%s kind=%s month=%s users=%d", ntf.id, kind, pm.id, len(user_ids))
        return ntf.id

    def create_for_publish(self, pm: PracticeMonth, *, was_published: bool, changed_user_ids: set[str]) -> str | None:
        """公開の処理の中で呼ぶ。初めての公開 (再抽選後を含む) は全員、公開済みの月の再公開は変わった人だけ"""
        now = utcnow()
        if was_published:
            targets = self.repo.active_user_ids(changed_user_ids)
            return self._create(pm, "republished", targets, now) if targets else None
        return self._create(pm, "published", {u.id for u in self.repo.list_recipients(pm.gender)}, now)

    def create_due(self, now: datetime | None = None) -> list[str]:
        """定期実行で呼ぶ。送る時刻を過ぎた受付開始・締切当日の通知を作る"""
        now = now or utcnow()
        created = []
        for pm in self.repo.list_months_in_voting_window(now):
            recipients = {u.id for u in self.repo.list_recipients(pm.gender)}
            closing_at = vote_closing_due_at(pm)
            closing_due = closing_at is not None and now >= closing_at
            if now >= vote_started_due_at(pm) and not self.repo.has_notification(pm.id, "vote_started"):
                # 締切当日の通知と同時になる場合は、受付開始は記録だけにして2通続けて送らない
                ntf = self._create(pm, "vote_started", set() if closing_due else recipients, now)
                if ntf and not closing_due:
                    created.append(ntf)
            if closing_due:
                ntf = self._create(pm, "vote_closing", recipients, now)
                if ntf:
                    created.append(ntf)
        return created

    # ---------- 送信 ----------

    def deliver(self, notification_id: str | None = None, *, now: datetime | None = None) -> int:
        """送信待ちの宛先に送り、結果を記録する。送った件数を返す。

        notification_id を省くと、全通知のうち少し前から残っている送信待ち (公開直後の送信の失敗など) を送る。
        """
        sender = get_push_sender()
        cutoff = (now or utcnow()) - RETRY_AFTER
        messages: dict[str, PushMessage] = {}
        count = 0
        for delivery, sub, ntf in self.repo.list_pending(notification_id):
            if notification_id is None and delivery.created_at > cutoff:
                continue
            if sub.is_deleted:
                delivery.status = "expired"
                continue
            if ntf.id not in messages:
                pm = self.repo.get_month(ntf.practice_month_id)
                messages[ntf.id] = build_message(ntf.kind, pm)
            result = sender.send(
                PushTarget(channel=sub.channel, token=sub.token, p256dh=sub.p256dh, auth=sub.auth),
                messages[ntf.id],
            )
            delivery.status, delivery.status_code = result.status, result.status_code
            if result.status == "expired":
                sub.is_deleted = True
            count += 1
            self.repo.flush()
        if count:
            logger.info("notification delivered: notification=%s count=%d", notification_id or "retry", count)
        return count

    def run_due(self, now: datetime | None = None) -> None:
        """定期実行の本体。作った通知を送り、残っている送信待ちも送り直す"""
        now = now or utcnow()
        for ntf_id in self.create_due(now):
            self.repo.commit()  # 記録を先に確定し、送信中に失敗しても二重に作らない
            self.deliver(ntf_id, now=now)
            self.repo.commit()
        self.deliver(now=now)
        self.repo.commit()


def deliver_in_background(db: Session, notification_id: str) -> None:
    """API の応答後に送る。失敗した宛先は送信待ちのまま残り、次の定期実行で送り直す"""
    service = NotificationService(db)
    try:
        service.deliver(notification_id)
        service.repo.commit()
    except Exception:  # noqa: BLE001  応答は返し終えているので、記録だけして定期実行に任せる
        service.repo.rollback()
        logger.exception("notification delivery failed: notification=%s", notification_id)
