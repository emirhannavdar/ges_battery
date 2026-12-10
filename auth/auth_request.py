import logging
import pathlib
import string
import redis
import os
import secrets

from sqlalchemy import text
from uuid import UUID
from typing import Annotated, Optional
from fastapi import Depends, APIRouter, HTTPException, Response, Request, Query
from fastapi.security import OAuth2PasswordRequestForm
from dotenv import load_dotenv
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from fastapi.responses import JSONResponse
from api.errors.exceptions import AuthenticationError, ForbiddenError, UnprocessableEntityError
from auth.geocoding import konum_adayları_getir
from auth.auth import (
    UserInDB,
    User,
    get_current_user,
    auth_client,
    get_current_active_user,
    refresh_token_scheme,
    UserRole
)
from database.database import (
    get_db,
    get_user_db,
    get_user_by_email,
    get_user_db_full,
    create_user_db,
    user_logout,
    get_location,
    add_location,
    post_user_new_password,
    post_update_new_role,
    del_user_db,
    get_user_patch,
    put_user_new_password_admin,
    add_admin_log
)
from hash.hash_pass import get_hashed_password, controle_hash_password, password_hash
from auth.roles import admin_require_roles, viewer_require_roles
from api.config.config import Config
from api.response.response import _RestApi

BASE_DIR = pathlib.Path(__file__).resolve().parents[2]
load_dotenv(BASE_DIR / '.env')

auth = APIRouter()

#EMAIL GONDERIMI DEMO
REGISTER_SWAGGER_DEMO = os.getenv("REGISTER_SWAGGER_DEMO") == "1"
REGISTRATION_CODE_TTL = 300
#EMAIL GONDERIMI DEMO

redis_client = redis.Redis.from_url(
    Config._REDIS_URL or "redis://localhost:6379/0",
    decode_responses=True,
)

MAX_ATTEMPTS = Config._MAX_ATTEMPTS
BLOCK_DURATION = Config._BLOCK_DURATION

logger = logging.getLogger(__name__)

def tr_title(metin: str) -> str:
    kelimeler = metin.strip().split()
    sonuc = []
    for kelime in kelimeler:
        ilk_harf = "İ" if kelime[0] == "i" else ("I" if kelime[0] == "ı" else kelime[0].upper())
        kalan = kelime[1:].replace("İ", "i").replace("I","ı").lower()
        sonuc.append(ilk_harf + kalan)

    return " ".join(sonuc)

class UpUser(BaseModel):
    username: Optional[str] = None
    full_name: Optional[str] = None
    email: Optional[str] = None
    disabled: Optional[bool] = None

class UpdateUserRole(BaseModel):
    email: str
    new_role: str

class DeleteUser(BaseModel):
    email: str
    username: str

class AdminResetPass(BaseModel):
    email: str | None = None
    new_password: str = Field(min_length=10, max_length=1024)
    new_password_2: str = Field(min_length=10, max_length=1024)

class ResetPass(AdminResetPass):
    past_password: str = Field(min_length=1, max_length=1024)

