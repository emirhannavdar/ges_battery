from sqlalchemy import text as sql_text
from fastapi import FastAPI, requests
from fastapi.middleware.cors import CORSMiddleware
from redis import RedisError
from sqlalchemy.exc import SQLAlchemyError
from starlette.responses import JSONResponse
from api.endpoints.epias_request import epias
from api.endpoints.visual_crossing_request import visual_crossing
from auth.auth_request import auth
from api.errors.exceptions import AppError
from api.errors.handlers import app_error_handler
from api.config.logging_config import setup_logging
from api.errors.request_errors import handle_request_error
from api.endpoints.simulation_request import inverter_router
from database.database import engine
from redis import Redis
from redis.backoff import NoBackoff
from redis.retry import Retry
from api.config.config import Config
from api.endpoints.live_simulation_request import live_router

setup_logging()         # logları uygulama çalışınca bir kez sertup eder. 1 kere çalıştırmam yeterli

app = FastAPI(
    title="Epias",
    description="Epias API",
    version="0.1.3",
    swagger_ui_parameters={"defaultModelsExpandDepth": -1},


    # swagger safasını erişime kapatır

    # docs_url=None,
    # redoc_url=None,
    # openapi_url=None,
)

healt_redis = Redis.from_url(
    Config._REDIS_URL or "redis://localhost:6379/0",
    socket_connect_timeout=2,
    socket_timeout=2,
    retry=Retry(NoBackoff(), 0),
)

@app.get('/health/ready', tags=["Health"])
def health_ready():
    checks = {
        "postgres": "unavailable",
        "redis": "unavailable"
    }

    try:
        with engine.connect() as conn:
            conn.execute(sql_text("SELECT 1"))
        checks["postgres"] = "ok"
    except SQLAlchemyError:
        pass

    try:
        if healt_redis.ping():
            checks["redis"] = "ok"
    except RedisError:
        pass

    ready = all(status == "ok" for status in checks.values())

    return JSONResponse(
        status_code=200 if ready else 503,
        content={
            "status": "ready" if ready else "degraded",
            "checks": checks
        }
    )

app.add_exception_handler(AppError, app_error_handler)      # hataları global yakalar api de serverda kalmaz

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
try:
    app.include_router(
        auth,
        prefix="/auth",
        tags=["auth"],
        include_in_schema=True
    )

    app.include_router(
        epias,
        prefix="/epias",
        tags=["epias"],
        include_in_schema=True
    )

    app.include_router(
        visual_crossing,
        prefix="/visual_crossing",
        tags=["visual_crossing"],
        include_in_schema=True
    )

    app.include_router(
        inverter_router,
        include_in_schema=True
    )

    app.include_router(
        live_router
    )

except requests.exceptions.RequestException as e:
    handle_request_error(
        e,
        service_name="visual_crossing"
    )