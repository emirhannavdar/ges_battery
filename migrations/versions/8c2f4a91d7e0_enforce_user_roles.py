"""Require a valid role for every user."""

import sqlalchemy as sa
from alembic import op

revision = "8c2f4a91d7e0"
down_revision = "aaec19616318"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "users", "role", existing_type=sa.String(50), nullable=False, schema="public"
    )
    op.create_check_constraint(
        "users_role_check",
        "users",
        "role IN ('admin', 'operator', 'viewer')",
        schema="public",
    )


def downgrade() -> None:
    op.drop_constraint("users_role_check", "users", type_="check", schema="public")
    op.alter_column(
        "users", "role", existing_type=sa.String(50), nullable=True, schema="public"
    )
