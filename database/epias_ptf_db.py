from sqlalchemy import text
from datetime import datetime, date
from zoneinfo import ZoneInfo
from sqlalchemy.orm import Session


def save_epias_pt_data(
        db: Session,
        epias_data: dict
) -> int:

    for item in epias_data["items"]:
        measurement_time = datetime.fromisoformat(item["date"])
        db.execute(
            text(
                """
                    INSERT INTO ptf_data (
                        measurement_time,
                        hour,
                        price,
                        price_usd,
                        price_eur,
                        created_at,
                        updated_at
                    )
                    VALUES (
                        :measurement_time,
                        :hour,
                        :price,
                        :price_usd,
                        :price_eur,
                        NOW(),
                        NOW()
                    )
                    ON CONFLICT (measurement_time)
                    DO UPDATE SET
                        hour = EXCLUDED.hour,
                        price = EXCLUDED.price,
                        price_usd = EXCLUDED.price_usd,
                        price_eur = EXCLUDED.price_eur,
                        updated_at = NOW()
                """
            ),
            {
                "measurement_time": measurement_time,
                "hour": item["hour"],
                "price": item["price"],
                "price_usd": item["priceUsd"],
                "price_eur": item["priceEur"]
            }
        )
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return len(epias_data["items"])

tz = ZoneInfo("Europe/Istanbul")

def get_ptf_values(
        db: Session,
        start_date: datetime,
        end_date: datetime,
        limit: int,
        cursor: datetime | None = None
):
    cursor_filter = "AND measurement_time < :cursor" if cursor is not None else ""

    params = {
        "start_date": start_date,
        "end_date": end_date,
        "fetch_limit": limit + 1,
    }
    if cursor is not None:
        params["cursor"] = cursor

    result = db.execute(
        text(f"""
                SELECT p.id, p.measurement_time, p.hour, p.price, p.price_usd FROM ptf_data p
                WHERE measurement_time BETWEEN :start_date AND :end_date
                {cursor_filter}
                ORDER BY measurement_time DESC
                LIMIT :fetch_limit;
            """),
        params,
    )

    return [dict(row) for row in result.mappings().all()]
