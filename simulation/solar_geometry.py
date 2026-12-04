from datetime import datetime
from math import isfinite

import pandas as pd
from pvlib import irradiance, solarposition


def calculate_poa(
    ghi: float,
    *,
    at: datetime,
    latitude: float,
    longitude: float,
    tilt: float,
    azimuth: float,
) -> float:
    if at.utcoffset() is None:
        raise ValueError("Güneş konumu için saat dilimi gerekli.")
    if not isfinite(ghi) or ghi < 0:
        raise ValueError("Işınım sıfır veya pozitif olmalıdır.")
    if not 0 <= tilt <= 90 or not 0 <= azimuth < 360:
        raise ValueError("Panel eğimi veya azimutu geçersiz.")
    if ghi == 0:
        return 0.0

    sun = solarposition.get_solarposition(
        pd.DatetimeIndex([at]), latitude, longitude,
    ).iloc[0]
    zenith = float(sun["zenith"])
    if zenith >= 90:
        return 0.0

    components = irradiance.erbs(ghi, zenith, at.timetuple().tm_yday)
    poa = irradiance.get_total_irradiance(
        surface_tilt=tilt,
        surface_azimuth=azimuth,
        solar_zenith=zenith,
        solar_azimuth=float(sun["azimuth"]),
        dni=components["dni"],
        ghi=ghi,
        dhi=components["dhi"],
        model="isotropic",
    )
    return max(0.0, float(poa["poa_global"]))