class RegistrationForm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    verification_code: str | None = Field(default=None, pattern=r"^[0-9]{6}$")
    username: str = Field(min_length=3, max_length=50, pattern=r"^[^\s]+$")
    full_name: str = Field(min_length=1, max_length=150, pattern=r"\S")
    email: str = Field(max_length=255, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    password: str = Field(min_length=10, max_length=1024)

    @field_validator("username", "full_name", "email", mode="before")
    @classmethod
    def trim_identity(cls, value):
        return value.strip() if isinstance(value, str) else value

class RegistrationCodeRequest(BaseModel):
    email: str = Field(max_length=255, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def registration_code_key(email: str) -> str:
    return f"registration:code:{email.strip().lower()}"

class SignUpForm(BaseModel):
    username: str
    full_name: str
    email: str
    il: str
    ilce: str
    password: str
    role: UserRole

    @field_validator("il", "ilce")
    @classmethod
    def bas_harf_buyult(cls, v:str) -> str:
        return tr_title(v)

class UpLocation(BaseModel):
    il: str
    ilce: str

    @field_validator("il", "ilce")
    @classmethod
    def bas_harf_buyult(cls, v: str) -> str:
        return tr_title(v)

@auth.post("/token")
async def login(
        request: Request,
        response: Response,
        form_data: Annotated[OAuth2PasswordRequestForm, Depends()],
        db: Annotated[Session, Depends(get_db)],

):
    client_ip = request.client.host
    redis_key = f"login_fail:{client_ip}:{form_data.username}"

    attempts = redis_client.get(redis_key)

    if attempts and int(attempts) >= MAX_ATTEMPTS:
        kalan_sure = redis_client.ttl(redis_key)
        logger.warning(f"Bloklu giriş denemesi: {form_data.username} ({client_ip}) - Kalan: {kalan_sure}sn")
        return JSONResponse(
            status_code=429,
            content={
                "error_description": f"Çok fazla hatalı giriş. {kalan_sure} saniye sonra tekrar deneyin."
            }
        )

    user_dict = get_user_db(db, form_data.username)

    if not user_dict:
        current_attemps = redis_client.incr(redis_key)
        if current_attemps == 1:
            redis_client.expire(redis_key, BLOCK_DURATION)

        return JSONResponse(
            status_code=401,
            content={"error_description": "Kullanıcı adı veya şifre hatalı!"}
        )

    if user_dict["role"] == None:
        raise AuthenticationError("Role belirtilmemiş yetkili ile iletişime geçiniz.")

    user = UserInDB(**user_dict)

    if user.disabled:
        return JSONResponse(
            status_code=401,
            content={
                "error_description": "Kullanıcı aktif değil.",
            },
        )

    if controle_hash_password(db, password=form_data.password, id=user.id) != True:
        current_attempts = redis_client.incr(redis_key)
        if current_attempts == 1:
            redis_client.expire(redis_key, BLOCK_DURATION)

        if current_attempts>=MAX_ATTEMPTS:
            logger.info(f"{current_attempts} kere hatalı giriş yapıldı, Kullanıcı bloklandı.")
            return JSONResponse(
                status_code=429,
                content={
                    "error_description": f"Bloklandınız. {BLOCK_DURATION // 60} dakika sonra tekrar deneyiniz."
                }
            )
        return JSONResponse(
            status_code=401,
            content={
                "error_description": "Kullanıcı adı veya şifre hatalı!"
            }
        )

    redis_client.delete(redis_key)

    refresh_token = auth_client._jwt_token(
        db,
        user_id=user_dict["id"],
        role=user_dict["role"],
        token_type="refresh"
    )
    access_token = auth_client._jwt_token(
        db,
        user_id=user_dict["id"],
        role=user_dict["role"],
        token_type="access",
        sid = refresh_token["payload"]["jti"]
    )


    return {
        "access_token": access_token["token"],
        "token_type": "bearer",
        "refresh_token": refresh_token["token"]
    }

def pass_controle_admin(new_password: str, new_password_2: str):
    if new_password != new_password_2:
        raise UnprocessableEntityError("Yeni parolalar eşleşmiyor.")

    if not any(char in string.punctuation for char in new_password):
        raise UnprocessableEntityError("Yeni parola en az bir özel karakter içermelidir.")

def pass_controle(new_password: str, new_password_2: str, past_password: str):
    pass_controle_admin(new_password, new_password_2)

    if new_password == past_password:
        raise UnprocessableEntityError("Mevcut parolanızdan farklı bir parola girin.")


@auth.post('/reset/password/{id}')
def resetPasswordAdmin(
        id: int,
        raw: AdminResetPass,
        user: Annotated[User, Depends(get_current_active_user)],
        db: Session = Depends(get_db),
        admin: User = Depends(admin_require_roles()),
):
    pass_controle_admin(raw.new_password, raw.new_password_2)

    if controle_hash_password(db=db, password=raw.new_password, id=id):
        raise UnprocessableEntityError("Eski parola ile aynı parola girdiniz.")

    put_pass = put_user_new_password_admin(db, id, raw.email, get_hashed_password(raw.new_password))
    try:
        if put_pass:
            username = get_user_by_email(db, raw.email)
            add_admin_log(
                db=db,
                actor_user_id=admin.id,
                target_user_id=id,
                action="password_reset",
                details=f"{admin.username} admin kullanıcısı {username["username"]} kullanıcının şifresini yeniledi."
            )
            db.commit()

            return _RestApi.ok(data=raw.email, message="Şifre değiştirildi")
    except Exception:
        db.rollback()
        raise

    raise ForbiddenError("Hata ile karşılaşıldı. Email veya id bilgisini yanlış girmiş olabilirsiniz.")



@auth.post('/reset/password')
def resetPassword(
        raw: ResetPass,
        user: Annotated[User, Depends(get_current_active_user)],
        db: Session = Depends(get_db),
):
    if raw.email is not None and raw.email != user.email:
        raise ForbiddenError("Yalnızca kendi parolanızı değiştirebilirsiniz.")

    pass_controle(raw.new_password, raw.new_password_2, raw.past_password)

    account = get_user_db(db, user.username)
    old_hash = account["hashed_password"] if account and account["id"] == user.id else None
    if not old_hash or not password_hash.verify(raw.past_password, old_hash):
        raise ForbiddenError("Mevcut parolanızı kontrol edin.")

    if not post_user_new_password(db, user.id, old_hash, get_hashed_password(raw.new_password)):
        raise HTTPException(409, "Hesap değişti. Yeniden giriş yapıp tekrar deneyin.")

    return {"success": True, "message": "Parola değiştirildi. Yeniden giriş yapın."}

@auth.post('/update/role')
def updateRole(
        raw: UpdateUserRole,
        user: Annotated[User, Depends(get_current_active_user)],
        db: Session = Depends(get_db),
        admin: User = Depends(admin_require_roles()),
):
    existing_user = get_user_by_email(db, raw.email)

    if not existing_user:
        raise ForbiddenError("mail'i kontrol ediniz.")

    if raw.new_role == existing_user["role"]:
        raise ForbiddenError(f"Kullanıcı zaten {existing_user['role']} rolünde. farklı bir rol gir.")

    new_role = post_update_new_role(db, raw.new_role, existing_user["email"], existing_user["username"])

    if not new_role:
        raise HTTPException(
            status_code=409,
            detail="Yeni rolü db'ye yazarken bir hata oluştu."
        )
    try:
        add_admin_log(
            db=db,
            actor_user_id=admin.id,
            target_user_id=existing_user.id,
            action="role_changed",
            details=f"{admin.username} admin kullanıcısı {existing_user.username} adlı kullanıcının rolünü {raw.new_role} ile değiştirdi."
        )
        db.commit()

    except Exception:
        db.rollback()
        raise

    return {
        "success": True,
        "new_role": raw.new_role,
        "message": f"{existing_user["username"]} kullanıcısının rolü {raw.new_role} ile değiştirildi."
    }

@auth.patch('/update/user')
@auth.patch('/update/user/{target_user_id}')
def patch_user(
    raw: UpUser,
    user: Annotated[User, Depends(get_current_active_user)],
    db: Session = Depends(get_db),
    target_user_id: Optional[int] = None,
):
    effective_target_id = target_user_id if target_user_id is not None else user.id

    warnings = []

    disabled = raw.disabled

    if user.role != "admin":
        if target_user_id is not None:
            raise ForbiddenError("Başka bir hesabı yalnızca yönetici güncelleyebilir.")

        if disabled is not None:
            if all(value is None for value in (raw.username, raw.full_name, raw.email)):
                raise ForbiddenError("Hesap durumunu yalnızca yönetici değiştirebilir.")

            disabled = None
            warnings.append({
                "field": "disabled",
                "code": "ADMIN_REQUIRED",
                "message": "Hesap durumu değiştirilmedi. Bu işlem için yönetici yetkisi gerekiyor.",
            })

    try:
        user_up = get_user_patch(
            db,
            id=effective_target_id,
            username=raw.username,
            full_name=raw.full_name,
            email=raw.email,
            disabled=disabled
        )

        if user_up is None:
            raise ForbiddenError("Kullanıcı bilgileri güncellenemedi.")

        if user.role == "admin" and target_user_id is not None:
            add_admin_log(
                db=db,
                actor_user_id=user.id,
                target_user_id=effective_target_id,
                action="user_information_update",
                details=f"{user_up['full_name']} kullanıcısının bilgileri güncellendi.",
                commit=False,
            )

        db.commit()

    except IntegrityError as exc:
        db.rollback()
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)

        if constraint == "users_username_key":
            raise ForbiddenError("Bu kullanıcı adı zaten kullanılıyor.") from exc

        if constraint == "users_email_key":
            raise ForbiddenError("Bu e-posta adresi zaten kullanılıyor.") from exc

        raise

    except Exception:
        db.rollback()
        raise

    return {
        "success": True,
        "data": user_up,
        "warnings": warnings
    }

@auth.post('/refresh-access-token')
async def refresh_access_token(
    refresh_token: Annotated[
        str | None,
        Depends(refresh_token_scheme)
    ],
    db: Session = Depends(get_db)
):
    if not refresh_token:
        raise AuthenticationError("Refresh token bulunamadı")

    payload = auth_client._decode_refresh_token(refresh_token)

    try:
        user_id = int(payload["sub"])
    except (ValueError, TypeError, KeyError):
        raise AuthenticationError("Geçersiz kullanıcı.")

    user = get_user_db_full(db, user_id)

    if not user:
        raise AuthenticationError("Kullanıcı adı veya şifre hatalı! Yönetici ile iletişime geçiniz.")

    if user["disabled"]:
        raise AuthenticationError("Kullanıcı aktif değil. Yönetici ile iletişime geçiniz.")

    db_jti = str(user["refresh_jti"]).strip() if user.get("refresh_jti") else ""
    payload_jti = str(payload.get("jti", "")).strip()

    if db_jti != payload_jti:
        raise AuthenticationError("Geçersiz veya süresi dolmuş refresh token.")

    access_token = auth_client._jwt_token(
        db,
        user_id=user["id"],
        role=user["role"],
        token_type="access",
        sid=payload_jti
    )

    return {
        "username": user["username"],
        "access_token": access_token["token"],
        "token_type": "bearer"
    }

@auth.post('/register/code')
def issue_registration_code(
    raw: RegistrationCodeRequest,
    request: Request,
    response: Response,
):
    if (
        not REGISTER_SWAGGER_DEMO
        or request.client is None
        or request.client.host not in {"127.0.0.1", "::1"}
    ):
        raise HTTPException(status_code=404, detail="işlem bulunamadı")

    code = f"{secrets.randbelow(1_000_000):06d}"

    try:
        saved = redis_client.set(
            registration_code_key(raw.email),
            code,
            ex=REGISTRATION_CODE_TTL,
            nx=True,
        )
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Onay kodu oluşturulamadı.") from exc

    if not saved:
        raise HTTPException(
            status_code=429,
            detail="Bu adres için geçerli bir kod var. Süresinin dolmasını bekleyin.",
        )

    response.headers["Cache-Control"] = "no-store"
    return {"code": code, "expires_in": REGISTRATION_CODE_TTL}

@auth.post('/register', status_code=201)
def register(
        raw: RegistrationForm,
        request: Request,
        db: Session = Depends(get_db)
):
    ip = request.client.host if request.client else "unknown"
    key = f"registration:{ip}"
    try:
        with redis_client.pipeline() as pipeline:
            attempts, _ = pipeline.incr(key).expire(key, 3600, nx=True).execute()
    except redis.RedisError as exc:
        raise HTTPException(503, "Kayıt geçici olarak kullanılamıyor. Daha sonra tekrar deneyin.") from exc

    if attempts > 10:
        raise HTTPException(429, "Çok fazla kayıt denemesi. Daha sonra tekrar deneyin.")
    if not any(char in string.punctuation for char in raw.password):
        raise HTTPException(422, "Parola en az bir özel karakter içermelidir.")

    if REGISTER_SWAGGER_DEMO:
        if raw.verification_code is None:
            raise HTTPException(status_code=422, detail="E-posta onay kodu gerekli.")

        key = registration_code_key(raw.email)

        try:
            with redis_client.pipeline(transaction=True) as pipeline:
                expected_code, _ = pipeline.get(key).delete(key).execute()
        except redis.RedisError as exc:
            raise HTTPException(status_code=503, detail="Onay kodu doğrulanamadı.") from exc

        if expected_code is None or not secrets.compare_digest(
            expected_code, raw.verification_code
        ):
            raise HTTPException(status_code=422, detail="Kod hatalı veya süresi dolmuş.")

    try:
        create_user_db(
            db=db,
            username=raw.username,
            full_name=raw.full_name,
            email=raw.email.lower(),
            hashed_password=get_hashed_password(raw.password),
            role="viewer",
            location_id=None,
        )
    except IntegrityError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) != "23505":
            raise
        raise HTTPException(409, "Bu kullanıcı adı veya e-posta zaten kullanılıyor.") from exc

    return {"message": "Hesabınız oluşturuldu. Giriş yapabilirsiniz."}


