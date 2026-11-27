"""Admin lifecycle and learner visibility for uploaded library books."""
import os
import tempfile

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-library-lifecycle-test.db"))

from fastapi.testclient import TestClient

from server.app.main import app, database


def test_library_book_can_be_unpublished_then_deleted(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "books.db")
    upload_dir = tmp_path / "uploads"
    monkeypatch.setattr("server.app.main.LIBRARY_BOOK_UPLOAD_DIRECTORY", upload_dir)

    with TestClient(app) as admin, TestClient(app) as learner:
        admin_id = admin.post("/api/v1/auth/development-login", json={"display_name": "书架管理员"}).json()["user_id"]
        learner.post("/api/v1/auth/development-login", json={"display_name": "书架学员"})
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (admin_id,))

        uploaded = admin.post("/api/v1/admin/library/books", files={"books": ("sample.pdf", b"%PDF-1.4\n%%EOF", "application/pdf")})
        assert uploaded.status_code == 201, uploaded.text
        book_id = uploaded.json()["books"][0]["id"]
        stored_file = next(upload_dir.iterdir())
        assert all(book["id"] != book_id for book in admin.get("/api/v1/library/books").json())
        assert any(book["id"] == book_id for book in admin.get("/api/v1/library/books", params={"include_drafts": True}).json())
        assert learner.get("/api/v1/library/books", params={"include_drafts": True}).status_code == 403

        assert learner.post(f"/api/v1/admin/library/books/{book_id}/unpublish").status_code == 403
        assert admin.post(f"/api/v1/admin/library/books/{book_id}/unpublish").status_code == 409

        published = admin.post(f"/api/v1/admin/library/books/{book_id}/publish")
        assert published.status_code == 200 and published.json()["status"] == "published"
        assert published.json()["summary_status"] == "pending"
        assert any(book["id"] == book_id for book in learner.get("/api/v1/library/books").json())

        unpublished = admin.post(f"/api/v1/admin/library/books/{book_id}/unpublish")
        assert unpublished.status_code == 200 and unpublished.json()["status"] == "draft"
        assert unpublished.json()["summary_status"] == "not_started"
        assert all(book["id"] != book_id for book in learner.get("/api/v1/library/books").json())
        assert learner.get(f"/api/v1/library/books/{book_id}/file").status_code == 404
        assert all(book["id"] != book_id for book in admin.get("/api/v1/library/books").json())
        assert any(book["id"] == book_id and book["status"] == "draft" for book in admin.get("/api/v1/library/books", params={"include_drafts": True}).json())
        for suffix in ("file", "view", "content", "summary", "chat"):
            assert admin.get(f"/api/v1/library/books/{book_id}/{suffix}").status_code == 404

        assert admin.delete(f"/api/v1/admin/library/books/{book_id}").status_code == 204
        assert all(book["id"] != book_id for book in admin.get("/api/v1/library/books", params={"include_drafts": True}).json())
        assert not stored_file.exists()
