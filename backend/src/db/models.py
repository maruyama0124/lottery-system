"""SQLAlchemy モデル — DB設計書 (database-design/index.md) のテーブル

設計方針 (DB設計書 §1):
- 主キーは varchar(30)・プレフィックス付き ULID
- 全テーブルに created_at / updated_at (TimestampMixin)
- 論理削除は is_deleted
- JSON型は jsonb
"""
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Time,
    UniqueConstraint,
    true as sa_true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from src.db.base import Base, TimestampMixin


class User(Base, TimestampMixin):
    """メンバー (usr_)"""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    # LINE ログインで識別する (D-021 / D-042)
    line_user_id: Mapped[str | None] = mapped_column(String(50), unique=True, nullable=True)
    # Apple でサインイン (D-078)。LINE と Apple のどちらか一方で本人を特定する
    apple_user_id: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    grade: Mapped[int] = mapped_column(nullable=False)
    gender: Mapped[str] = mapped_column(String(10), nullable=False)
    is_manager: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # 閲覧専用 (D-039)。開発者・OB など現役でない人。ログインして全画面を見られるが、
    # 投票・抽選・名簿の対象外。公開済み割当がある月の参加表には残す (D-070)。
    is_observer: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # 管理者の承認 (D-077)。新規登録・再登録は false で作り、管理者が DB で true にするまで投票・抽選の対象外。
    # 既存ユーザーは承認済みとして扱うため、DB の既定値も true にしている。
    is_approved: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=sa_true()
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="member")
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # 最後にどの方法で開いたか (D-086)。ios_app / standalone / browser / line。利用状況の集計だけに使う
    last_open_mode: Mapped[str | None] = mapped_column(String(20), nullable=True)
    last_opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    @property
    def login_method(self) -> str | None:
        """登録に使ったログイン方法 (D-082)。ID そのものは外に出さず、方法だけを返す"""
        if self.apple_user_id:
            return "apple"
        if self.line_user_id:
            return "line"
        return None

    __table_args__ = (
        CheckConstraint("grade BETWEEN 1 AND 3", name="ck_users_grade"),
        CheckConstraint("gender IN ('male', 'female')", name="ck_users_gender"),
        CheckConstraint("role IN ('member', 'representative')", name="ck_users_role"),
        CheckConstraint(
            "last_open_mode IN ('ios_app', 'standalone', 'browser', 'line')",
            name="ck_users_last_open_mode",
        ),
        Index("ix_users_gender_grade", "gender", "grade"),
        Index("ix_users_role", "role"),
    )


class PracticeMonth(Base, TimestampMixin):
    """月別抽選単位 — 月 × 性別 (pmn_)"""

    __tablename__ = "practice_months"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    year_month: Mapped[str] = mapped_column(String(7), nullable=False)  # 'YYYY-MM'
    gender: Mapped[str] = mapped_column(String(10), nullable=False)
    vote_starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    vote_ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="draft")
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint("gender IN ('male', 'female')", name="ck_practice_months_gender"),
        CheckConstraint(
            "status IN ('draft', 'voting', 'closed', 'drawn', 'published')",
            name="ck_practice_months_status",
        ),
        UniqueConstraint("year_month", "gender", name="uq_practice_months_ym_gender"),
    )


class Practice(Base, TimestampMixin):
    """練習日 (prc_)"""

    __tablename__ = "practices"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    practice_month_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("practice_months.id"), nullable=False
    )
    practice_date: Mapped[date] = mapped_column(Date, nullable=False)
    starts_at: Mapped[time] = mapped_column(Time, nullable=False)
    ends_at: Mapped[time] = mapped_column(Time, nullable=False)
    location: Mapped[str] = mapped_column(String(255), nullable=False)
    capacity: Mapped[int | None] = mapped_column(nullable=True)  # 未設定はNULL。学年枠保存時に合計を確定
    # 参加できる学年 (D-037)。NULL は全学年。例: [1] は1年限定の練習日
    # none_as_null: Python の None を JSON の null ではなく SQL の NULL として保存する
    allowed_grades: Mapped[list[int] | None] = mapped_column(
        JSONB(none_as_null=True), nullable=True
    )
    # 備考 (D-041)。「練習試合の予定」のような一言をメンバーにも見せる
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # 日別・学年別の参加人数枠 (D-015)。抽選前に代表が設定する。未設定なら NULL
    quota_grade1: Mapped[int | None] = mapped_column(nullable=True)
    quota_grade2: Mapped[int | None] = mapped_column(nullable=True)
    quota_grade3: Mapped[int | None] = mapped_column(nullable=True)
    # 管理者がSQLで固定する例外日。API/UIからは設定させない (D-053)。
    is_assignment_locked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint("capacity >= 0", name="ck_practices_capacity"),
        Index("ix_practices_month_date", "practice_month_id", "practice_date"),
    )


