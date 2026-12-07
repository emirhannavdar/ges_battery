import os
import json
from datetime import date, timedelta, datetime, time
from typing import Optional
from unittest import result

from uuid import UUID
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from sqlalchemy import text, create_engine
from sqlalchemy.orm import sessionmaker, Session

load_dotenv()

DATABASE_URL = os.environ["_DATABASE_URL"]

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_recycle=7200, # 2 saatte bir yenilenir bağlantı
    pool_size=2,       #maks açık kalcak bağlantı
    max_overflow=20     # havuzun dışına çıkılabilir
)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False
)

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

def get_user_db(db, username: str):
    result = db.execute(
        text("""
            SELECT id, username, full_name, email, hashed_password, disabled, role
            FROM users
            WHERE username = :username
        """),{"username": username}
    )

    return result.mappings().first()

def get_user_patch(
        db,
        id,
        username: str | None = None,
        full_name: str | None = None,
        email: str | None = None,
        disabled: bool | None = None,
):
    updates = []
    params = {"id": id}

    if username is not None:
        updates.append("username = :username")
        params["username"] = username

    if full_name is not None:
        updates.append("full_name = :full_name")
        params["full_name"] = full_name

    if email is not None:
        updates.append("email = :email")
        params["email"] = email

    if disabled is not None:
        updates.append("disabled = :disabled")
        params["disabled"] = disabled
        if disabled:
            updates.append("refresh_jti = NULL")

    if not updates:
        return None

    sql = f"""
        UPDATE users
        SET {', '.join(updates)}
        WHERE id = :id
        RETURNING id, username, full_name, email, disabled
    """

    row = db.execute(text(sql), params).mappings().one_or_none()

    return dict(row) if row is not None else None


def del_user_db(db, user_id: int):
    result = db.execute(text("""
        DELETE FROM users
        WHERE id = :user_id    
    """), {"user_id": user_id}
    )
    db.commit()

    return result.rowcount == 1

def post_user_new_password(db: Session, user_id: int, old_hash: str, new_hash: str) -> bool:
    result = db.execute(
        text("""
            UPDATE users
            SET hashed_password = :new_hash, refresh_jti = NULL
            WHERE id = :user_id AND hashed_password = :old_hash AND disabled IS NOT TRUE
        """),
        {"user_id": user_id, "old_hash": old_hash, "new_hash": new_hash},
    )
    db.commit()
    return result.rowcount == 1

def put_user_new_password_admin(db: Session, user_id: int, email: str, new_hash: str) -> bool:
    result = db.execute(
        text("""
            UPDATE users
            SET hashed_password = :new_hash, refresh_jti = NULL
            WHERE id = :user_id AND email = :email
        """), {"user_id": user_id, "email": email, "new_hash": new_hash}
    )

    db.commit()
    return result.rowcount == 1

def post_update_new_role(db: Session, new_role: str, email: str, username: str):
    result = db.execute(text("""
        UPDATE users
        SET role = :new_role
        WHERE email = :email AND username = :username    
    """),{"new_role": new_role, "email": email, "username": username}
    )
    db.commit()
    return result.rowcount == 1

def get_location(db, county: str, district: str):
    result = db.execute(
        text("""
            SELECT id FROM location
            WHERE il = :county AND ilce = :district
        """), {"county": county, "district": district}
    ).fetchone()

    if not result:
        return None
    return result[0]

def get_lat_and_long(db, location_id: int):
    result = db.execute(
        text(
            """
                SELECT enlem, boylam
                FROM location
                WHERE id = :location_id
            """
        ), {"location_id": location_id}
    )

    return result.mappings().first()

def add_admin_log(
        db,
        actor_user_id: int,
        target_user_id: int,
        action: str,
        details: str,
        *,
        commit: bool = True
):
    query = text("""
        INSERT INTO public.admin_audit_log 
            (actor_user_id, target_user_id, action, created_at, details)
        VALUES 
            (:actor_user_id, :target_user_id, :action, NOW(), :details)
        RETURNING id
    """)

    result = db.execute(
        query,
        {
            "actor_user_id": actor_user_id,
            "target_user_id": target_user_id,
            "action": action,
            "details": json.dumps({"message": details}, ensure_ascii=False)
        }
    )

    log_id = result.scalar_one()

    if commit:
        db.commit()

    return log_id

