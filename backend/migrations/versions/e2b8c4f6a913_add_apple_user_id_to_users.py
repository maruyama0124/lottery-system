"""Allow registration with Sign in with Apple (D-078)."""
from alembic import op
import sqlalchemy as sa

revision = "e2b8c4f6a913"
down_revision = "d7a3b5e9c104"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("apple_user_id", sa.String(255), nullable=True))
    op.create_unique_constraint("uq_users_apple_user_id", "users", ["apple_user_id"])


def downgrade() -> None:
    op.drop_constraint("uq_users_apple_user_id", "users", type_="unique")
    op.drop_column("users", "apple_user_id")