@auth.post('/sign', status_code=201)
def sign_up(
        raw: SignUpForm,
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
        active_user: User = Depends(get_current_active_user),
        admin: User = Depends(admin_require_roles()),
):
    existing_user = get_user_db(db, raw.username)
    if existing_user:
        raise HTTPException(status_code=400, detail="Bu kullanıcı adı zaten alınmış.")

    existing_email = get_user_by_email(db, raw.email)

    if existing_email:
        raise HTTPException(
            status_code=409,
            detail="Bu e-posta adresi zaten kayıtlı."
        )

    if len(raw.password) <= 15 :
        raise HTTPException(
            status_code=400,
            detail="En az 10 karakterlik bir parola girin."
        )
    if not any(char in string.punctuation for char in raw.password):
        raise HTTPException(
            status_code=400,
            detail="Şifre en az bir özel karakter içermelidir."
        )

    hashed_pass = get_hashed_password(raw.password)
    try:
        locationId = get_location(db=db, county=raw.il, district=raw.ilce)
        if locationId is None:
            geo = konum_adayları_getir(raw.il, raw.ilce)

            if not geo:
                raise HTTPException(
                    status_code=400,
                    detail=f"Konum bulunamadı: {raw.il} / {raw.ilce}"
                )

            secilen_konum = next(
                (item for item in geo if item.get("addresstype") in ("town", "district", "city")),
                None
            ) or geo[0]

            address = secilen_konum.get("address", {})

            lat = float(secilen_konum["lat"])
            lon = float(secilen_konum["lon"])

            locationId = add_location(db=db, enlem=lat, boylam=lon, il=raw.il, ilce=raw.ilce)

        result = create_user_db(
            db=db,
            username=raw.username,
            full_name=raw.full_name,
            email=raw.email,
            hashed_password=hashed_pass,
            role=raw.role,
            location_id= locationId,
        )

        add_admin_log(
            db=db,
            actor_user_id=admin.id,
            target_user_id= result["id"],
            action="new_user",
            details=f"{admin.username} admin kullanıcısı, {result["username"]} adlı kullanıcıyı oluşturdu."
        )
        db.commit()

    except IntegrityError:
        db.rollback()

        logger.warning(
            "Kullanıcı oluşturulurken benzersiz alan çakışması oluştu."
        )

        raise HTTPException(
            status_code=409,
            detail="Kullanıcı adı veya e-posta adresi zaten kayıtlı."
        )

    logger.info(
        f"{raw.username} adında yeni kullanıcı oluşturuldu."
    )

    return {
        "message": "Kullanıcı başarıyla oluşturuldu.",
        "username": raw.username,
        "email": raw.email
    }

