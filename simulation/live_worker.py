import logging
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from time import monotonic, sleep

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from api.services.visual_crossing import OOP_VisualCrossing
from database.database import SessionLocal, get_lat_and_long
from database.weather_db import save_weather_data
from simulation.live_simulation import LiveWeatherUnavailable, persist_live_minute


logger = logging.getLogger(__name__)


def refresh_weather(location_id: int) -> None:
    with SessionLocal() as db:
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


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    logger.info("Canlı simülasyon worker'ı başladı.")

    pending: dict[int, Future[None]] = {}
    refresh_after: dict[int, float] = {}

    with ThreadPoolExecutor(max_workers=2) as executor:
        while True:
            minute_at = datetime.now(UTC).replace(second=0, microsecond=0)
            now = monotonic()

            for location_id, job in list(pending.items()):
                if not job.done():
                    continue

                del pending[location_id]
                try:
                    job.result()
                except Exception as exc:
                    refresh_after[location_id] = now + 600
                    logger.warning(
                        "Konum %s için hava verisi yenilenemedi (%s).",
                        location_id,
                        type(exc).__name__,
                    )
                else:
                    refresh_after[location_id] = now + 3600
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