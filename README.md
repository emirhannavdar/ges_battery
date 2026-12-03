# GES Battery

GES Battery combines photovoltaic plant simulation, weather data, and electricity market prices. A FastAPI backend and a Next.js dashboard let operators run daily scenarios, review hourly results, and compare grid energy across saved runs.

The application models PV production, inverter control, transformer losses, and curtailment. Simulation results are calculated from configuration and weather records. Battery dispatch and estimated sales revenue are planned.

## Upgrading to v2.0.0

Replace `/api/v1/epias` with `/epias` and `/api/v1/visual_crossing` with `/visual_crossing`. Sign in again to obtain an access token with the required session identifier (`sid`).

## Features

- **PV simulation:** Calculate inverter output, temperature effects, active and reactive power limits, transformer losses, and curtailment.
- **Stateful sessions:** Start, step, and reset user-owned simulation sessions. Inject and clear inverter faults. Session state is stored in PostgreSQL.
- **Daily scenarios:** Run a 24-hour simulation, save hourly results, and compare scenarios in the dashboard.
- **Location-based weather:** Resolve a user's province and district to coordinates. Store and retrieve hourly weather by location.
- **Electricity market data:** Retrieve EPİAŞ PTF and KPTF data. Store PTF records and query price history or daily summaries.
- **Authentication:** JWT access and refresh tokens, Argon2 password hashing, Redis-backed login rate limiting, and role-based authorization.
- **Readiness probe:** Check PostgreSQL and Redis through `GET /health/ready`.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Backend | Python 3.12+, FastAPI, Pydantic |
| Database | PostgreSQL, SQLAlchemy, Psycopg 3, Alembic |
| Jobs and caching | Redis, Celery, Celery Beat |
| Frontend | Next.js, React, TypeScript, ECharts, Zod |
| Tooling | uv, pytest, GitHub Actions, npm |

The Next.js server forwards dashboard requests to FastAPI. FastAPI reads and writes PostgreSQL data and runs the simulation. Redis supports login rate limiting, EPİAŞ token caching, and the Celery broker.

## Local development

### 1. Install dependencies

