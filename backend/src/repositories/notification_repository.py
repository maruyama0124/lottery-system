"""push_subscriptions / notifications / notification_deliveries へのアクセス層 (D-086)"""
from datetime import datetime

from sqlalchemy import exists, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.core.ids import generate_id
from src.db.models import (
    Notification,
    NotificationDelivery,
    Practice,
    PracticeMonth,
    PushSubscription,
    User,
)


class NotificationRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    # ---------- 端末の登録 ----------

    def get_subscription_by_token(self, token: str) -> PushSubscription | None:
        return self.db.scalar(select(PushSubscription).where(PushSubscription.token == token))

    def add_subscription(self, **fields) -> PushSubscription:
        sub = PushSubscription(id=generate_id("psb"), **fields)
        self.db.add(sub)
        self.db.flush()
        return sub

    def list_active_subscriptions(self, user_ids: set[str]) -> list[PushSubscription]:
        if not user_ids:
            return []
        return list(self.db.scalars(select(PushSubscription).where(
            PushSubscription.user_id.in_(user_ids), PushSubscription.is_deleted.is_(False)
        ).order_by(PushSubscription.id)))

    # ---------- 送り先 ----------

    def list_recipients(self, gender: str) -> list[User]:
        """投票と抽選の対象になる人。閲覧専用・承認待ち・退会者には送らない"""
        return list(self.db.scalars(select(User).where(
            User.gender == gender,
            User.is_deleted.is_(False),
            User.is_observer.is_(False),
            User.is_approved.is_(True),
        )))

    def active_user_ids(self, user_ids: set[str]) -> set[str]:
        if not user_ids:
            return set()
        return set(self.db.scalars(select(User.id).where(User.id.in_(user_ids), User.is_deleted.is_(False))))

    # ---------- 定期実行で送る月 ----------

    def list_months_in_voting_window(self, now: datetime) -> list[PracticeMonth]:
        """受付期間中で、練習日が1日以上ある月"""
        has_practice = exists().where(
            Practice.practice_month_id == PracticeMonth.id, Practice.is_deleted.is_(False)
        )
        return list(self.db.scalars(select(PracticeMonth).where(
            PracticeMonth.is_deleted.is_(False),
            PracticeMonth.vote_starts_at <= now,
            PracticeMonth.vote_ends_at > now,
            has_practice,
        ).order_by(PracticeMonth.id)))

    def has_notification(self, pm_id: str, kind: str) -> bool:
        return self.db.scalar(select(Notification.id).where(
            Notification.practice_month_id == pm_id, Notification.kind == kind,
            Notification.is_deleted.is_(False),
        ).limit(1)) is not None

    # ---------- 送信の記録 ----------

    def add_notification(self, *, pm_id: str, kind: str, sent_at: datetime) -> Notification:
        ntf = Notification(id=generate_id("ntf"), practice_month_id=pm_id, kind=kind, sent_at=sent_at)
        self.db.add(ntf)
        self.db.flush()
        return ntf

    def add_deliveries(self, ntf: Notification, subs: list[PushSubscription]) -> None:
        for sub in subs:
            self.db.add(NotificationDelivery(
                id=generate_id("ntd"), notification_id=ntf.id, user_id=sub.user_id, subscription_id=sub.id,
                status="pending",
            ))
        self.db.flush()

    def list_pending(self, notification_id: str | None = None) -> list[tuple[NotificationDelivery, PushSubscription, Notification]]:
        stmt = (
            select(NotificationDelivery, PushSubscription, Notification)
            .join(PushSubscription, PushSubscription.id == NotificationDelivery.subscription_id)
            .join(Notification, Notification.id == NotificationDelivery.notification_id)
            .where(NotificationDelivery.status == "pending", NotificationDelivery.is_deleted.is_(False))
            .order_by(NotificationDelivery.id)
        )
        if notification_id is not None:
            stmt = stmt.where(NotificationDelivery.notification_id == notification_id)
        return [tuple(row) for row in self.db.execute(stmt)]

    def try_add_notification(self, *, pm_id: str, kind: str, sent_at: datetime) -> Notification | None:
        """受付開始・締切当日の通知が同時に作られた場合 (部分一意インデックスの違反) は None"""
        try:
            with self.db.begin_nested():
                return self.add_notification(pm_id=pm_id, kind=kind, sent_at=sent_at)
        except IntegrityError:
            return None

    def get_month(self, pm_id: str) -> PracticeMonth | None:
        return self.db.get(PracticeMonth, pm_id)

    # ---------- トランザクション ----------

    def flush(self) -> None:
        self.db.flush()

    def commit(self) -> None:
        self.db.commit()

    def rollback(self) -> None:
        self.db.rollback()
