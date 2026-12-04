from datetime import UTC, datetime, time, timedelta
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from auth.auth import User
from auth.roles import operator_require_roles
from database.database import get_db
from database.weather_db import get_current_weather_summary
from simulation.live_simulation import create_live_session
from simulation.live_tcp import SimulatorUnavailable, load_snapshot, read_simulator
from simulation.live_weather import validate_hourly_weather

live_router = APIRouter(prefix="/inverter/live", tags=["Live Simulation"])

Operator = Annotated[User, Depends(operator_require_roles())]
Database = Annotated[Session, Depends(get_db)]

class StartLiveRequest(BaseModel):
    inverter_count: int = Field(default=3, ge=1, le=100)

@live_router.post("/sessions", status_code=201)
def start_live_simulation(raw: StartLiveRequest, user: Operator, db: Database):
    if user.location_id is None:
        raise HTTPException(409, "Önce çalışma konumunuzu seçin.")

    session_id = create_live_session(
        db,
        user_id=user.id,
        location_id=user.location_id,
        inverter_count=raw.inverter_count,
    )
    db.commit()
    return {"id": session_id}


@live_router.get("/sessions")
def list_live_simulations(user: Operator, db: Database):
    rows = db.execute(
        text("""
            SELECT id, location_id, started_at, stopped_at
            FROM public.live_simulation_sessions
            WHERE user_id = :user_id
            ORDER BY started_at DESC
            LIMIT 50
        """),
        {"user_id": user.id},
    ).mappings().all()

    return {"sessions": [dict(row) for row in rows]}


@live_router.post("/sessions/{session_id}/stop")
def stop_live_simulation(session_id: UUID, user: Operator, db: Database):
    stopped_at = db.execute(
        text("""
            UPDATE public.live_simulation_sessions
            SET stopped_at = COALESCE(stopped_at, NOW())
            WHERE id = :id AND user_id = :user_id
            RETURNING stopped_at
        """),
        {"id": session_id, "user_id": user.id},
    ).scalar_one_or_none()

    if stopped_at is None:
        raise HTTPException(404, "Canlı simülasyon bulunamadı.")

    db.commit()
    return {"id": session_id, "stopped_at": stopped_at}


@live_router.get("/sessions/{session_id}/readings")
def get_live_readings(
    session_id: UUID,
    user: Operator,
    db: Database,
    after: AwareDatetime | None = None,
    limit: int = Query(default=60, ge=1, le=120),
):
    session = db.execute(
        text("""
            SELECT id, location_id, started_at, stopped_at
            FROM public.live_simulation_sessions
            WHERE id = :id AND user_id = :user_id
        """),
        {"id": session_id, "user_id": user.id},
    ).mappings().one_or_none()

    if session is None:
        raise HTTPException(404, "Canlı simülasyon bulunamadı.")

    query = """
        SELECT minute_at, reading
        FROM public.live_simulation_readings
        WHERE session_id = :id
    """
    params = {"id": session_id, "limit": limit}

    if after is None:
        query += " ORDER BY minute_at DESC LIMIT :limit"
    else:
        query += " AND minute_at > :after ORDER BY minute_at ASC LIMIT :limit"
        params["after"] = after

    readings = [
        dict(row) for row in db.execute(text(query), params).mappings()
    ]
    if after is None:
        readings.reverse()

    return {"session": dict(session), "readings": readings}

@live_router.get("/overview")
def get_live_overview(user: Operator, db: Database):
    zone = ZoneInfo("Europe/Istanbul")
    now = datetime.now(UTC)
    today = now.astimezone(zone).date()
    yesterday = today - timedelta(days=1)
    days = {
        day: {"date": day.isoformat(), "points": [], "inverter_kwh": None}
        for day in (yesterday, today)
    }

    if user.location_id is None:
        return {
            "connected": False,
            "active": False,
            "latest": None,
            "site": None,
            "weather": None,
            "today": days[today],
            "yesterday": days[yesterday],
        }

    try:
        snapshot = read_simulator(user.id, user.location_id)
        connected = True
    except SimulatorUnavailable:
        connected = False
        snapshot = load_snapshot(db, user.id, user.location_id)

    rows = db.execute(
        text("""
            SELECT DISTINCT ON (r.minute_at)
                r.minute_at, r.reading
            FROM public.live_simulation_readings AS r
            JOIN public.live_simulation_sessions AS s ON s.id = r.session_id
            WHERE s.user_id = :user_id
              AND s.location_id = :location_id
              AND r.minute_at >= :start
              AND r.minute_at <= :now
            ORDER BY r.minute_at, s.started_at DESC, s.id DESC
        """),
        {
            "user_id": user.id,
            "location_id": user.location_id,
            "start": datetime.combine(yesterday, time.min, tzinfo=zone),
            "now": now,
        },
    ).mappings()

    grid_totals = dict.fromkeys(days, 0.0)
    inverter_totals = dict.fromkeys(days, 0.0)
    for row in rows:
        moment = row["minute_at"].astimezone(zone)
        day = moment.date()
        reading = row["reading"]
        hours = reading["simulation"]["dt_seconds"] / 3600
        grid_totals[day] += reading["transformer"]["output_power_kw"] * hours
        inverter_totals[day] += reading["total"]["active_power_kw"] * hours
        days[day]["inverter_kwh"] = round(inverter_totals[day], 4)
        days[day]["points"].append({
            "minute": moment.hour * 60 + moment.minute,
            "kwh": round(grid_totals[day], 4),
        })

    weather = get_current_weather_summary(db, user.location_id, now)
    if weather is not None:
        try:
            validate_hourly_weather(weather["irradiance_w_m2"], weather["temperature_c"])
        except ValueError:
            weather["usable"] = False
        else:
            weather["usable"] = True

    latest = snapshot["latest"]
    return {
        "connected": connected,
        **snapshot,
        "stale": latest is not None and now - datetime.fromisoformat(latest["minute_at"]) >= timedelta(minutes=2),
        "weather": weather,
        "today": days[today],
        "yesterday": days[yesterday],
    }