@auth.get('/admin/audit-logs')
def auditLogsAdmin(
        admin: User = Depends(admin_require_roles()),
        db: Session = Depends(get_db),
        limit: int = Query(default=50, ge=1, le=100)
):
    result = db.execute(
        text("""SELECT * FROM public.admin_audit_log ORDER BY id DESC LIMIT :limit"""),{"limit":limit}
    ).mappings().all()

    return _RestApi.ok(data=[dict(row) for row in result], message="Başarılı")

@auth.get('/admin/users')
def list_admin_users(
    admin: Annotated[User, Depends(admin_require_roles())],
    db: Session = Depends(get_db),
):
    rows = db.execute(
        text("""
            SELECT id, username, full_name, email, role, disabled
            FROM users
            ORDER BY email
        """)
    ).mappings().all()

    return {"users": [dict(row) for row in rows]}

@auth.delete('/user/delete')
def delUser(
        raw: DeleteUser,
        admin: Annotated[User, Depends(admin_require_roles())],
        current_user: Annotated[User, Depends(get_current_user)],
        active_user: User = Depends(get_current_active_user),
        db: Session = Depends(get_db),
):
    user = get_user_db(db, raw.username)

    if not user:
        raise ForbiddenError("Kullanıcı bulunamadı. Kullanıcı adını kontrol et.")

    kullanici_sil = del_user_db(db, user["id"])

    if kullanici_sil == False:
        raise HTTPException(
            status_code=403,
            detail="Kullanıcı silinirken bir hata oluştu."
        )
    try:
        add_admin_log(
            db=db,
            actor_user_id=admin.id,
            target_user_id= user["id"],
            action="user_deleted",
            details=f"{admin.username} adlı admin kullanıcısı, {user["username"]} adlı kullanıcıyı sildi."
        )
        db.commit()
    except Exception:
        db.rollback()
        raise

    return _RestApi.ok(data=True, message="Kullanıcı başarıyla silindi")

