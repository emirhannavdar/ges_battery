from collections.abc import Mapping
from datetime import UTC, datetime
from random import Random
from typing import TypedDict

class LiveWeather(TypedDict):
    irradiance: float
    ambient_temp: float
    cloud_cover: float | None


def build_minute_weather(
        current: Mapping[str, float | None],
        following: Mapping[str, float | None],
        *,
        location_id: int,
        minute_at: datetime,
) -> LiveWeather:
    if minute_at.utcoffset() is None:
        raise ValueError("Dakika bilgisi saat dilimi içermelidir")

    current_solar = current["solar_radiation"]
    following_solar = following["solar_radiation"]
    current_temp = current["temperature"]
    following_temp = following["temperature"]

    if current_solar is None or following_solar is None:
        raise ValueError("Saatlik ışınım verisi eksik.")
    if current_temp is None or following_temp is None:
        raise ValueError("Saatlik sıcaklık verisi eksik.")

    base_irradiance = (current_solar + following_solar) / 2
    minute_utc = minute_at.astimezone(UTC).replace(second=0, microsecond=0)
    random = Random(f"{location_id}:{minute_utc.isoformat()}")
    deviation = random.choice((-1,1)) * random.uniform(0.02, 0.05)

    current_cloud = current["cloud_cover"]
    following_cloud = following["cloud_cover"]
    cloud_cover = (
        (current_cloud + following_cloud) / 2
        if current_cloud is not None and following_cloud is not None
        else None
    )

    return {
        "irradiance": max(0.0, base_irradiance * (1 + deviation)),
        "ambient_temp": (current_temp + following_temp) / 2,
        "cloud_cover": cloud_cover,
    }










