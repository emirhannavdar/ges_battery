import uuid
from unittest.mock import MagicMock, patch
from fastapi.testclient import TestClient
from api.api import app
from auth.auth_request import get_db

client = TestClient(app)


def test_auth_token_without_token():
    response = client.post("/auth/token")
    assert response.status_code == 422          #çünkü body gönderilmedi

def test_auth_sign_without_token():
    response = client.post("/auth/sign")
    assert response.status_code == 401

def registration_payload():
    return {
        "username": "new-user",
        "full_name": "New User",
        "email": "Test@Example.test",
        "password": "fixture-new-account!",
    }


def test_public_registration_creates_only_viewer(monkeypatch):
    db = MagicMock()
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
    with patch("auth.auth_request.create_user_db") as create, \
         patch("auth.auth_request.get_hashed_password", return_value="stored-hash"):
        response = client.post("/auth/register", json=registration_payload())

    assert response.status_code == 201
    assert "access_token" not in response.json()
    create.assert_called_once_with(
        db=db, username="new-user", full_name="New User", email="test@example.test",
        hashed_password="stored-hash", role="viewer", location_id=None,
    )


def test_registration_rejects_requested_role():
    with patch("auth.auth_request.create_user_db") as create:
        response = client.post("/auth/register", json={**registration_payload(), "role": "admin"})

    assert response.status_code == 422
    create.assert_not_called()


def test_registration_rate_limits_anonymous_requests(mock_redis):
    mock_redis.set("registration:testclient", 10, ex=60)
    with patch("auth.auth_request.create_user_db") as create:
        response = client.post("/auth/register", json=registration_payload())

    assert response.status_code == 429
    assert 0 < mock_redis.ttl("registration:testclient") <= 60
    create.assert_not_called()


def test_auth_users_me_without_token():
    response = client.get("/auth/users/me")
    assert response.status_code == 401

def test_auth_sign_missing_parameter(authenticated_client):
    response = authenticated_client.post(
        "/auth/sign"
    )
    assert response.status_code == 422

def test_auth_users_me_missing_parameter(authenticated_client):
    response = authenticated_client.get(
        "/auth/users/me"
    )
    assert response.status_code == 200


def test_auth_token():
    fake = MagicMock()
    app.dependency_overrides[get_db] = lambda: fake

    # patch istenilen kısmı geçici olarak devre dışı bırakır
    with patch("auth.auth_request.get_user_db") as mock_get_user, \
         patch("auth.auth_request.controle_hash_password", return_value=True):

        mock_get_user.return_value = {
            "id": 12,
            "role": "admin",
            "username": "test",
            "hashed_password": "fake-hashed-password",
            "token_type": "Bearer",
            "access_token": "fake-access-token"
        }
        try:
            response = client.post(
                "/auth/token",
                data = {
                    "username": "test",
                    "password": "123456789"
                }
            )
            assert response.status_code == 200
        finally:
            app.dependency_overrides.pop(get_db, None)

def test_auth_sign(authenticated_client):
    fake = MagicMock()
    app.dependency_overrides[get_db] = lambda: fake

    with patch("auth.auth_request.get_user_db", return_value=None), \
         patch("auth.auth_request.get_user_by_email", return_value=None):
        try:
            response = authenticated_client.post(
                "/auth/sign",
                json = {
                    "username": "test-user",
                    "role": "viewer",
                    "full_name": "test user",
                    "email": "test_user@emirhannavdar.com",
                    "password": "123w4a561s2s3456asd145.",
                    "il": "Ankara",
                    "ilce": "Çankaya"
                }
            )
            assert response.status_code == 201
        finally:
            app.dependency_overrides.pop(get_db, None)

def test_auth_token_if_not_user():
    fake_db = MagicMock()
    app.dependency_overrides[get_db] = lambda: fake_db

    with patch("auth.auth_request.get_user_db", return_value=None):
        try:
            response = client.post(
                "/auth/token",
                data = {
                    "username": "test-user",
                    "password": "132456"
                }
            )

            assert response.status_code == 401
            assert response.json() == {"error_description": "Kullanıcı adı veya şifre hatalı!"}
        finally:
            app.dependency_overrides.pop(get_db, None)

def test_auth_token_disabled_user(authenticated_client):
    fake_db = MagicMock()
    app.dependency_overrides[get_db] = lambda: fake_db

    with (
        patch("auth.auth_request.get_user_db") as mogic_db,
        patch("auth.auth_request.controle_hash_password", return_value=True),
    ):
        mogic_db.return_value = {
            "id": -1,
            "role": "admin",
            "username": "test-user",
            "full_name": "test user",
            "email": "test@test.com",
            "hashed_password": "123456",
            "disabled": True
        }
        try:
            response = authenticated_client.post(
                "/auth/token",
                data = {
                    "username": "test-user",
                    "password": "1234465897"
                }
            )

            assert response.status_code == 401

        finally:
            app.dependency_overrides.pop(get_db, None)

def test_auth_token_not_true_password(authenticated_client):
    fake_db = MagicMock()
    app.dependency_overrides[get_db] = lambda: fake_db

    unique_username = f"test-user-{uuid.uuid4().hex[:6]}"

    with patch("auth.auth_request.get_user_db") as mogic_db, \
            patch("auth.auth_request.controle_hash_password", return_value=False):
        mogic_db.return_value = {
            "id": -1,
            "role": "admin",
            "username": "test-user",
            "full_name": "test user",
            "email": "test@test.com",
            "hashed_password": "1234567",
            "disabled": False
        }
        try:
            response = authenticated_client.post(
                "/auth/token",
                data = {
                    "username": unique_username,
                    "password": "12345678"
                }
            )
            assert response.status_code == 401
            assert response.json() == {"error_description": "Kullanıcı adı veya şifre hatalı!"}
        finally:
            app.dependency_overrides.pop(get_db, None)

