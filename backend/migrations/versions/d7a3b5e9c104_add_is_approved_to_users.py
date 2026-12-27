"""Require administrator approval for newly registered users (D-077).

既存ユーザーは承認済みとして扱うため server_default を true にする。
新規登録・再登録はアプリが false で作り、管理者が DB で true に更新する。
"""
from alembic import op
import sqlalchemy as sa

revision = "d7a3b5e9c104"
down_revision = "c8d4e2a6b913"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column(
        "is_approved", sa.Boolean(), nullable=False, server_default=sa.true()
    ))


def downgrade() -> None:
    op.drop_column("users", "is_approved")
