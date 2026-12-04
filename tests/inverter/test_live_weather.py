from contextlib import nullcontext
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime

import pytest
from requests import Response
from requests.exceptions import HTTPError

from simulation import live_worker


NOW = datetime(2026, 12, 4, 13, 30, tzinfo=UTC)


def hour(**overrides):
    return {"updated_at": NOW - timedelta(hours=1), "temperature": 4.0, "solar_radiation": 0.0} | overrides


def test_recent_weather_skips_provider(monkeypatch):
    record = hour(updated_at=datetime.now(UTC))
    monkeypatch.setattr(
        live_worker,
        "get_hourly_weather_window",
        lambda *_: (None, record, record),
    )
    monkeypatch.setattr(live_worker, "SessionLocal", nullcontext)

    def unexpected_provider_call(*args):
        pytest.fail("Fresh current and following hours should not contact the provider")

    monkeypatch.setattr(live_worker, "get_lat_and_long", unexpected_provider_call)
    monkeypatch.setattr(live_worker, "OOP_VisualCrossing", unexpected_provider_call)
    assert live_worker.refresh_weather(1) is False


@pytest.mark.parametrize(
    ("current", "following"),
    [
        (None, hour()),
        (hour(solar_radiation=None), hour()),
        (hour(temperature=None), hour()),
        (hour(updated_at=NOW - timedelta(hours=3)), hour()),
        (hour(), None),
        (hour(), hour(solar_radiation=1600)),
    ],
)
def test_incomplete_or_old_weather_needs_refresh(current, following):
    assert not live_worker.weather_cache_is_fresh(None, current, following, NOW)


@pytest.mark.parametrize(
    ("status_code", "retry_after", "expected"),
    [
        (429, "", ("rate_limited", 600)),
        (429, "60", ("rate_limited", 600)),
        (429, "1200", ("rate_limited", 1200)),
        (429, format_datetime(NOW + timedelta(minutes=20)), ("rate_limited", 1200)),
        (503, "1200", ("failed", 600)),
    ],
)
def test_weather_provider_failure_and_retry_delay(status_code, retry_after, expected):
    response = Response()
    response.status_code = status_code
    response.headers["Retry-After"] = retry_after
    wrapped_error = RuntimeError()
    wrapped_error.__cause__ = HTTPError(response=response)
    assert live_worker.weather_refresh_failure(wrapped_error, NOW) == expected
