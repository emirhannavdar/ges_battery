import time
import requests

from datetime import date, timedelta
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session
from api.services.visual_crossing import OOP_VisualCrossing, get_weather_client
from api.response.response import _RestApi
from api.errors.request_errors import handle_request_error
from api.response.weather_response_model import WeatherData
from database.weather_db import save_weather_data
from database.database import get_db, get_lat_and_long, past_location
from auth.roles import admin_require_roles, operator_require_roles
from auth.auth import get_current_user, User, get_current_active_user
from api.errors.exceptions import DomainError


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

@visual_crossing.get('/controle/past/data')
def controlePastData(
    baslangic_tarihi: date,
    client: OOP_VisualCrossing = Depends(get_weather_client),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_user: User = Depends(get_current_active_user),
    user: dict = Depends(operator_require_roles())
):
    try:
        bugun = date.today()
        bitis_tarihi = bugun + timedelta(days=14)
        gun_farki = (bitis_tarihi - baslangic_tarihi).days

        if gun_farki < 0:
            raise DomainError(f"Bitiş tarihi {bitis_tarihi} tarihinden sonra olamaz.")
        if gun_farki >= 45:
            raise DomainError(f"Geçmiş veri olarak {bugun - timedelta(days=30)} tarihine kadar görebilirsiniz")

        sonuc = past_location(db, active_user.location_id, baslangic_tarihi, bitis_tarihi)

        if not sonuc["eksik_saat_sayisi"]:
            return _RestApi.ok(
                data=sonuc,
                message="Seçilen aralıkta eksik veri yok."
            )
        return _RestApi.ok(
            data=sonuc,
            message=f"{sonuc['eksik_saat_sayisi']} saat için hava kaydı eksik."
        )

    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="visual_crossing_past")

@visual_crossing.get('/past/data')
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
        bugun =  date.today()

        if gun_farki < 0:
            raise DomainError("Bitiş tarihi başlangıç tarihinden önce olamaz.")

        if  gun_farki > 30:
            raise DomainError("En fazla 1 ay öncesinin verisini görebilirsiniz.")

        if bugun + timedelta(days=14) < bitis_tarihi:
            raise DomainError("En fazla 2 haftalık verileri görebilirsiniz")


        sonuc = past_location(db, active_user.location_id, baslangic_tarihi, bitis_tarihi)

        eksik_tarihler = [item["tarih"] for item in sonuc["eksik_saatler"]]
        koordinat = get_lat_and_long(db=db, location_id=active_user.location_id)

        if not eksik_tarihler:
            return _RestApi.ok(data=eksik_tarihler ,message="Eksik data yok.")

        for tarih in eksik_tarihler:
            gun = date.fromisoformat(tarih)

            data = client.get_past_weather_data(
                enlem=koordinat["enlem"],
                boylam=koordinat["boylam"],
                tarih=gun
            )

            save_weather_data(
                db=db,
                location_id=active_user.location_id,
                weather_data=data
            )
            time.sleep(1)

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