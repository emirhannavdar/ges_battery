import requests

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from api.services.visual_crossing import (
    OOP_VisualCrossing,
    get_weather_client
)
from api.response.response import _RestApi
from api.errors.request_errors import handle_request_error
from api.response.weather_response_model import WeatherData
from database.weather_db import save_weather_data
from database.database import get_db, get_lat_and_long
from auth.auth import get_current_user, User, get_current_active_user
from auth.roles import admin_require_roles, operator_require_roles

visual_crossing = APIRouter()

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