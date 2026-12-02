import pytest

from sqlalchemy import create_engine, text
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import Session
from api.api import app
from api.endpoints import simulation_request
from auth.auth import User, get_current_active_user
from database.database import get_db
from simulation.simulation_manager import SimulationManager
from uuid import uuid4



@pytest.mark.parametrize(
    ("location_id", "expected_status"),
    [(2, 200), (3, 404)],
)

def test_step_reads_weather_for_user_location(
        authenticated_client,
        monkeypatch,
        location_id,
        expected_status
):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool
    )

    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    """
                        CREATE TABLE weather_data (
                            location_id INTEGER,
                            datetime_days TEXT,
                            datetime_hours TEXT,
                            temperature REAL,
                            solar_radiation REAL,
                            cloud_cover REAL
                        )
                    """
                )
            )

            connection.execute(
                text(
                    """
                        INSERT INTO weather_data VALUES
                            (1, '2026-12-01', '11:00:00', 20, 200, 0),
                            (2, '2026-12-01', '11:00:00', 20, 800, 0)
                    """
                )
            )

            count = connection.execute(
                text("SELECT COUNT(*) FROM weather_data")
            ).scalar_one()

            assert count == 2

        def test_db():
            with Session(engine) as session:
                yield session

        user = User(
            id=1,
            username="test-operator",
            role="operator",
            location_id = location_id
        )

        manager = SimulationManager()
        manager.start()

        monkeypatch.setattr(
            simulation_request,
            "get_user_simulation_for_update",
            lambda *args: {
                "status": "running",
                "state": manager.export_state(),
            },
        )
        monkeypatch.setattr(
            simulation_request,
            "update_simulation_state",
            lambda **kwargs: None,
        )

        monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
        monkeypatch.setitem(app.dependency_overrides, get_current_active_user, lambda: user)

        response = authenticated_client.post(
            f"/inverter/sessions/{uuid4()}/step",
            json={
                "hangi_gun": "2026-12-01",
                "saat_kac": "11:00:00",
            },
        )

        assert response.status_code == expected_status, response.text

        if expected_status == 200:
            inverters = response.json()["data"]["inverters"]
            first_inverter = next(iter(inverters.values()))
            assert first_inverter["solarradiation"] == 800.0

    finally:
        engine.dispose()















