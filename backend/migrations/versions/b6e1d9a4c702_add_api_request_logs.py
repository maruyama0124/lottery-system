"""操作の記録 (api_operations / api_request_logs)。利用状況の画面のサーバーの負荷で使う"""
from alembic import op
import sqlalchemy as sa

revision = "b6e1d9a4c702"
down_revision = "a4d8f2c6e1b7"
branch_labels = None
depends_on = None


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    ]


def upgrade() -> None:
    op.create_table(
        "api_operations",
        sa.Column("id", sa.String(30), primary_key=True),
        sa.Column("method", sa.String(10), nullable=False),
        sa.Column("path", sa.String(255), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("method", "path", name="uq_api_operations_method_path"),
    )
    op.create_table(
        "api_request_logs",
        sa.Column("id", sa.String(30), primary_key=True),
        sa.Column("user_id", sa.String(30), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("operation_id", sa.String(30), sa.ForeignKey("api_operations.id"), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.Integer(), nullable=False),
        sa.Column("total_ms", sa.Numeric(9, 1), nullable=False),
        sa.Column("db_ms", sa.Numeric(9, 1), nullable=False),
        sa.Column("db_count", sa.Integer(), nullable=False),
        sa.Column("cpu_ms", sa.Numeric(9, 1), nullable=False),
        *_timestamps(),
    )
    op.create_index("ix_api_request_logs_requested_at", "api_request_logs", ["requested_at"])
    op.create_index("ix_api_request_logs_user_requested_at", "api_request_logs", ["user_id", "requested_at"])


def downgrade() -> None:
    op.drop_table("api_request_logs")
    op.drop_table("api_operations")