class Vote(Base, TimestampMixin):
    """投票 (vot_)"""

    __tablename__ = "votes"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(30), ForeignKey("users.id"), nullable=False)
    practice_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("practices.id"), nullable=False
    )
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        UniqueConstraint("user_id", "practice_id", name="uq_votes_user_practice"),
        Index("ix_votes_practice", "practice_id"),
    )


class LotteryExecution(Base, TimestampMixin):
    """抽選実行履歴 (lot_) — REQ-005.11"""

    __tablename__ = "lottery_executions"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    practice_month_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("practice_months.id"), nullable=False
    )
    executed_by: Mapped[str] = mapped_column(String(30), ForeignKey("users.id"), nullable=False)
    random_seed: Mapped[int] = mapped_column(BigInteger, nullable=False)
    settings_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        Index("ix_lottery_executions_month_active", "practice_month_id", "is_active"),
    )


class Assignment(Base, TimestampMixin):
    """参加割当 — 抽選結果 (asg_)"""

    __tablename__ = "assignments"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    practice_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("practices.id"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(String(30), ForeignKey("users.id"), nullable=False)
    lottery_execution_id: Mapped[str | None] = mapped_column(
        String(30), ForeignKey("lottery_executions.id"), nullable=True  # 手動調整時は NULL
    )
    assigned_via: Mapped[str] = mapped_column(String(20), nullable=False)
    # メンバーへの公開状態 (D-044)。
    #   pending   … まだメンバーに見えていない (抽選直後・公開後の追加)
    #   published … 公開済みでメンバーに見えている
    #   removing  … 公開後に外したが、再公開までメンバーには見えたまま
    publish_state: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint(
            "assigned_via IN ('manager', 'grade3', 'guaranteed', 'distribution', 'overflow', 'manual')",
            name="ck_assignments_via",
        ),
        CheckConstraint(
            "publish_state IN ('pending', 'published', 'removing')",
            name="ck_assignments_publish_state",
        ),
        # is_deleted = false の行に対する部分一意インデックス (DB設計書 §3)
        Index(
            "uq_assignments_practice_user_active",
            "practice_id",
            "user_id",
            unique=True,
            postgresql_where="is_deleted = false",
        ),
        Index("ix_assignments_user", "user_id"),
    )


class MonthlyMemberResult(Base, TimestampMixin):
    """月次メンバー実績 — 落選救済の入力 (mmr_) REQ-005.9"""

    __tablename__ = "monthly_member_results"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    practice_month_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("practice_months.id"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(String(30), ForeignKey("users.id"), nullable=False)
    votes_count: Mapped[int] = mapped_column(nullable=False)
    wins_count: Mapped[int] = mapped_column(nullable=False)
    losses_count: Mapped[int] = mapped_column(nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        UniqueConstraint("practice_month_id", "user_id", name="uq_mmr_month_user"),
    )


class LotterySettings(Base, TimestampMixin):
    """抽選設定 (set_) — NFR-004.1"""

    __tablename__ = "lottery_settings"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    gender: Mapped[str] = mapped_column(String(10), unique=True, nullable=False)
    rescue_alpha: Mapped[Decimal] = mapped_column(
        Numeric(3, 2), nullable=False, default=Decimal("0.5")  # D-032
    )
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint("gender IN ('male', 'female')", name="ck_lottery_settings_gender"),
    )


