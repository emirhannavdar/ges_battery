import json
import logging
import os
from collections.abc import Mapping
from contextlib import contextmanager
from socket import create_connection
from socketserver import StreamRequestHandler, ThreadingTCPServer
from threading import Thread

from sqlalchemy import text
from sqlalchemy.orm import Session

from database.database import SessionLocal


logger = logging.getLogger(__name__)
HOST = "127.0.0.1"
MAX_REQUEST = 4096
MAX_RESPONSE = 32768


class SimulatorUnavailable(Exception):
    pass


def tcp_port() -> int:
    return int(os.getenv("LIVE_TCP_PORT", "8766"))


def load_snapshot(db: Session, user_id: int, location_id: int) -> dict:
    row = db.execute(
        text("""
            SELECT s.stopped_at IS NULL AS active, s.started_at,
                s.state -> 'config' AS config,
                r.minute_at, r.reading
            FROM public.live_simulation_sessions AS s
            LEFT JOIN LATERAL (
                SELECT minute_at, reading
                FROM public.live_simulation_readings
                WHERE session_id = s.id
                ORDER BY minute_at DESC
                LIMIT 1
            ) AS r ON TRUE
            WHERE s.user_id = :user_id AND s.location_id = :location_id
            ORDER BY active DESC,
                CASE WHEN s.stopped_at IS NULL THEN s.started_at ELSE r.minute_at END DESC NULLS LAST,
                s.started_at DESC, s.id DESC
            LIMIT 1
        """),
        {"user_id": user_id, "location_id": location_id},
    ).mappings().first()

    if row is None:
        return {"active": False, "site": None, "latest": None}

    config = row["config"]
    reading = row["reading"]
    latest = None
    if reading is not None:
        inverters = reading["inverters"]
        latest = {
            "minute_at": row["minute_at"].isoformat(),
            "grid_power_kw": reading["transformer"]["output_power_kw"],
            "inverter_power_kw": reading["total"]["active_power_kw"],
            "inverters": {
                inverter_id: inverter["ac_power_kw"]
                for inverter_id, inverter in inverters.items()
            },
            "inverter_telemetry": {
                inverter_id: {
                    "status": inverter.get("status"),
                    "fault_reason": inverter.get("fault_reason"),
                    "energy_kwh": inverter.get("energy_kwh"),
                    "cell_temperature_c": inverter.get("cell_temperature_c"),
                }
                for inverter_id, inverter in inverters.items()
            },
        }

    return {
        "active": row["active"],
        "site": {
            "started_at": row["started_at"].isoformat(),
            "inverter_count": config["inverter_count"],
            "inverter_ac_rated_kw": config["inverter_ac_rated_kw"],
        },
        "latest": latest,
    }


class LiveHandler(StreamRequestHandler):
    def handle(self) -> None:
        self.connection.settimeout(2)
        try:
            line = self.rfile.readline(MAX_REQUEST + 1)
            if not line.endswith(b"\n") or len(line) > MAX_REQUEST:
                return

            request = json.loads(line)
            if not isinstance(request, dict):
                return

            user_id = request.get("user_id")
            location_id = request.get("location_id")
            if type(user_id) is not int or type(location_id) is not int:
                return
            if user_id <= 0 or location_id <= 0:
                return

            with SessionLocal() as db:
                snapshot = load_snapshot(db, user_id, location_id)

            snapshot["weather_refresh_status"] = self.server.weather_status.get(location_id)
            message = json.dumps(snapshot, allow_nan=False)
            self.wfile.write(message.encode("utf-8") + b"\n")
        except (OSError, ValueError):
            return
        except Exception:
            logger.exception("Canlı TCP isteği işlenemedi.")


class LiveServer(ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, address: tuple[str, int], weather_status: Mapping[int, str]):
        self.weather_status = weather_status
        super().__init__(address, LiveHandler)


@contextmanager
def serve_live_tcp(weather_status: Mapping[int, str] | None = None):
    """Expose the simulator's read-only feed on the local machine."""
    with LiveServer((HOST, tcp_port()), weather_status if weather_status is not None else {}) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        logger.info("Canlı simülatör TCP: %s:%s", HOST, server.server_address[1])
        try:
            yield
        finally:
            server.shutdown()
            thread.join()


def read_simulator(user_id: int, location_id: int) -> dict:
    request = json.dumps({"user_id": user_id, "location_id": location_id})
    try:
        with create_connection((HOST, tcp_port()), timeout=2) as connection:
            connection.sendall(request.encode("utf-8") + b"\n")
            with connection.makefile("rb") as stream:
                line = stream.readline(MAX_RESPONSE + 1)

        if not line.endswith(b"\n") or len(line) > MAX_RESPONSE:
            raise ValueError("Incomplete simulator response")
        data = json.loads(line)
        if not isinstance(data, dict) or type(data.get("active")) is not bool or "latest" not in data:
            raise ValueError("Invalid simulator response")
        return data
    except (OSError, ValueError) as exc:
        raise SimulatorUnavailable("Canlı simülatöre ulaşılamıyor.") from exc
