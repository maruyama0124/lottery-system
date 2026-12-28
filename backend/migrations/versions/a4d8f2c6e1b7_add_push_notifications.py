"""Push notifications to the iOS app and browsers (D-086)."""
from alembic import op
import sqlalchemy as sa

revision = "a4d8f2c6e1b7"
down_revision = "e2b8c4f6a913"
branch_labels = None
depends_on = None


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    ]


def add_open_mode_columns() -> None:
    """users に最後に開いた方法と日時を足す。テスト用 DB (conftest) からも呼ぶ"""
    op.add_column("users", sa.Column("last_open_mode", sa.String(20), nullable=True))
    op.add_column("users", sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        "ck_users_last_open_mode", "users",
        "last_open_mode IN ('ios_app', 'standalone', 'browser', 'line')",
    )


def upgrade() -> None:
    add_open_mode_columns()

    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.String(30), primary_key=True),
        sa.Column("user_id", sa.String(30), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("channel", sa.String(10), nullable=False),
        sa.Column("token", sa.String(1024), nullable=False, unique=True),
        sa.Column("p256dh", sa.String(255), nullable=True),
        sa.Column("auth", sa.String(255), nullable=True),
        sa.Column("platform", sa.String(10), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        *_timestamps(),
        sa.CheckConstraint("channel IN ('apns', 'webpush')", name="ck_push_subscriptions_channel"),
        sa.CheckConstraint(
            "platform IN ('ios', 'android', 'desktop', 'other')", name="ck_push_subscriptions_platform"
        ),
    )
    op.create_index("ix_push_subscriptions_user", "push_subscriptions", ["user_id"])

    op.create_table(
        "notifications",
        sa.Column("id", sa.String(30), primary_key=True),
        sa.Column("practice_month_id", sa.String(30), sa.ForeignKey("practice_months.id"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        *_timestamps(),
        sa.CheckConstraint(
            "kind IN ('vote_started', 'vote_closing', 'published', 'republished')", name="ck_notifications_kind"
        ),
    )
    op.create_index(
        "uq_notifications_month_kind_scheduled", "notifications", ["practice_month_id", "kind"],
        unique=True, postgresql_where=sa.text("kind IN ('vote_started', 'vote_closing')"),
    )

    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.String(30), primary_key=True),
        sa.Column("notification_id", sa.String(30), sa.ForeignKey("notifications.id"), nullable=False),
        sa.Column("user_id", sa.String(30), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("subscription_id", sa.String(30), sa.ForeignKey("push_subscriptions.id"), nullable=False),
        sa.Column("status", sa.String(10), nullable=False, server_default="pending"),
        sa.Column("status_code", sa.Integer(), nullable=True),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('pending', 'sent', 'failed', 'expired')", name="ck_notification_deliveries_status"
        ),
    )
    op.create_index("ix_notification_deliveries_notification", "notification_deliveries", ["notification_id"])
    op.create_index("ix_notification_deliveries_status", "notification_deliveries", ["status"])


def downgrade() -> None:
    op.drop_table("notification_deliveries")
    op.drop_table("notifications")
    op.drop_table("push_subscriptions")
    op.drop_constraint("ck_users_last_open_mode", "users", type_="check")
    op.drop_column("users", "last_opened_at")
    op.drop_column("users", "last_open_mode")
