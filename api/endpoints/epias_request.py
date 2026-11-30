from datetime import datetime, date

import requests
import logging

from fastapi import APIRouter, Query, Depends
from sqlalchemy.orm import Session
from api.services.epias import OOP_Epias, get_epias_client
from api.services.epias_params import EpiasTGTToken
from api.errors.exceptions import AuthenticationError
from api.errors.request_errors import handle_request_error
from api.response.response import _RestApi
from api.response.epias_response_model import PTFData, KPTFData
from auth.auth import User, get_current_user, get_current_active_user
from database.database import get_db
from database.epias_ptf_db import save_epias_pt_data, get_ptf_values, get_ptf_summary
from auth.roles import admin_require_roles, operator_require_roles
from api.errors.exceptions import ExternalServiceError


logger = logging.getLogger(__name__)

epias = APIRouter()


@epias.post('/token')
async def tgt_token(
        raw: EpiasTGTToken,
        client: OOP_Epias = Depends(get_epias_client),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(admin_require_roles())
):
    if raw.username == "" or raw.password == "":
        logger.info("Kullanıcı adı veya şifre boş bırakılamaz.")
        raise AuthenticationError("Kullanıcı adı veya şifre boş bırakılamaz.")
    try:
        token = client.post_TGT_token(raw.username, raw.password)
        logger.info("TGT Token alındı.")
        return _RestApi.ok(data=token,message="basarılı")

    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="EPİAŞ TGT Token")

@epias.post(
    '/PTF',
    response_model=_RestApi[PTFData]
)
def ptf(
        startDate: str = Query(..., examples="yyyy-aa-ggT00:00:00+03:00", description="Başlangıç tarihi"),
        endDate: str = Query(..., examples="yyyy-aa-ggT00:00:00+03:00", description="Bitiş tarihi"),
        client: OOP_Epias = Depends(get_epias_client),
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(operator_require_roles())
):
    try:
        data = client.post_PTF(startDate, endDate)

        save_epias_pt_data(
            db=db,
            epias_data=data
        )

        logger.info("PTF verileri çekildi.")
        return _RestApi.ok(data=data,message="PTF verileri çekildi")


    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="EPİAŞ PTF Data")

@epias.get('/PTF/Summary/{date}',)
def GetPtfSummary(
        date: date,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(admin_require_roles())
):
    result = get_ptf_summary(
        db=db,
        date=date
    )

    return result

@epias.get('/PTF/{startDate}/{endDate}')
def GetPtfValues(
        startDate: datetime,
        endDate: datetime,
        db: Session = Depends(get_db),
        limit: int = Query(default=24, ge=1, le=168),
        cursor: datetime | None = Query(default=None),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(admin_require_roles())
):
    if endDate <= startDate:
        raise ExternalServiceError("Başlangı tarihi bitiş tarihinden önce olmalıdır.")

    rows = get_ptf_values(
        db=db,
        start_date=startDate,
        end_date=endDate,
        limit=limit,
        cursor=cursor
    )

    if not rows:
        raise ExternalServiceError("PTF kaydı bulunamadı.")

    items = rows[:limit]
    next_cursor = items[-1]["measurement_time"] if len(rows) > limit else None

    return _RestApi.ok(
        data={"items": items, "next_cursor": next_cursor},
        message="PTF verileri getirildi."
    )



@epias.post(
    '/KPTF',
    response_model=_RestApi[KPTFData]
)
def kptf(
        startDate: str = Query(..., examples="yyyy-aa-ggT00:00:00+03:00", description="Başlangıç tarihi"),
        client: OOP_Epias = Depends(get_epias_client),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(admin_require_roles())
):
    try:
        data = client.post_KPTF(startDate)
        logger.info("KPTF verileri çekildi.")
        return _RestApi.ok(data=data,message="Basarili")

    except requests.exceptions.RequestException as e:
        handle_request_error(e, service_name="EPİAŞ KPTF Data")


