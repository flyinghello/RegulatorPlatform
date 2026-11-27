"""Live cover uploads, access and replacement lifecycle."""
import base64
import os
import sqlite3
import tempfile

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-live-cover-test.db"))

from fastapi.testclient import TestClient

from server.app import main


ONE_PIXEL_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg=="
)
LIVE_PAYLOAD = {
    "title": "封面测试直播",
    "speaker": "讲师",
    "description": "测试直播封面",
    "start_at": "2099-10-01T10:00:00+08:00",
    "end_at": "2099-10-01T11:00:00+08:00",
    "url": "https://live.example.test/watch",
}


def test_live_cover_upload_replace_and_withdraw(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "live-cover.db")
    covers = tmp_path / "covers"
    monkeypatch.setattr(main, "LIVE_COVER_UPLOAD_DIRECTORY", covers)

    with TestClient(main.app) as admin, TestClient(main.app) as learner:
        login = admin.post("/api/v1/auth/development-login", json={"display_name": "封面管理员"})
        assert login.status_code == 200
        with main.database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (login.json()["user_id"],))
        assert learner.post("/api/v1/auth/development-login", json={"display_name": "封面学员"}).status_code == 200

        created = admin.post("/api/v1/admin/live-events", json=LIVE_PAYLOAD)
        assert created.status_code == 201
        event_id = created.json()["id"]
        media_url = f"/api/v1/live-events/{event_id}/cover"
        assert created.json()["cover_url"] is None
        assert learner.get(media_url).status_code == 404
        assert learner.put(f"/api/v1/admin/live-events/{event_id}/cover", files={"cover": ("cover.png", ONE_PIXEL_PNG, "image/png")}).status_code == 403

        upload = admin.put(f"/api/v1/admin/live-events/{event_id}/cover", files={"cover": ("cover.png", ONE_PIXEL_PNG, "image/png")})
        assert upload.status_code == 200, upload.text
        cover_url = upload.json()["cover_url"]
        assert cover_url.startswith(media_url + "?v=")
        assert "cover_filename" not in upload.json()
        assert learner.get("/api/v1/live-events").json()[0]["cover_url"] == cover_url
        served = learner.get(cover_url)
        assert served.status_code == 200
        assert served.content == ONE_PIXEL_PNG
        assert served.headers["content-type"].startswith("image/png")
        assert served.headers["cache-control"] == "no-store"

        first_file = next(covers.iterdir())
        invalid = admin.put(f"/api/v1/admin/live-events/{event_id}/cover", files={"cover": ("cover.png", b"<script>alert(1)</script>", "image/png")})
        assert invalid.status_code == 422
        too_large = admin.put(f"/api/v1/admin/live-events/{event_id}/cover", files={"cover": ("cover.png", ONE_PIXEL_PNG + b"x" * (main.MAX_LIVE_COVER_BYTES + 1), "image/png")})
        assert too_large.status_code == 413
        assert first_file.exists()

        updated = admin.patch(f"/api/v1/admin/live-events/{event_id}", json={**LIVE_PAYLOAD, "title": "更新主题"})
        assert updated.status_code == 200
        assert updated.json()["cover_url"] == cover_url
        replaced = admin.put(f"/api/v1/admin/live-events/{event_id}/cover", files={"cover": ("new.png", ONE_PIXEL_PNG, "image/png")})
        assert replaced.status_code == 200
        assert replaced.json()["cover_url"] != cover_url
        assert len(list(covers.iterdir())) == 1
        assert not first_file.exists()

        assert admin.delete(f"/api/v1/admin/live-events/{event_id}").status_code == 204
        assert learner.get(media_url).status_code == 404
        assert not list(covers.iterdir())


def test_existing_live_event_table_adds_cover_column(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "old-live.db"
    monkeypatch.setattr(main, "DB_PATH", db_path)
    with sqlite3.connect(db_path) as db:
        db.execute("""CREATE TABLE live_events (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, speaker TEXT NOT NULL, description TEXT NOT NULL,
          start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, timezone TEXT NOT NULL, url TEXT NOT NULL,
          replay_course_id TEXT, status TEXT NOT NULL, created_by TEXT NOT NULL,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
        )""")
    with TestClient(main.app):
        with main.database() as db:
            assert "cover_filename" in {row["name"] for row in db.execute("PRAGMA table_info(live_events)")}