def add_location(db, enlem: float, boylam: float, il: str, ilce: str):
    query = text(
        """
            INSERT INTO location (il, ilce, enlem, boylam)
            VALUES (:il, :ilce, :enlem, :boylam)
            RETURNING id
        """
    )

    result = db.execute(
        query,
        {
            "il": il,
            "ilce": ilce,
            "enlem": enlem,
            "boylam": boylam,
        }
    )

    new_id = result.scalar()
    db.commit()
    return new_id

def get_user_by_email(db: Session, email: str):
    result = db.execute(
        text("""
                SELECT id, username, email, role
                FROM users
                WHERE email = :email
            """),
        {"email": email}
    )

    return result.mappings().first()

def create_user_db(
        db,
        username: str,
        full_name: str,
        email: str,
        hashed_password: str,
        role: str,
        location_id: int,
):
    query = text(
        """
            INSERT INTO users (username, full_name, email, hashed_password, disabled, role, location_id)
            VALUES (:username, :full_name, :email, :hashed_password, :disabled, :role, :location_id)
            RETURNING id
        """
    )

    result = db.execute(
        query,
        {
            "username": username,
            "full_name": full_name,
            "email": email,
            "hashed_password": hashed_password,
            "disabled": False,
            "role": role,
            "location_id": location_id
        }
    )
    user_id = result.scalar_one()
    db.commit()

    return {
        "id": user_id,
        "username": username,
        "email": email,
        "location_id": location_id,
        "status": "Kullanıcı başarıyla oluşturuldu",
    }

def get_user_role(db, username:str, email: str):
    result = db.execute(
        text(
            """
                SELECT role FROM users
                WHERE username = :username AND email = :email
            """
        ), {"username": username, "email": email}
    )

    return result.mappings().first()

def get_user_db_full(db, user_id: int):
    result = db.execute(
        text("""
            SELECT id, username, role, disabled, refresh_jti, hashed_password, full_name, email
            FROM users
            WHERE id = :user_id
        """),{"user_id": user_id}
    )

    return result.mappings().first()

def user_logout(db, user_id: int, refresh_jti: UUID) -> None:
    db.execute(
        text("""
            UPDATE users
            SET refresh_jti = NULL
            WHERE id = :user_id AND refresh_jti = :refresh_jti
        """), {"user_id": user_id, "refresh_jti": refresh_jti}
    )
    db.commit()

ISTANBUL = ZoneInfo("Europe/Istanbul")

def past_location(db, location_id: int, baslangic_tarihi: date, bitis_tarihi: date):
    result = db.execute(
        text("""    
            SELECT measurement_time FROM weather_data
            WHERE location_id = :location_id
                AND temperature IS NOT NULL
                AND solar_radiation IS NOT NULL
                AND measurement_time >= :baslangic_tarihi 
                AND measurement_time < :bitis_tarihi
        """), {
            "location_id": location_id,
            "baslangic_tarihi": datetime.combine(
                baslangic_tarihi, time.min, tzinfo=ISTANBUL
            ),
            "bitis_tarihi": datetime.combine(
                bitis_tarihi + timedelta(days=1), time.min, tzinfo=ISTANBUL
            )
        }
    )
    rows = result.mappings().all()

    mevcut_saatler = set()
    for row in rows:
        yerel_zaman = row["measurement_time"].astimezone(ISTANBUL)
        mevcut_saatler.add((yerel_zaman.date(), yerel_zaman.hour))

    eksik_tarihler = []
    eksik_saatler = []

    gun = baslangic_tarihi

    while gun <= bitis_tarihi:
        gunun_eksik_saatleri = [
            f"{saat:02d}:00"
            for saat in range(24)
            if (gun, saat) not in mevcut_saatler
        ]

        if len(gunun_eksik_saatleri) == 24:
            eksik_tarihler.append(gun.isoformat())

        if gunun_eksik_saatleri:
            eksik_saatler.append({
                "tarih": gun.isoformat(),
                "saatler": gunun_eksik_saatleri,
            })

        gun += timedelta(days=1)

    return {
        "veri_sayisi": len(rows),
        "eksik_tarih_sayisi": len(eksik_tarihler),
        "eksik_tarihler": eksik_tarihler,
        "eksik_saat_sayisi": sum(len(item["saatler"]) for item in eksik_saatler),
        "eksik_saatler": eksik_saatler,
    }
