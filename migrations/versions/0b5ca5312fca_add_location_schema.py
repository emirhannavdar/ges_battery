"""add location schema

Revision ID: 0b5ca5312fca
Revises: c3f7e9a2b641
Create Date: 2026-12-07 14:47:08.883188

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0b5ca5312fca'
down_revision: Union[str, Sequence[str], None] = 'c3f7e9a2b641'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()

    op.execute(
        """
            CREATE TABLE IF NOT EXISTS public.location (
                id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                il VARCHAR(81) NOT NULL,
                ilce VARCHAR(100) NOT NULL,
                enlem DOUBLE PRECISION NOT NULL,
                boylam DOUBLE PRECISION NOT NULL,
                CONSTRAINT location_il_ilce_unique UNIQUE (il, ilce),
                CONSTRAINT location_enlem_check CHECK (enlem BETWEEN -90 AND 90),
                CONSTRAINT location_boylam_check CHECK (boylam BETWEEN -180 AND 180)
            )
        """)

    op.execute("""
        ALTER TABLE public.users
        ADD COLUMN IF NOT EXISTS location_id INTEGER
    """)

    for table in ("users", "weather_data", "live_simulation_sessions"):
        has_unmatched_locations = bind.execute(sa.text(f"""
                    SELECT EXISTS (
                        SELECT 1
                        FROM public.{table} AS source
                        LEFT JOIN public.location AS location
                            ON location.id = source.location_id
                        WHERE source.location_id IS NOT NULL
                          AND location.id IS NULL
                    )
                """)).scalar_one()

        if has_unmatched_locations:
            raise RuntimeError(
                f"public.{table} tablosunda karşılığı olmayan location_id var. "
                "Migration'ı tekrar çalıştırmadan önce bu kayıtları eşleştirin."
            )

    foreign_keys = sa.inspect(bind).get_foreign_keys("users", schema="public")
    has_location_fk = any(
        fk["constrained_columns"] == ["location_id"]
        and fk["referred_table"] == "location"
        and fk["referred_columns"] == ["id"]
        and fk["referred_schema"] in (None, "public")
        for fk in foreign_keys
    )

    if not has_location_fk:
        op.create_foreign_key(
            "users_location_id_fkey",
            "users",
            "location",
            ["location_id"],
            ["id"],
            source_schema="public",
            referent_schema="public",
        )


def downgrade() -> None:
    raise NotImplementedError(
        "Konum şemasını geri almak için veri koruyan ayrı bir migration gerekir."
    )