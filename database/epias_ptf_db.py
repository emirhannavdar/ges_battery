from unittest import result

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

def get_ptf_summary(
        db: Session,
        date: date
):
    result = db.execute(
        text(f"""
            SELECT * FROM ptf_data
            WHERE DATE(measurement_time) = :date
            ORDER BY measurement_time DESC;
        """), {"date": date}
    )

    rows = [dict(row) for row in result.mappings().all()]

    if not rows:
        return {
            "count": 0,
            "min_price": None,
            "min_time": None,
            "max_price": None,
            "max_time": None,
            "average_price": None
        }

    min_row = min(rows, key=lambda x: x["price"])
    max_row = max(rows, key=lambda x: x["price"])

    avg_price = sum(row["price"] for row in rows) / len(rows)

    return {
        "count": len(rows),
        "min_price": float(min_row["price"]),
        "min_time": min_row["measurement_time"],
        "max_price": float(max_row["price"]),
        "max_time": max_row["measurement_time"],
        "average_price": round(float(avg_price), 2)
    }
