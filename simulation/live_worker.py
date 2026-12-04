import logging
import os
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from time import monotonic, sleep

from requests.exceptions import HTTPError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from api.services.visual_crossing import OOP_VisualCrossing
from database.database import SessionLocal, get_lat_and_long
from database.weather_db import get_hourly_weather_window, save_weather_data
from simulation.live_simulation import LiveWeatherUnavailable, create_live_session, persist_live_minute
from simulation.live_tcp import serve_live_tcp
from simulation.live_weather import validate_hourly_weather


logger = logging.getLogger(__name__)


WEATHER_CACHE_AGE = timedelta(hours=3)
WEATHER_RECHECK_SECONDS = 600


def weather_cache_is_fresh(previous, current, following, now: datetime) -> bool:
    for start, end in ((previous, current), (current, following)):
        if end is None or end["updated_at"] is None or end["updated_at"] <= now - WEATHER_CACHE_AGE:
            return False

        temperature = start["temperature"] if start is not None else None
        temperature_row = end if temperature is None else start
        if temperature_row["updated_at"] is None or temperature_row["updated_at"] <= now - WEATHER_CACHE_AGE:
            return False
        try:
            validate_hourly_weather(end["solar_radiation"], temperature_row["temperature"])
        except ValueError:
            return False
    return True


def refresh_weather(location_id: int) -> bool:
    now = datetime.now(UTC)
    with SessionLocal() as db:
        window = get_hourly_weather_window(db, location_id, now)
        if weather_cache_is_fresh(*window, now):
            return False
        coordinates = get_lat_and_long(db, location_id)

    if coordinates is None:
        raise ValueError("Konum kaydı bulunamadı.")

    client = OOP_VisualCrossing()
    with client.session:
        weather = client.get_havadurumu(
            enlem=coordinates["enlem"],
            boylam=coordinates["boylam"],
        )

    with SessionLocal() as db:
        save_weather_data(db, location_id=location_id, weather_data=weather)
    return True


def weather_refresh_failure(exc: Exception, now: datetime) -> tuple[str, float]:
    cause = exc.__cause__
    response = cause.response if isinstance(cause, HTTPError) else None
    if response is None or response.status_code != 429:
        return "failed", WEATHER_RECHECK_SECONDS

    retry_after = response.headers.get("Retry-After", "").strip()
    try:
        delay = int(retry_after)
    except ValueError:
        try:
            retry_at = parsedate_to_datetime(retry_after)
            delay = (retry_at - now).total_seconds() if retry_at.utcoffset() is not None else 0
        except (TypeError, ValueError, OverflowError):
            delay = 0

    return "rate_limited", max(WEATHER_RECHECK_SECONDS, delay)


def process_minute(minute_at: datetime) -> set[int]:
    with SessionLocal() as db:
        sessions = db.execute(
            text("""
                SELECT id, location_id
                FROM public.live_simulation_sessions
                WHERE stopped_at IS NULL
                  AND started_at <= :minute_at
                ORDER BY started_at
            """),
            {"minute_at": minute_at},
        ).mappings().all()

    for session in sessions:
        try:
            with SessionLocal.begin() as db:
                persist_live_minute(
                    db,
                    session_id=session["id"],
                    minute_at=minute_at,
                )
        except LiveWeatherUnavailable as exc:
            logger.warning("Oturum %s: %s", session["id"], exc)
        except Exception:
            logger.exception("Canlı simülasyon adımı başarısız: %s", session["id"])

    return {session["location_id"] for session in sessions}


def ensure_automatic_session() -> None:
    configured_user = os.getenv("LIVE_AUTO_USER_ID")
    if not configured_user:
        return

    user_id = int(configured_user)
    inverter_count = int(os.getenv("LIVE_AUTO_INVERTER_COUNT", "3"))
    if not 1 <= inverter_count <= 100:
        raise ValueError("LIVE_AUTO_INVERTER_COUNT 1 ile 100 arasında olmalı.")

    with SessionLocal.begin() as db:
        user = db.execute(
            text("""
                SELECT location_id
                FROM public.users
                WHERE id = :id AND disabled IS NOT TRUE
                  AND role IN ('admin', 'operator')
                FOR UPDATE
            """),
            {"id": user_id},
        ).mappings().one_or_none()

        if user is None or user["location_id"] is None:
            raise ValueError("Otomatik oturum için konumu atanan aktif bir operatör veya yönetici seçin.")

        location_id = user["location_id"]
        running = db.execute(
            text("""
                SELECT id
                FROM public.live_simulation_sessions
                WHERE user_id = :user_id AND location_id = :location_id
                  AND stopped_at IS NULL
                ORDER BY started_at DESC, id DESC
                LIMIT 1
            """),
            {"user_id": user_id, "location_id": location_id},
        ).scalar_one_or_none()
        if running is None:
            running = create_live_session(
                db, user_id=user_id, location_id=location_id, inverter_count=inverter_count,
            )
        logger.info("Otomatik canlı oturum: %s", running)


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    logger.info("Canlı simülasyon worker'ı başladı.")

    pending: dict[int, Future[bool]] = {}
    refresh_after: dict[int, float] = {}
    weather_status: dict[int, str] = {}

    with serve_live_tcp(weather_status), ThreadPoolExecutor(max_workers=2) as executor:
        ensure_automatic_session()
        while True:
            minute_at = datetime.now(UTC).replace(second=0, microsecond=0)
            now = monotonic()

            for location_id, job in list(pending.items()):
                if not job.done():
                    continue

                del pending[location_id]
                try:
                    refreshed = job.result()
                except Exception as exc:
                    status, delay = weather_refresh_failure(exc, datetime.now(UTC))
                    weather_status[location_id] = status
                    refresh_after[location_id] = now + delay
                    logger.warning(
                        "Konum %s için hava verisi yenilenemedi (%s). Sonraki deneme %.0f saniye sonra.",
                        location_id,
                        status,
                        delay,
                    )
                else:
                    refresh_after[location_id] = now + WEATHER_RECHECK_SECONDS
                    if refreshed:
                        weather_status.pop(location_id, None)
                        logger.info("Konum %s için hava verisi yenilendi.", location_id)

            try:
                locations = process_minute(minute_at)
            except SQLAlchemyError:
                logger.exception("Canlı oturumlar okunamadı.")
            else:
                for location_id in locations:
                    if location_id in pending or now < refresh_after.get(location_id, 0):
                        continue
                    pending[location_id] = executor.submit(refresh_weather, location_id)

            next_minute = minute_at + timedelta(minutes=1)
            delay = (next_minute - datetime.now(UTC)).total_seconds()
            sleep(max(0, delay))


if __name__ == "__main__":
    main()