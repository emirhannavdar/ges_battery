import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision = "c3f7e9a2b641"
down_revision = "8c2f4a91d7e0"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "live_simulation_sessions",
        sa.Column("id", postgresql.UUID(), primary_key=True),
        sa.Column(
            "user_id",
            sa.BigInteger(),
            sa.ForeignKey("public.users.id"),
            nullable=False,
        ),
        sa.Column("location_id", sa.Integer(), nullable=False),
        sa.Column("state", postgresql.JSONB(), nullable=False),
        sa.Column(
            "started_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("stopped_at", sa.DateTime(timezone=True), nullable=True),
        schema="public",
    )

    op.create_index(
        "idx_live_simulation_sessions_user",
        "live_simulation_sessions",
        ["user_id"],
        schema="public",
    )

    op.create_table(
        "live_simulation_readings",
        sa.Column(
            "session_id",
            postgresql.UUID(),
            sa.ForeignKey("public.live_simulation_sessions.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("minute_at", sa.DateTime(timezone=True), primary_key=True),
        sa.Column("reading", postgresql.JSONB(), nullable=False),
        schema="public",
    )


def downgrade():
    op.drop_table("live_simulation_readings", schema="public")
    op.drop_index(
        "idx_live_simulation_sessions_user",
        table_name="live_simulation_sessions",
        schema="public",
    )
    op.drop_table("live_simulation_sessions", schema="public")