@auth.post("/update/location")
def update_my_location(
    raw: UpLocation,
    active_user: Annotated[User, Depends(get_current_active_user)],
    db: Session = Depends(get_db),
):
    try:
        location_id = get_location(db, county=raw.il, district=raw.ilce)

        if location_id is None:
            candidates = konum_adayları_getir(raw.il, raw.ilce)
            if not candidates:
                raise HTTPException(400, f"Konum bulunamadı: {raw.il}/{raw.ilce}")

            selected = next(
                (
                    item for item in candidates
                    if item.get("addresstype") in ("town", "district", "city")
                ),
                candidates[0],
            )

            location_id = add_location(
                db=db,
                enlem=float(selected["lat"]),
                boylam=float(selected["lon"]),
                il=raw.il,
                ilce=raw.ilce,
            )

        db.execute(
            text("""
                UPDATE users
                SET location_id = :location_id
                WHERE id = :user_id
            """),
            {"location_id": location_id, "user_id": active_user.id},
        )
        db.commit()

    except Exception:
        db.rollback()
        raise

    return {
        "success": True,
        "new_location": raw.il,
        "new_location_id": location_id,
    }



@auth.post('/update/location/{id}')
def updateLocationAdmin(
        raw: UpLocation,
        id: int,
        current_user: Annotated[User, Depends(get_current_user)],
        active_user: User = Depends(get_current_active_user),
        db: Session = Depends(get_db),
        admin: User = Depends(admin_require_roles()),
):

    target_user = get_user_db_full(db, id)
    if target_user is None:
        raise HTTPException(
            status_code=404,
            detail="Kullanıcı bulunamadı."
        )

    locationId = get_location(db=db, county=raw.il, district=raw.ilce)

    if locationId is None:
        geo = konum_adayları_getir(raw.il, raw.ilce)

        if not geo:
            raise HTTPException(
                status_code=400,
                detail=f"Konum bulunamadı: {raw.il} / {raw.ilce}"
            )

        secilen_konum = next(
            (item for item in geo if item.get("addresstype") in ("town", "district", "city")),
            None
        ) or geo[0]

        secilen_konum.get("address", {})

        lat = float(secilen_konum["lat"])
        lon = float(secilen_konum["lon"])

        locationId = add_location(db=db, enlem=lat, boylam=lon, il=raw.il, ilce=raw.ilce)

    db.execute(
        text(
            """
                UPDATE users
                SET location_id = :location_id
                WHERE id = :id
            """
        ), {"location_id": locationId, "id": id}
    )
    db.commit()
    try:
        add_admin_log(
            db=db,
            actor_user_id=admin.id,
            target_user_id= target_user.id,
            action="update_location",
            details=f"{admin.username} admin kullanıcısı, {target_user["full_name"]} isimli kullanıcın lokasyonunu {raw.ilce}/{raw.il} olarak güncelledi."
        )
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "success": True,
        "new_location": raw.il,
        "new_location_id": locationId
    }

@auth.get('/users/me')
async def read_users_me(
        current_user: Annotated[User, Depends(get_current_user)],
        active_user: User = Depends(get_current_active_user),
        user: dict = Depends(viewer_require_roles())
):
    return current_user

@auth.post('/logout')
async def logout(
        refresh_token: Annotated[str | None, Depends(refresh_token_scheme)],
        db: Session = Depends(get_db),
):
    if not refresh_token:
        raise AuthenticationError("Refresh token bulunamadı.")

    payload = auth_client._decode_refresh_token(refresh_token)

    try:
        user_id = int(payload["sub"])
        refresh_jti = UUID(payload["jti"])
    except (ValueError, TypeError, KeyError):
        raise AuthenticationError("Geçersiz kullanıcı.")

    user_logout(db, user_id, refresh_jti)

    return _RestApi.logout(code=200, message="Başarıyla çıkış yapıldı.")

