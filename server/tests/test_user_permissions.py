"""Regression coverage for protected backend user-role administration."""
import os
import tempfile

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-user-permissions-test.db"))

from fastapi.testclient import TestClient
from server.app.main import app, database


def login(client: TestClient, name: str) -> str:
    return client.post("/api/v1/auth/development-login", json={"display_name": name}).json()["user_id"]


def test_system_admin_can_assign_administrators_but_cannot_change_protected_accounts(monkeypatch, tmp_path):
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "roles.db")
    with TestClient(app) as client:
        learner_id = login(client, "待授权学员")
        system_id = login(client, "系统管理员")
        with database() as db:
            db.execute("UPDATE users SET role='system_admin' WHERE id=?", (system_id,))
        assert client.get("/api/v1/admin/users").status_code == 200
        promoted = client.patch(f"/api/v1/admin/users/{learner_id}/role", json={"role": "training_admin"})
        assert promoted.status_code == 200 and promoted.json()["role"] == "training_admin"
        assert client.patch(f"/api/v1/admin/users/{learner_id}/role", json={"role": "user"}).status_code == 200
        assert client.patch(f"/api/v1/admin/users/{system_id}/role", json={"role": "user"}).status_code == 409
        assert client.patch(f"/api/v1/admin/users/{learner_id}/role", json={"role": "system_admin"}).status_code == 422
        with database() as db:
            events = db.execute("SELECT action,resource_id FROM audit_events WHERE resource_type='user'").fetchall()
        assert [tuple(event) for event in events] == [("update_role", learner_id), ("update_role", learner_id)]


def test_learners_and_content_administrators_cannot_manage_people(monkeypatch, tmp_path):
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "role-access.db")
    with TestClient(app) as client:
        user_id = login(client, "内容管理员")
        assert client.get("/api/v1/admin/users").status_code == 403
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (user_id,))
        assert client.get("/api/v1/admin/users").status_code == 403


def test_system_admin_can_rename_and_suspend_a_user_with_immediate_access_revocation(monkeypatch, tmp_path):
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "account-status.db")
    with TestClient(app) as admin, TestClient(app) as learner:
        learner_id = login(learner, "原姓名")
        system_id = login(admin, "系统管理员")
        with database() as db:
            db.execute("UPDATE users SET role='system_admin' WHERE id=?", (system_id,))
        updated = admin.patch(f"/api/v1/admin/users/{learner_id}", json={"display_name": "王小明", "role": "training_admin", "status": "suspended"})
        assert updated.status_code == 200, updated.text
        assert {key: updated.json()[key] for key in ("id", "display_name", "role", "status")} == {
            "id": learner_id, "display_name": "王小明", "role": "training_admin", "status": "suspended",
        }
        assert learner.get("/api/v1/me").status_code == 401
        assert learner.post("/api/v1/auth/development-login", json={"display_name": "原姓名"}).status_code == 403
        with database() as db:
            saved = db.execute("SELECT display_name,display_name_customized FROM users WHERE id=?", (learner_id,)).fetchone()
        assert tuple(saved) == ("王小明", 1)
        assert admin.patch(f"/api/v1/admin/users/{learner_id}", json={"status": "active"}).status_code == 200
        assert learner.get("/api/v1/me").status_code == 401
        with TestClient(app) as restored:
            assert restored.post("/api/v1/auth/development-login", json={"display_name": "原姓名"}).status_code == 200
            assert restored.get("/api/v1/me").json()["display_name"] == "王小明"