class PushSubscription(Base, TimestampMixin):
    """通知の送り先の端末 (psb_) — D-086。1行が1台の端末（iOS アプリ、またはブラウザ）"""

    __tablename__ = "push_subscriptions"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(30), ForeignKey("users.id"), nullable=False)
    # apns … iOS アプリ (token は APNs のデバイストークン)
    # webpush … ブラウザ (token は購読の endpoint URL。p256dh と auth は暗号化用の公開情報)
    channel: Mapped[str] = mapped_column(String(10), nullable=False)
    token: Mapped[str] = mapped_column(String(1024), nullable=False, unique=True)
    p256dh: Mapped[str | None] = mapped_column(String(255), nullable=True)
    auth: Mapped[str | None] = mapped_column(String(255), nullable=True)
    platform: Mapped[str] = mapped_column(String(10), nullable=False)
    # 解除・ログアウト、または配信先が「この端末はもう無効」と返したら true
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint("channel IN ('apns', 'webpush')", name="ck_push_subscriptions_channel"),
        CheckConstraint(
            "platform IN ('ios', 'android', 'desktop', 'other')", name="ck_push_subscriptions_platform"
        ),
        Index("ix_push_subscriptions_user", "user_id"),
    )


class Notification(Base, TimestampMixin):
    """送った通知 (ntf_) — D-086。1回のお知らせが1行"""

    __tablename__ = "notifications"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    practice_month_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("practice_months.id"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint(
            "kind IN ('vote_started', 'vote_closing', 'published', 'republished')",
            name="ck_notifications_kind",
        ),
        # 定期実行が重なっても、受付開始と締切当日の通知は月ごとに1回だけにする
        Index(
            "uq_notifications_month_kind_scheduled",
            "practice_month_id",
            "kind",
            unique=True,
            postgresql_where="kind IN ('vote_started', 'vote_closing')",
        ),
    )


class NotificationDelivery(Base, TimestampMixin):
    """通知の宛先 (ntd_) — D-086。宛先の端末ごとに1行"""

    __tablename__ = "notification_deliveries"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    notification_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("notifications.id"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(String(30), ForeignKey("users.id"), nullable=False)
    subscription_id: Mapped[str] = mapped_column(
        String(30), ForeignKey("push_subscriptions.id"), nullable=False
    )
    # pending … 送信待ち / sent … 配信サーバーが受け付けた / failed … 失敗 / expired … 端末が無効
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="pending")
    status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'sent', 'failed', 'expired')", name="ck_notification_deliveries_status"
        ),
        Index("ix_notification_deliveries_notification", "notification_id"),
        Index("ix_notification_deliveries_status", "status"),
    )


class ApiOperation(Base, TimestampMixin):
    """API の操作の一覧 (aop_)。操作の記録が長いパスを毎行持たないよう、ここにまとめる"""

    __tablename__ = "api_operations"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    method: Mapped[str] = mapped_column(String(10), nullable=False)
    # ルートの型 (例: /practice-months/{pm_id}/results)。実際の ID は入れない
    path: Mapped[str] = mapped_column(String(255), nullable=False)

    __table_args__ = (UniqueConstraint("method", "path", name="uq_api_operations_method_path"),)


class ApiRequestLog(Base, TimestampMixin):
    """操作の記録 (arl_)。1回の API の呼び出しが1行。90日を過ぎた行は消す。IP や端末の情報は持たない"""

    __tablename__ = "api_request_logs"

    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    # ログイン前の操作 (ログイン・登録など) は null
    user_id: Mapped[str | None] = mapped_column(String(30), ForeignKey("users.id"), nullable=True)
    operation_id: Mapped[str] = mapped_column(String(30), ForeignKey("api_operations.id"), nullable=False)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[int] = mapped_column(Integer, nullable=False)
    total_ms: Mapped[Decimal] = mapped_column(Numeric(9, 1), nullable=False)
    db_ms: Mapped[Decimal] = mapped_column(Numeric(9, 1), nullable=False)
    db_count: Mapped[int] = mapped_column(Integer, nullable=False)
    cpu_ms: Mapped[Decimal] = mapped_column(Numeric(9, 1), nullable=False)
    # パスの中の ID (例: {"pm_id": "pmn_..."})。画面ではどの月・どの練習日・どの人かに置き換えて出す。ID がない API は null
    path_params: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)

    __table_args__ = (
        Index("ix_api_request_logs_requested_at", "requested_at"),
        Index("ix_api_request_logs_user_requested_at", "user_id", "requested_at"),
    )
