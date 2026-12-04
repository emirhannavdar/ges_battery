from collections.abc import Mapping
from datetime import UTC, datetime
from functools import lru_cache
from math import fsum, isfinite, pi, sin
from random import Random
from typing import TypedDict


MAX_GHI = 1500.0
MINUTES = 60
WeatherRow = Mapping[str, float | None]


class LiveWeather(TypedDict):
    irradiance: float
    ambient_temp: float
    cloud_cover: float | None


def _valid_ghi(value: float | None) -> float | None:
    if value is None or not isfinite(value) or not 0 <= value <= MAX_GHI:
        return None
    return float(value)


def validate_hourly_weather(irradiance: float | None, temperature: float | None) -> tuple[float, float]:
    mean = _valid_ghi(irradiance)
    if mean is None:
        raise ValueError("Geçerli saatlik ışınım kaydı bulunamadı.")
    if temperature is None or not -70 <= temperature <= 70:
        raise ValueError("Geçerli saatlik sıcaklık kaydı bulunamadı.")
    return mean, float(temperature)


def _boundary_slope(left: float, right: float) -> float:
    if left == 0 or right == 0:
        return 0.0
    return 2 * left * right / (left + right)


@lru_cache(maxsize=4096)
def _minute_ghi(
    mean: float,
    previous: float | None,
    following: float | None,
    seed: str,
) -> tuple[float, ...]:
    if mean in (0.0, MAX_GHI):
        return (mean,) * MINUTES

    left = _boundary_slope(previous, mean) if previous is not None else mean
    right = _boundary_slope(mean, following) if following is not None else mean

    def energy(t: float) -> float:
        return (
            (3 * t**2 - 2 * t**3) * mean
            + (t**3 - 2 * t**2 + t) * left
            + (t**3 - t**2) * right
        )

    rng = Random(seed)
    weights = [sin(pi * (i + 0.5) / MINUTES)**2 for i in range(MINUTES)]
    noise = [rng.uniform(-1, 1) for _ in weights]
    center = fsum(w * n for w, n in zip(weights, noise)) / fsum(weights)
    noise = [w * (n - center) for w, n in zip(weights, noise)]
    scale = max(1.0, max(abs(value) for value in noise))

    values = [
        MINUTES * (energy((i + 1) / MINUTES) - energy(i / MINUTES))
        + mean * 0.03 * noise[i] / scale
        for i in range(MINUTES)
    ]

    # Sınırlandırmadan sonra 60 dakikanın ortalamasını geri kazandır.
    target = mean * MINUTES
    low = -max(values)
    high = MAX_GHI - min(values)

    for _ in range(55):
        shift = (low + high) / 2
        total = fsum(min(MAX_GHI, max(0.0, value + shift)) for value in values)
        if total < target:
            low = shift
        else:
            high = shift

    shift = (low + high) / 2
    return tuple(min(MAX_GHI, max(0.0, value + shift)) for value in values)


def build_minute_weather(
    previous: WeatherRow | None,
    current: WeatherRow,
    following: WeatherRow | None,
    *,
    location_id: int,
    minute_at: datetime,
) -> LiveWeather:
    if minute_at.utcoffset() is None:
        raise ValueError("Dakika bilgisi saat dilimi içermelidir.")

    temperature = previous["temperature"] if previous is not None else None
    if temperature is None:
        temperature = current["temperature"]
    mean, temperature = validate_hourly_weather(current["solar_radiation"], temperature)

    minute_utc = minute_at.astimezone(UTC)
    hour_start = minute_utc.replace(minute=0, second=0, microsecond=0)
    values = _minute_ghi(
        mean,
        _valid_ghi(previous["solar_radiation"]) if previous is not None else None,
        _valid_ghi(following["solar_radiation"]) if following is not None else None,
        f"{location_id}:{hour_start.isoformat()}",
    )

    return {
        "irradiance": values[minute_utc.minute],
        "ambient_temp": temperature,
        "cloud_cover": current["cloud_cover"],
    }