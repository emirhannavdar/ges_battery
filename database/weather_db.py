from sqlalchemy import text
from datetime import UTC, datetime, timedelta
from sqlalchemy.orm import Session

def save_weather_data(db, location_id: int, weather_data: dict):

    timezone_name = weather_data["timezone"]

    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo(timezone_name)

    for day in weather_data["days"]:
        for hour in day["hours"]:

            measurement_time = datetime.fromisoformat(
                f'{day["datetime"]}T{hour["datetime"]}'
            ).replace(tzinfo=tz)

            db.execute(
                text("""
                    INSERT INTO weather_data (
                        location_id,
                        measurement_time,
                        temperature,
                        solar_radiation,
                        cloud_cover,
                        datetime_hours,
                        datetime_days,
                        updated_at
                    )
                    VALUES (
                        :location_id,
                        :measurement_time,
                        :temperature,
                        :solar_radiation,
                        :cloud_cover,
                        :datetime_hours,
                        :datetime_days,
                        NOW()
                    )
                    ON CONFLICT (location_id, measurement_time)
                    DO UPDATE SET
                        temperature = EXCLUDED.temperature,
                        solar_radiation = EXCLUDED.solar_radiation,
                        cloud_cover = EXCLUDED.cloud_cover,
                        datetime_hours = EXCLUDED.datetime_hours,
                        datetime_days = EXCLUDED.datetime_days,
                        updated_at = NOW()
                """),
                {
                    "location_id": location_id,
                    "measurement_time": measurement_time,
                    "temperature": hour.get("temp"),
                    "solar_radiation": hour.get("solarradiation"),
                    "cloud_cover": hour.get("cloudcover"),
                    "datetime_hours": hour.get("datetime"),
                    "datetime_days": day.get("datetime")
                }
            )

    db.commit()

def get_hourly_weather_window(
    db: Session,
    location_id: int,
    minute_at: datetime,
):
    if minute_at.utcoffset() is None:
        raise ValueError("Dakika bilgisi saat dilimi içermelidir.")

    start = minute_at.astimezone(UTC).replace(
        minute=0, second=0, microsecond=0
    )
    end = start + timedelta(hours=1)
    next_end = end + timedelta(hours=1)

    rows = db.execute(
        text("""
            SELECT measurement_time, temperature, solar_radiation, cloud_cover, updated_at
            FROM weather_data
            WHERE location_id = :location_id
              AND measurement_time IN (:start, :end, :next_end)
        """),
        {
            "location_id": location_id,
            "start": start,
            "end": end,
            "next_end": next_end,
        },
    ).mappings()

    by_time = {row["measurement_time"]: row for row in rows}
    return by_time.get(start), by_time.get(end), by_time.get(next_end)

def get_current_weather_summary(db: Session, location_id: int, now: datetime):
    hour_start = now.astimezone(UTC).replace(minute=0, second=0, microsecond=0)
    hour_end = hour_start + timedelta(hours=1)
    row = db.execute(
        text("""
            SELECT l.il, l.ilce,
                COALESCE(w_start.temperature, w_end.temperature) AS temperature_c,
                COALESCE(w_start.cloud_cover, w_end.cloud_cover) AS cloud_cover_pct,
                w_end.solar_radiation AS irradiance_w_m2,
                GREATEST(w_start.updated_at, w_end.updated_at) AS last_updated_at
            FROM location AS l
            LEFT JOIN weather_data AS w_start
                ON w_start.location_id = l.id AND w_start.measurement_time = :hour_start
            LEFT JOIN weather_data AS w_end
                ON w_end.location_id = l.id AND w_end.measurement_time = :hour_end
            WHERE l.id = :location_id
        """),
        {"location_id": location_id, "hour_start": hour_start, "hour_end": hour_end},
    ).mappings().first()

    if row is None:
        return None
    return {**row, "hour_start": hour_start}





















