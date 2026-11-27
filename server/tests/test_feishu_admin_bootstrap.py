import asyncio

import httpx
import pytest
from fastapi import HTTPException

from server.app import main


def test_feishu_user_info_supplies_email_for_bootstrap(monkeypatch):
    monkeypatch.setenv("FEISHU_APP_ID", "test-app")
    monkeypatch.setenv("FEISHU_APP_SECRET", "test-secret")
    monkeypatch.setenv("APP_PUBLIC_BASE_URL", "http://127.0.0.1:5173")

    def respond(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/oauth/token"):
            return httpx.Response(200, json={"code": 0, "access_token": "test-token"})
        assert request.headers["Authorization"] == "Bearer test-token"
        return httpx.Response(200, json={"code": 0, "data": {
            "open_id": "open-1", "tenant_key": "tenant-1", "name": "Test",
            "email": "user@example.com", "enterprise_email": "work@example.com",
        }})

    original_client = httpx.AsyncClient
    transport = httpx.MockTransport(respond)
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: original_client(transport=transport, **kwargs))

    identity = asyncio.run(main.feishu_identity("test-code"))
    assert identity["email"] == "user@example.com"
    assert identity["enterprise_email"] == "work@example.com"


def test_email_bootstrap_grants_only_matching_feishu_identity(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "bootstrap.db")
    monkeypatch.setenv("FEISHU_APP_ID", "test-app")
    monkeypatch.setenv("FEISHU_BOOTSTRAP_SYSTEM_ADMIN_EMAIL", " USER@EXAMPLE.COM ")
    monkeypatch.delenv("FEISHU_BOOTSTRAP_SYSTEM_ADMIN_OPEN_ID", raising=False)
    monkeypatch.delenv("FEISHU_BOOTSTRAP_SYSTEM_ADMIN_TENANT", raising=False)
    monkeypatch.delenv("FEISHU_ALLOWED_TENANTS", raising=False)
    main.init_database()

    base = {"tenant_key": "tenant-1", "display_name": "Test", "avatar_url": ""}
    matched = main.map_identity({**base, "subject": "matched", "email": "user@example.com"})
    matched_enterprise = main.map_identity({**base, "subject": "enterprise", "enterprise_email": "user@example.com"})
    different = main.map_identity({**base, "subject": "different", "email": "other@example.com"})
    absent = main.map_identity({**base, "subject": "absent"})
    with main.database() as db:
        roles = {user_id: db.execute("SELECT role FROM users WHERE id=?", (user_id,)).fetchone()["role"]
                 for user_id in (matched, matched_enterprise, different, absent)}
    assert roles == {matched: "system_admin", matched_enterprise: "system_admin",
                     different: "user", absent: "user"}

    monkeypatch.setenv("FEISHU_ALLOWED_TENANTS", "another-tenant")
    with pytest.raises(HTTPException) as error:
        main.map_identity({**base, "subject": "blocked", "email": "user@example.com"})
    assert error.value.status_code == 403


def test_email_bootstrap_promotes_existing_user_after_configuration(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "existing.db")
    monkeypatch.setenv("FEISHU_APP_ID", "test-app")
    monkeypatch.delenv("FEISHU_BOOTSTRAP_SYSTEM_ADMIN_EMAIL", raising=False)
    monkeypatch.delenv("FEISHU_BOOTSTRAP_SYSTEM_ADMIN_OPEN_ID", raising=False)
    monkeypatch.delenv("FEISHU_ALLOWED_TENANTS", raising=False)
    main.init_database()

    identity = {"tenant_key": "tenant-1", "subject": "same-open-id", "display_name": "Test",
                "avatar_url": "", "email": "user@example.com"}
    user_id = main.map_identity(identity)
    monkeypatch.setenv("FEISHU_BOOTSTRAP_SYSTEM_ADMIN_EMAIL", "user@example.com")
    assert main.map_identity(identity) == user_id
    with main.database() as db:
        assert db.execute("SELECT role FROM users WHERE id=?", (user_id,)).fetchone()["role"] == "system_admin"
