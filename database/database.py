import os

from uuid import UUID
from dotenv import load_dotenv
from sqlalchemy import text, create_engine, true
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
                SELECT id, username, email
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
        """
    )

    db.execute(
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

    db.commit()

    return {"username": username, "email": email, "location_id": location_id , "status": "Kullanıcı başarıyla oluşturuldu"}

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
            SELECT id, username, role, disabled, refresh_jti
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