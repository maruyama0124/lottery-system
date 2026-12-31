"""操作の記録にパスの中の ID を足す (どの月・どの練習日・どの人の操作かを画面に出すため)"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "c2f7a8e5d913"
down_revision = "b6e1d9a4c702"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("api_request_logs", sa.Column("path_params", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("api_request_logs", "path_params")
