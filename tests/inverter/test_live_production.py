import pytest

from simulation.live_simulation import create_live_manager
from simulation.simulation_manager import SimulationManager


@pytest.mark.parametrize(
    ("panel_irradiance", "ambient_temperature", "expected_kw"),
    [
        (0, 20, (0, 0)),
        (65, 15, (5, 10)),
        (145, 15, (10, 15)),
        (800, 25, (70, 75)),
        (1400, 0, (100, 100)),
    ],
)
def test_live_inverter_output_and_grid_energy(panel_irradiance, ambient_temperature, expected_kw):
    manager = SimulationManager.from_state(create_live_manager(3).export_state())
    reading = manager.step(
        irradiance=panel_irradiance,
        ambient_temp=ambient_temperature,
        dt_seconds=60,
        datetime_days="2026-12-04",
        datetime_hours="10:00:00+00:00",
        panel_irradiance_w_m2=panel_irradiance,
    )

    powers = [inverter["ac_power_kw"] for inverter in reading["inverters"].values()]
    assert len(powers) == reading["total"]["inverter_count"] == 3
    assert all(expected_kw[0] <= kw <= expected_kw[1] for kw in powers)
    total_kw = reading["total"]["active_power_kw"]
    grid_kw = reading["transformer"]["output_power_kw"]
    assert total_kw == pytest.approx(sum(powers))
    assert grid_kw == pytest.approx(total_kw * 0.99, abs=0.001)
    assert reading["energy_analyzer"]["energy_kwh"] == pytest.approx(total_kw / 60, abs=0.0001)
