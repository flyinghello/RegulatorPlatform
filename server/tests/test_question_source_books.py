"""Only published library books may be listed or used for question generation."""
import os
import tempfile

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-question-sources-test.db"))

from fastapi.testclient import TestClient

from server.app.main import app, database


def test_question_sources_are_published_searchable_sorted_and_paginated(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "sources.db")

    with TestClient(app) as admin, TestClient(app) as learner:
        admin_id = admin.post("/api/v1/auth/development-login", json={"display_name": "出题资料管理员"}).json()["user_id"]
        learner.post("/api/v1/auth/development-login", json={"display_name": "出题资料学员"})
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (admin_id,))
            for number in range(45):
                db.execute("""INSERT INTO library_books
                  (id,title,original_filename,stored_filename,content_type,size,status,created_by,created_at,deleted_at)
                  VALUES(?,?,?,?,?,?,?,?,?,?)""", (
                    f"source-{number:03d}", f"法规资料 {number:03d}", f"法规文件-{number:03d}.pdf",
                    f"source-{number:03d}.pdf", "application/pdf", number + 100,
                    "published" if number < 42 else "draft", admin_id, 1000 + number,
                    2000 if number == 40 else None,
                ))

        assert learner.get("/api/v1/admin/question-source-books").status_code == 403
        first = admin.get("/api/v1/admin/question-source-books", params={"page_size": 20})
        assert first.status_code == 200, first.text
        assert first.json()["total"] == 41
        assert len(first.json()["items"]) == 20
        assert first.json()["items"][0]["id"] == "source-041"
        assert all("status" not in item for item in first.json()["items"])

        last = admin.get("/api/v1/admin/question-source-books", params={"page": 3, "page_size": 20})
        assert [item["id"] for item in last.json()["items"]] == ["source-000"]

        searched = admin.get("/api/v1/admin/question-source-books", params={"q": "法规文件-015"})
        assert [item["id"] for item in searched.json()["items"]] == ["source-015"]
        assert admin.get("/api/v1/admin/question-source-books", params={"q": "法规文件-044"}).json()["total"] == 0

        sorted_by_size = admin.get("/api/v1/admin/question-source-books", params={"sort": "size", "direction": "asc", "page_size": 2})
        assert [item["id"] for item in sorted_by_size.json()["items"]] == ["source-000", "source-001"]
        assert admin.get("/api/v1/admin/question-source-books", params={"page_size": 51}).status_code == 422

        draft = admin.post("/api/v1/admin/question-jobs", json={"book_id": "source-044", "quest_id": "consent-basics", "count": 10})
        assert draft.status_code == 409
        assert "已发布" in draft.json()["detail"]

        monkeypatch.setattr("server.app.main.read_book_content", lambda _book: "测试正文")

        async def unpublish_during_generation(*_args):
            with database() as db:
                db.execute("UPDATE library_books SET status='draft' WHERE id='source-010'")
            return []

        monkeypatch.setattr("server.app.main.generate_complete_question_batch", unpublish_during_generation)
        changed = admin.post("/api/v1/admin/question-jobs", json={"book_id": "source-010", "quest_id": "consent-basics", "count": 10})
        assert changed.status_code == 409
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM quest_questions WHERE source_book_id='source-010'").fetchone()[0] == 0
