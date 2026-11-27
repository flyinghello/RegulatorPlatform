from fastapi import Response
from fastapi.testclient import TestClient
from urllib.parse import parse_qs, urlparse
from server.app import main


def test_production_cookie_defaults_to_secure(monkeypatch):
    monkeypatch.setattr(main, "APP_ENV", "production")
    monkeypatch.delenv("APP_COOKIE_SECURE", raising=False)
    assert main.cookie_secure() is True
    monkeypatch.setenv("APP_COOKIE_SECURE", "invalid")
    assert main.cookie_secure() is True


def test_internal_http_preserves_cookie_protections(monkeypatch):
    monkeypatch.setattr(main, "APP_ENV", "production")
    monkeypatch.setenv("APP_COOKIE_SECURE", "false")
    response = Response()
    main.set_session_cookie(response, "test-session")
    cookie = response.headers["set-cookie"]
    assert "Secure" not in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert main.APP_ENV == "production"


def test_https_can_be_enabled_explicitly(monkeypatch):
    monkeypatch.setattr(main, "APP_ENV", "development")
    monkeypatch.setenv("APP_COOKIE_SECURE", "true")
    assert main.cookie_secure() is True


def test_http_oauth_round_trip(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "APP_ENV", "production")
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "auth.db")
    monkeypatch.setenv("APP_COOKIE_SECURE", "false")
    monkeypatch.setenv("FEISHU_APP_ID", "test-app")
    monkeypatch.setenv("APP_PUBLIC_BASE_URL", "http://192.0.2.10:9530")
    monkeypatch.setattr(main, "feishu_is_configured", lambda: True)
    monkeypatch.setattr(main, "allowed_tenants", lambda: {"test-tenant"})

    async def identity(code):
        return {"subject": "test-user", "tenant_key": "test-tenant",
                "display_name": "Test", "avatar_url": ""}

    monkeypatch.setattr(main, "feishu_identity", identity)
    with TestClient(main.app, base_url="http://192.0.2.10:9530") as client:
        login = client.get("/api/v1/auth/feishu/login?return_to=/%3Fsource%3Dlogin%23explain%2Fhall%2F11111111-1111-4111-8111-111111111111", follow_redirects=False)
        assert login.status_code == 303
        cookie = login.headers["set-cookie"]
        assert "Secure" not in cookie
        assert "HttpOnly" in cookie and "SameSite=lax" in cookie
        state = parse_qs(urlparse(login.headers["location"]).query)["state"][0]
        callback = client.get("/api/v1/auth/feishu/callback",
                              params={"code": "test-code", "state": state},
                              follow_redirects=False)
        assert callback.status_code == 303
        destination = urlparse(callback.headers["location"])
        assert destination.path == "/"
        assert destination.fragment == "explain/hall/11111111-1111-4111-8111-111111111111"
        assert parse_qs(destination.query).get("source") == ["login"]
        assert "auth_resume" not in parse_qs(destination.query)
        assert client.get("/api/v1/auth/status").json()["authenticated"] is True
        assert client.post("/api/v1/auth/development-login",
                           json={"display_name": "Test"}).status_code == 404
