from datetime import date

import requests

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session
from api.services.visual_crossing import (
    OOP_VisualCrossing,
    get_weather_client
)
from api.response.response import _RestApi
from api.errors.request_errors import handle_request_error
from api.errors.exceptions import WeatherDataError
from api.response.weather_response_model import WeatherData
from database.weather_db import save_weather_data
from database.database import get_db, get_lat_and_long
from auth.auth import get_current_user, User, get_current_active_user
from auth.roles import admin_require_roles, operator_require_roles

visual_crossing = APIRouter()

class PastData(BaseModel):
    baslangic_tarihi: date
    bitis_tarihi: date

@visual_crossing.get(
    '',
    response_model= _RestApi[WeatherData]
)
def weather(
    client: OOP_VisualCrossing = Depends(get_weather_client),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_user: User = Depends(get_current_active_user),
    user: dict = Depends(operator_require_roles())
):
    try:
        koordinat = get_lat_and_long(db=db, location_id=active_user.location_id)

        data = client.get_havadurumu(koordinat["enlem"], koordinat["boylam"])

        save_weather_data(
            db=db,
            location_id=active_user.location_id,
            weather_data=data
        )

        return _RestApi.ok(data=data, message="Basarili")

    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="visual_crossing")

@visual_crossing.get('/past/data', response_model= _RestApi[WeatherData])
def past_weather(
    baslangic_tarihi: date,
    bitis_tarihi: date,
    client: OOP_VisualCrossing = Depends(get_weather_client),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_user: User = Depends(get_current_active_user),
    user: dict = Depends(operator_require_roles())
):
    try:
        gun_farki = (bitis_tarihi - baslangic_tarihi).days
        if gun_farki < 0:
            raise WeatherDataError("Bitiş tarihi başlangıç tarihinden önce olamaz.")

        if  gun_farki > 30:
            raise WeatherDataError("En fazla 1 ay öncesinin verisini görebilirsiniz.")

        koordinat = get_lat_and_long(db=db, location_id=active_user.location_id)

        data = client.get_past_weather_data(koordinat["enlem"], koordinat["boylam"], baslangic_tarihi, bitis_tarihi)

        save_weather_data(
            db=db,
            location_id=active_user.location_id,
            weather_data=data
        )

        print("***************")
        print(data)
        print("***************")

        return _RestApi.ok(data=data, message="Geçmiş veriler çekildi.")

    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="visual_crossing_past")



@visual_crossing.get(
    '/weather/full',
    response_model= _RestApi[WeatherData]
)
def weather_full(
        db: Session = Depends(get_db),
        client: OOP_VisualCrossing = Depends(get_weather_client),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(admin_require_roles())
):
    try:
        koordinat = get_lat_and_long(db=db, location_id=active_user.location_id)

        data = client.get_havadurumu_full(koordinat["enlem"], koordinat["boylam"])

        return _RestApi.ok(data=data, message="Basarili")


    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="visual_crossing")