from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from auth.auth import User
from auth.roles import operator_require_roles
from database.database import get_db
from simulation.live_simulation import create_live_session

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