import json
import os
from uuid import UUID, uuid4
from sqlalchemy import text
from datetime import UTC, datetime, timedelta
from sqlalchemy.orm import Session
from database.weather_db import get_hourly_weather_window
from simulation.live_weather import build_minute_weather
from simulation.simulation_manager import SimulationManager
from database.database import get_lat_and_long
from simulation.solar_geometry import calculate_poa

class LiveWeatherUnavailable(Exception):
    pass


def advance_live_minute(
    db: Session,
    manager: SimulationManager,
    *,
    location_id: int,
    minute_at: datetime,
) -> dict | None:
    if minute_at.utcoffset() is None:
        raise ValueError("Dakika bilgisi saat dilimi içermelidir.")

    minute_at = minute_at.astimezone(UTC).replace(second=0, microsecond=0)
    last_minute = manager.clock.current_time

    if last_minute is not None:
        if last_minute.utcoffset() is None:
            raise ValueError("Canlı simülasyonu yeni bir oturumda başlatın.")
        if minute_at <= last_minute:
            return None

    previous, current, following = get_hourly_weather_window(
        db, location_id, minute_at
    )
    if current is None:
        raise LiveWeatherUnavailable("Bu dakikanın saatlik hava kaydı bulunamadı.")

    try:
        weather = build_minute_weather(
            previous,
            current,
            following,
            location_id=location_id,
            minute_at=minute_at,
        )
    except ValueError as exc:
        raise LiveWeatherUnavailable(str(exc)) from exc

    coordinates = get_lat_and_long(db, location_id)
    if coordinates is None:
        raise LiveWeatherUnavailable("Sahanın enlem ve boylamı bulunamadı.")

    poa = calculate_poa(
        weather["irradiance"],
        at=minute_at + timedelta(seconds=30),
        latitude=float(coordinates["enlem"]),
        longitude=float(coordinates["boylam"]),
        tilt=float(os.getenv("LIVE_PANEL_TILT_DEG", "30")),
        azimuth=float(os.getenv("LIVE_PANEL_AZIMUTH_DEG", "180")),
    )

    return manager.step(
        **weather,
        dt_seconds=60,
        datetime_days=minute_at.date().isoformat(),
        datetime_hours=minute_at.timetz().isoformat(),
        allow_clock_gap=True,
        panel_irradiance_w_m2=poa,
    )


def create_live_manager(inverter_count: int) -> SimulationManager:
    # The 120 kWp array size is a simulation assumption per 100 kW inverter.
    manager = SimulationManager(
        inverter_count=inverter_count,
        inverter_ac_rated_kw=100,
        inverter_dc_rated_kw=120,
        inverter_apparent_rated_kva=110,
    )
    manager.start()
    return manager


def create_live_session(
    db: Session,
    *,
    user_id: int,
    location_id: int,
    inverter_count: int,
) -> UUID:
    session_id = uuid4()
    manager = create_live_manager(inverter_count)

    db.execute(
        text("""
            INSERT INTO public.live_simulation_sessions (
                id, user_id, location_id, state
            )
            VALUES (
                :id, :user_id, :location_id, CAST(:state AS JSONB)
            )
        """),
        {
            "id": session_id,
            "user_id": user_id,
            "location_id": location_id,
            "state": json.dumps(manager.export_state(), allow_nan=False),
        },
    )
    return session_id


def persist_live_minute(
    db: Session,
    *,
    session_id: UUID,
    minute_at: datetime,
) -> dict | None:
    if minute_at.utcoffset() is None:
        raise ValueError("Dakika bilgisi saat dilimi içermelidir.")

    minute_at = minute_at.astimezone(UTC).replace(second=0, microsecond=0)

    session = db.execute(
        text("""
            SELECT location_id, state
            FROM public.live_simulation_sessions
            WHERE id = :id
              AND stopped_at IS NULL
              AND started_at <= :minute_at
            FOR UPDATE
        """),
        {"id": session_id, "minute_at": minute_at},
    ).mappings().one_or_none()

    if session is None:
        return None

    manager = SimulationManager.from_state(session["state"])
    reading = advance_live_minute(
        db,
        manager,
        location_id=session["location_id"],
        minute_at=minute_at,
    )
    if reading is None:
        return None

    db.execute(
        text("""
            INSERT INTO public.live_simulation_readings (
                session_id, minute_at, reading
            )
            VALUES (
                :id, :minute_at, CAST(:reading AS JSONB)
            )
        """),
        {
            "id": session_id,
            "minute_at": minute_at,
            "reading": json.dumps(reading, allow_nan=False),
        },
    )

    db.execute(
        text("""
            UPDATE public.live_simulation_sessions
            SET state = CAST(:state AS JSONB)
            WHERE id = :id
        """),
        {
            "id": session_id,
            "state": json.dumps(manager.export_state(), allow_nan=False),
        },
    )

    return reading