Install Python 3.12+, [uv](https://docs.astral.sh/uv/), PostgreSQL, Redis, and a Node.js version supported by the frontend.

```powershell
git clone https://github.com/emirhannavdar/ges_battery.git
cd ges_battery
uv sync --frozen
```

### 2. Configure the backend

Create a PostgreSQL database and add a `.env` file at the repository root. Replace the placeholders with your own settings. If PostgreSQL listens on `5433`, use that port in `_DATABASE_URL`.

```dotenv
_DATABASE_URL=postgresql+psycopg://USER:PASSWORD@127.0.0.1:5432/DATABASE
_REDIS_URL=redis://localhost:6379/0
_MAX_ATTEMPTS=5
_BLOCK_DURATION=300

_VISUAL_CROSSING_API_KEY=YOUR_KEY
_VISUAL_CROSSING_BASE_URI=YOUR_VISUAL_CROSSING_BASE_URL

_EPIAS_BASE_URI=YOUR_EPIAS_BASE_URL
_TGT_URL=YOUR_EPIAS_TGT_URL
_PTF_ENDPOINT=YOUR_PTF_ENDPOINT_PATH
_KPTF_ENDPOINT=YOUR_KPTF_ENDPOINT_PATH
_EPIAS_USERNAME=YOUR_EPIAS_USERNAME
_EPIAS_PASSWORD=YOUR_EPIAS_PASSWORD

_HASH_PASSWORD=YOUR_PASSWORD_HASH_CONFIGURATION
_XSECRET_KEY_1=YOUR_PREVIOUS_JWT_SIGNING_SECRET
_XSECRET_KEY_2=YOUR_ACTIVE_JWT_SIGNING_SECRET
```

Start Redis before using the login endpoint. The login rate limiter, readiness probe, EPİAŞ token cache, and Celery use `_REDIS_URL`. `_MAX_ATTEMPTS` sets the login failure threshold. `_BLOCK_DURATION` is measured in seconds. Keep `.env`, credentials, and signing keys out of Git.

### 3. Apply database migrations

For a newly created, empty database, run this from the repository root:

```powershell
uv run alembic upgrade head
```

If the database was created manually before Alembic was introduced, back it up and compare its schema with the initial migration before recording an Alembic baseline.

#### Set up user locations

The current Alembic migrations do not create the location schema. On a new database, run the following SQL after `alembic upgrade head`. Run it only if `public.location` and `users.location_id` have not already been created.

```sql
CREATE TABLE public.location (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    il VARCHAR(81) NOT NULL,
    ilce VARCHAR(100) NOT NULL,
    enlem DOUBLE PRECISION NOT NULL,
    boylam DOUBLE PRECISION NOT NULL,
    CONSTRAINT location_il_ilce_unique UNIQUE (il, ilce),
    CONSTRAINT location_enlem_check CHECK (enlem BETWEEN -90 AND 90),
    CONSTRAINT location_boylam_check CHECK (boylam BETWEEN -180 AND 180)
);

ALTER TABLE public.users
ADD COLUMN location_id INTEGER,
ADD CONSTRAINT users_location_id_fkey
    FOREIGN KEY (location_id) REFERENCES public.location(id);
```

The initial database schema already has `weather_data.location_id`. Verify the source coordinates of legacy weather records before linking them to a row in `public.location`.

#### Create the first administrator

Run this command in a trusted local PowerShell terminal. It prompts for the password without echoing it and uses the application's password hashing function.

```powershell
uv run python -c "from getpass import getpass; from database.database import SessionLocal, create_user_db; from hash.hash_pass import get_hashed_password; username=input('Username: '); full_name=input('Full name: '); email=input('Email: '); password=getpass('Password: '); assert password, 'Password is required'; db=SessionLocal(); create_user_db(db, username=username, full_name=full_name, email=email, hashed_password=get_hashed_password(password), role='admin', location_id=None); db.close()"
```

The first administrator can sign in with `location_id=None`. Assign a valid location before using weather endpoints or running simulations with that account.

After signing in as an administrator, use `POST /auth/sign` to create additional accounts. Include the province as `il` and the district as `ilce`. The endpoint reuses a matching location when one exists. Otherwise, it queries Nominatim for coordinates and saves a new location.

### 4. Start FastAPI

```powershell
uv run uvicorn api.api:app --reload --host 127.0.0.1 --port 8071
```

Open [Swagger UI](http://127.0.0.1:8071/docs).

### 5. Start the dashboard

In a second terminal:

```powershell
cd frontend
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Open [the dashboard](http://localhost:3000). The example `BACKEND_URL` points to `http://127.0.0.1:8071`. If you use a different port, update `frontend/.env.local` to match.

## Run the published backend image

GitHub Actions builds the FastAPI image when a GitHub Release is published and pushes it to GitHub Container Registry using the release tag. The image runs the API on container port `8071`. Run PostgreSQL, Redis, the Next.js dashboard, and any Celery processes separately.

1. Create a `.env.docker` file using the [backend configuration above](#2-configure-the-backend). Use `KEY=value` syntax and keep this file on the deployment machine.
2. Set `_DATABASE_URL` and `_REDIS_URL` to addresses reachable from the API container. On Docker Desktop, use `host.docker.internal` for services running on the host and keep their actual ports. On a shared Docker network, use the PostgreSQL and Redis service names. Apply the database migrations before starting the API.
3. Pull and start the published image. Use an existing release tag for the version you want to run. If the package is private, sign in to `ghcr.io` with credentials that have package read access before pulling.

   ```sh
   docker pull ghcr.io/emirhannavdar/ges-battery-api:v2.0.1
   docker run --rm --name ges-battery-api --env-file .env.docker -p 127.0.0.1:8072:8071 ghcr.io/emirhannavdar/ges-battery-api:v2.0.1
   ```

4. Open [the readiness endpoint](http://127.0.0.1:8072/health/ready). Expect HTTP `200`, `status: ready`, and `ok` for both PostgreSQL and Redis. If the dashboard runs directly on the same machine, set its `BACKEND_URL` to `http://127.0.0.1:8072`.

The example binds the API to the Docker host's loopback interface. For a SCADA deployment, use connection settings for that device and check that its CPU architecture matches the published image. The current release workflow builds for Linux AMD64.

## API overview

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health/ready` | Check PostgreSQL and Redis readiness |
| `POST` | `/auth/token` | Sign in and receive access and refresh tokens |
| `POST` | `/auth/refresh-access-token` | Renew the access token using `X-Refresh-Token` |
| `POST` | `/auth/logout` | Revoke the current session using `X-Refresh-Token` |
| `GET` | `/auth/users/me` | Read the signed-in user's profile |
| `POST` | `/auth/sign` | Create a user as an administrator using `il` and `ilce` |
| `POST` | `/epias/PTF` | Retrieve and store PTF prices |
| `GET` | `/epias/PTF/{startDate}/{endDate}` | Read stored PTF prices with cursor pagination |
| `GET` | `/epias/PTF/Summary/{date}` | Read a daily PTF summary |
| `POST` | `/epias/KPTF` | Retrieve KPTF data |
| `GET` | `/visual_crossing` | Retrieve and store weather for the signed-in user's location. Requires operator or admin |
| `GET` | `/visual_crossing/weather/full` | Retrieve detailed weather for the signed-in user's location. Requires admin |
| `POST` | `/inverter/sessions` | Create a stateful simulation session |
| `POST` | `/inverter/sessions/{simulation_id}/start` | Start a simulation session |
| `POST` | `/inverter/sessions/{simulation_id}/step` | Advance a session using the signed-in user's stored weather |
| `POST` | `/inverter/daily` | Run and save a daily scenario using the signed-in user's stored weather |
| `GET` | `/inverter/simulations` | List saved daily scenarios |
| `GET` | `/inverter/simulations/{simulation_id}` | Read a saved run and its hourly results |
| `GET` | `/inverter/simulations/compare` | Compare two saved runs |

### PTF history and daily summary

For history, pass ISO 8601 timestamps with timezone offsets in the path. The results are ordered newest first. The optional `limit` defaults to 24 and accepts values from 1 to 168. Pass `data.next_cursor` as the next request's `cursor` with the same date range. A null cursor marks the last page.

For a daily summary, use `/epias/PTF/Summary/2026-11-23`. The response includes `count`, `min_price`, `min_time`, `max_price`, `max_time`, and `average_price`. The average is calculated from the available records. A day without records returns a count of zero and null price and time fields.

### Readiness

`GET /health/ready` returns `200` when PostgreSQL and Redis both respond and `503` when either is unavailable. The Redis probe uses two-second connection and socket timeouts with retries disabled.

### Weather and simulation

Weather endpoints use the coordinates of the signed-in user's `location_id`. The regular weather endpoint stores the retrieved records under that ID.

Stateful simulation sessions use UUIDs. Saved daily runs use integer IDs. Both step and daily simulations filter stored weather by the signed-in user's `location_id`. A daily simulation requires a complete set of hourly weather records for the selected location and date. Simulation requests return `409` if the user has no assigned location and `404` if no weather records match the requested location and time.

Example body for `POST /inverter/daily`:

```json
{
  "simulation_date": "2026-11-23",
  "inverter_count": 3,
  "inverter_ac_rated_kw": 900,
  "inverter_dc_rated_kw": 1000,
  "ekk_active_power_limit_kw": 800
}
```

## Authentication and sessions

Access tokens expire after 15 minutes. Refresh tokens expire after 7 days and are checked against the current refresh `jti` stored for the user. A new login replaces that identifier. Sign in again if your token predates the required session claims.

The dashboard keeps the access token in memory and the refresh token in an HTTP-only cookie. After a reload or an expired access token, the browser calls `/api/session/refresh` on Next.js. The server reads the cookie and forwards the refresh token to FastAPI.

`POST /auth/logout` accepts the refresh token in `X-Refresh-Token` and revokes the matching session. Access tokens carry a `sid` tied to that session. After revocation, protected requests and refresh attempts using the revoked session receive `401`.

Dashboard logout currently clears the browser session. Connecting it to the FastAPI logout endpoint and adding refresh token rotation remain planned.

## Background jobs

Celery uses Redis as its broker. Run the worker and scheduler from the repository root in separate terminals:

```powershell
uv run celery -A tasks.celery_app:celery_app worker --loglevel=info --pool=solo
```

```powershell
uv run celery -A tasks.celery_app:celery_app beat --loglevel=info
```

Beat schedules EPİAŞ collection daily at 14:10 Europe/Istanbul and weather collection every two weeks. The scheduled EPİAŞ task still needs its token manager wired into the client constructor.

The scheduled weather task uses configured coordinates and writes records under `location_id = 1`. Verify that this ID corresponds to those coordinates before enabling scheduled collection.

## Tests

Run the Python tests from the repository root:

```powershell
uv run python -m pytest -v
```

Run the frontend checks from `frontend`:

```powershell
npm run typecheck
npm run lint
npm run build
```

GitHub Actions runs the Python suite with test configuration. Visual Crossing API tests mock the location lookup and weather client. Verify PostgreSQL migrations and the full login-to-simulation flow separately in a test environment.

## Roadmap

- Add an Alembic migration for the location schema and reconcile legacy weather records.
- Update scheduled weather collection to use configured location records.
- Verify fresh database setup and the login-to-simulation flow in CI.
- Expose transformer overload duration in daily scenario results.
- Match hourly grid energy with EPİAŞ PTF for estimated sales revenue.
- Compare scenarios with and without a battery.

## Author

[Emirhan Navdar](https://github.com/emirhannavdar)

## License

Copyright (c) 2026 Emirhan Navdar.
All rights reserved.

This project is proprietary software. Unauthorized use,
reproduction, modification, and distribution are prohibited,
subject to applicable law and platform terms.

See the [LICENSE](LICENSE) file for details.