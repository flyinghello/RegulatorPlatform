"""Shared, precomputed summaries and document-scoped chat."""
import os
import tempfile
import json
import httpx
import pytest
from types import SimpleNamespace
from server.app.library_analysis import AnalysisResult

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-library-ai-test.db"))

from fastapi.testclient import TestClient

from server.app import main
from server.app.main import app, database


@pytest.fixture(autouse=True)
def isolated_sources(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "default.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    main.init_database()

    class Store:
        def __init__(self):
            self.books = {}

        async def ensure(self, book):
            self.books[book["id"]] = book
            return SimpleNamespace(book_id=book["id"], fingerprint="f" * 64, chunk_count=1,
                token_count=1000, page_count=1, source_scope="全部正文", warnings=[])

        def get_chunks(self, book_id, *, offset=0, limit=200):
            return [SimpleNamespace(book_id=book_id, ordinal=1, heading="第一条", page_start=1,
                page_end=1, token_count=1000, text="法规正文" * 100)] if offset == 0 else []

        def delete(self, _book_id):
            pass

    monkeypatch.setattr(main, "library_document_store", Store)


def summary_result(text):
    return AnalysisResult(text, [], [], "全部正文")


def seed_book(db, book_id, owner_id, *, status="published"):
    db.execute("""INSERT INTO library_books
      (id,title,original_filename,stored_filename,content_type,size,status,created_by,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)""", (book_id, book_id, f"{book_id}.pdf", f"{book_id}.pdf",
        "application/pdf", 1000, status, owner_id, 1000))


def test_summary_is_shared_and_reading_never_generates_it(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "summary.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    with TestClient(app) as admin, TestClient(app) as learner:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        learner.post("/api/v1/auth/development-login", json={"display_name": "学员"})
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (owner,))
            seed_book(db, "shared", owner)
        pending = learner.get("/api/v1/library/books/shared/summary")
        assert pending.status_code == 200 and pending.json()["status"] == "pending"
        with database() as db:
            db.execute("""INSERT INTO library_book_summaries(book_id,configuration_hash,summary,source_scope,created_at)
              VALUES('shared','config','共享内容','全部正文',1000)""")
        for client in (admin, learner):
            result = client.get("/api/v1/library/books/shared/summary")
            assert result.status_code == 200 and result.json()["summary"] == "共享内容"
            assert result.json()["status"] == "ready"


def test_user_can_regenerate_summary_without_changing_shared_summary(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "personal-summary.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test-key", "base_url": "https://example.com/v1", "model": "test"})
    calls = []

    async def fake_summary(book, config, prompt=""):
        title = book["title"]
        calls.append((title, prompt))
        if prompt == "失败":
            raise main.HTTPException(status_code=502, detail="模型失败")
        return summary_result(f"按要求总结：{prompt or '常规'}")

    monkeypatch.setattr(main, "generate_library_summary", fake_summary)
    with TestClient(app) as owner, TestClient(app) as reader:
        owner_id = owner.post("/api/v1/auth/development-login", json={"display_name": "拥有者"}).json()["user_id"]
        reader_id = reader.post("/api/v1/auth/development-login", json={"display_name": "阅读者"}).json()["user_id"]
        with database() as db:
            seed_book(db, "personal", owner_id)
            db.execute("""INSERT INTO library_book_summaries(book_id,configuration_hash,summary,source_scope,created_at)
              VALUES('personal','config','共享总结','全部正文',1000)""")
        path = "/api/v1/library/books/personal/summary"
        regenerated = reader.post(f"{path}/regenerate", json={"prompt": "重点说明执行步骤"})
        assert regenerated.status_code == 200, regenerated.text
        assert regenerated.json()["summary"] == "按要求总结：重点说明执行步骤"
        assert regenerated.json()["is_custom"] is True
        assert reader.get(path).json()["prompt"] == "重点说明执行步骤"
        assert owner.get(path).json()["summary"] == "共享总结"
        with database() as db:
            assert db.execute("SELECT summary FROM library_book_summaries WHERE book_id='personal'").fetchone()[0] == "共享总结"
            assert db.execute("SELECT status FROM assistant_requests WHERE user_id=?", (reader_id,)).fetchone()[0] == "complete"

        failed = reader.post(f"{path}/regenerate", json={"prompt": "失败"})
        assert failed.status_code == 502
        assert reader.get(path).json()["summary"] == "按要求总结：重点说明执行步骤"
        assert reader.post(f"{path}/regenerate", json={"prompt": "x" * 1001}).status_code == 422
        restored = reader.delete(f"{path}/custom")
        assert restored.status_code == 200 and restored.json()["summary"] == "共享总结"
        assert restored.json()["is_custom"] is False
        assert owner.get(path).json()["summary"] == "共享总结"
        assert calls == [("personal", "重点说明执行步骤"), ("personal", "失败")]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (owner_id,))
            db.execute("""INSERT INTO library_user_summaries(user_id,book_id,prompt,summary,source_scope,created_at)
              VALUES(?,?,?,?,?,?)""", (reader_id, "personal", "", "临时个人总结", "全部正文", 1))
        assert owner.delete("/api/v1/admin/library/books/personal").status_code == 204
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM library_user_summaries WHERE book_id='personal'").fetchone()[0] == 0


def test_publish_queues_one_summary_and_worker_precomputes_it(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "precompute.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test", "base_url": "https://example.com/v1", "model": "test"})
    calls = []

    async def fake_summary(book, config):
        title = book["title"]
        calls.append(title)
        return summary_result("预先生成的总结")

    monkeypatch.setattr(main, "generate_library_summary", fake_summary)
    with TestClient(app) as admin:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (owner,))
            seed_book(db, "queued", owner, status="draft")
        assert admin.post("/api/v1/admin/library/books/queued/publish").status_code == 200
        assert admin.get("/api/v1/library/books/queued/summary").json()["status"] == "pending"
        assert main.asyncio.run(main.process_next_library_summary_job()) is True
        assert admin.get("/api/v1/library/books/queued/summary").json()["summary"] == "预先生成的总结"
        assert calls == ["queued"]


def test_republish_reuses_ready_summary_until_manual_regeneration(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "regeneration.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test", "base_url": "https://example.com/v1", "model": "test"})
    calls = []

    async def fake_summary(*_args):
        calls.append(1)
        return summary_result(f"第 {len(calls)} 次总结")

    monkeypatch.setattr(main, "generate_library_summary", fake_summary)
    with TestClient(app) as admin:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "总结管理员"}).json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (owner,))
            seed_book(db, "reused", owner, status="draft")
        assert admin.post("/api/v1/admin/library/books/reused/publish").status_code == 200
        assert main.asyncio.run(main.process_next_library_summary_job()) is True
        assert admin.get("/api/v1/library/books/reused/summary").json()["summary"] == "第 1 次总结"

        unpublished = admin.post("/api/v1/admin/library/books/reused/unpublish")
        assert unpublished.status_code == 200 and unpublished.json()["summary_status"] == "ready"
        assert admin.get("/api/v1/library/books/reused/summary").status_code == 404
        assert admin.post("/api/v1/admin/library/books/reused/summary/regenerate").status_code == 404
        republished = admin.post("/api/v1/admin/library/books/reused/publish")
        assert republished.status_code == 200 and republished.json()["summary_status"] == "ready"
        assert main.asyncio.run(main.process_next_library_summary_job()) is False
        assert len(calls) == 1
        assert admin.get("/api/v1/library/books/reused/summary").json()["summary"] == "第 1 次总结"

        regenerated = admin.post("/api/v1/admin/library/books/reused/summary/regenerate")
        assert regenerated.status_code == 200 and regenerated.json()["status"] == "pending"
        visible = admin.get("/api/v1/library/books", params={"include_drafts": True}).json()
        assert next(book for book in visible if book["id"] == "reused")["summary_status"] == "pending"
        assert admin.post("/api/v1/admin/library/books/reused/summary/regenerate").status_code == 409
        assert admin.post("/api/v1/admin/library/books/reused/unpublish").status_code == 200
        assert admin.post("/api/v1/admin/library/books/reused/publish").status_code == 200
        assert main.asyncio.run(main.process_next_library_summary_job()) is False
        assert admin.get("/api/v1/library/books/reused/summary").json()["summary"] == "第 1 次总结"
        assert admin.post("/api/v1/admin/library/books/reused/summary/regenerate").status_code == 200
        assert main.asyncio.run(main.process_next_library_summary_job()) is True
        assert admin.get("/api/v1/library/books/reused/summary").json()["summary"] == "第 2 次总结"
        assert len(calls) == 2


def test_chat_checks_selected_books_and_feedback_ownership(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "chat.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test", "base_url": "https://example.com/v1", "model": "test"})
    async def fake_answer(messages, config, session=None):
        return "基于所选法规的回答 [D1C1] [D2C1]"

    monkeypatch.setattr(main, "complete_library_book_chat", fake_answer)
    with TestClient(app) as admin, TestClient(app) as learner, TestClient(app) as another:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        learner_id = learner.post("/api/v1/auth/development-login", json={"display_name": "学员"}).json()["user_id"]
        another.post("/api/v1/auth/development-login", json={"display_name": "另一名学员"})
        with database() as db:
            db.execute("UPDATE users SET role='system_admin' WHERE id=?", (owner,))
            for book_id, status in (("main", "published"), ("extra", "published"), ("draft", "draft")):
                seed_book(db, book_id, owner, status=status)
        assert admin.put("/api/v1/admin/library-chat-settings", json={"max_related_books": 1}).status_code == 200
        assert admin.put("/api/v1/admin/library-chat-settings", json={"max_related_books": 21}).status_code == 422
        options = learner.get("/api/v1/library/book-options", params={"q": "", "exclude": "main"})
        assert options.status_code == 200 and options.json()["items"] == [{"id": "extra", "title": "extra"}]
        assert options.json()["max_related_books"] == 1
        path = "/api/v1/library/books/main/chat"
        assert learner.post(path, json={"message": "有什么要求？", "related_book_ids": ["extra", "draft"]}).status_code == 422
        assert learner.post(path, json={"message": "有什么要求？", "related_book_ids": ["draft"]}).status_code == 404
        response = learner.post(path, json={"message": "有什么要求？", "related_book_ids": ["extra"]})
        assert response.status_code == 200, response.text
        answer_id = response.json()["id"]
        assert response.json()["content"] == "基于所选法规的回答 [D1C1] [D2C1]"
        assert {source["book_id"] for source in response.json()["sources"]} == {"main", "extra"}
        assert learner.get(path).json()["messages"][-1]["id"] == answer_id
        assert another.get(path).json()["messages"] == []
        feedback = learner.post(f"{path}/{answer_id}/feedback", json={"rating": "satisfied"})
        assert feedback.status_code == 201
        assert learner.post(f"{path}/{answer_id}/feedback", json={"rating": "unsatisfied"}).status_code == 409
        assert another.post(f"{path}/{answer_id}/feedback", json={"rating": "satisfied"}).status_code == 404
        with database() as db:
            assert db.execute("SELECT rating FROM library_book_feedback WHERE answer_id=?", (answer_id,)).fetchone()[0] == "satisfied"
        async def unpublish_during_answer(messages, config, session=None):
            with database() as db:
                db.execute("UPDATE library_books SET status='draft' WHERE id='main'")
            return "过期的回答 [D1C1]"
        monkeypatch.setattr(main, "complete_library_book_chat", unpublish_during_answer)
        assert learner.post(path, json={"message": "再问一个问题"}).status_code == 409
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM library_book_chat_messages WHERE user_id=?", (learner_id,)).fetchone()[0] == 2


def test_chat_stream_emits_deltas_then_persists_answer(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "stream.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "secret", "base_url": "https://example.com/v1", "model": "test"})

    async def fake_stream(messages, config, session=None):
        yield "根据法规，"
        yield "应当执行。[D1C1]"

    monkeypatch.setattr(main, "stream_library_book_chat", fake_stream)
    with TestClient(app) as client:
        user_id = client.post("/api/v1/auth/development-login", json={"display_name": "流式用户"}).json()["user_id"]
        with database() as db:
            seed_book(db, "stream-book", user_id)
        with client.stream("POST", "/api/v1/library/books/stream-book/chat/stream", json={"message": "有什么要求？"}) as response:
            assert response.status_code == 200
            assert response.headers["content-type"].startswith("text/event-stream")
            lines = [line for line in response.iter_lines() if line.startswith("data: ")]
        events = [json.loads(line[6:]) for line in lines]
        assert [event["type"] for event in events] == ["status", "status", "delta", "delta", "done"]
        assert "".join(event["content"] for event in events if event["type"] == "delta") == "根据法规，应当执行。[D1C1]"
        assert events[-1]["content"] == "根据法规，应当执行。[D1C1]"
        assert isinstance(events[-1]["id"], int)
        history = client.get("/api/v1/library/books/stream-book/chat").json()["messages"]
        assert [item["content"] for item in history] == ["有什么要求？", "根据法规，应当执行。[D1C1]"]


def test_chat_stream_failure_does_not_store_partial_answer(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "stream-failure.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "x", "base_url": "https://example.com/v1", "model": "test"})

    async def fake_stream(messages, config, session=None):
        yield "部分回答"
        raise main.HTTPException(status_code=502, detail="服务中断")

    monkeypatch.setattr(main, "stream_library_book_chat", fake_stream)
    with TestClient(app) as client:
        user_id = client.post("/api/v1/auth/development-login", json={"display_name": "失败用户"}).json()["user_id"]
        with database() as db:
            seed_book(db, "failed-stream", user_id)
        with client.stream("POST", "/api/v1/library/books/failed-stream/chat/stream", json={"message": "问题"}) as response:
            events = [json.loads(line[6:]) for line in response.iter_lines() if line.startswith("data: ")]
        assert [event["type"] for event in events] == ["status", "status", "delta", "error"]
        assert client.get("/api/v1/library/books/failed-stream/chat").json()["messages"] == []
        with database() as db:
            assert db.execute("SELECT status FROM assistant_requests WHERE user_id=?", (user_id,)).fetchone()[0] == "failed"


def test_openai_compatible_chat_stream_parses_incremental_content(monkeypatch):
    original_client = httpx.AsyncClient

    def respond(request):
        assert json.loads(request.content)["stream"] is True
        return httpx.Response(200, text='data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n'
            'data: {"choices":[{"delta":{"content":"第一段"}}]}\n\n'
            'data: {"choices":[{"delta":{"content":"第二段"}}]}\n\n'
            'data: [DONE]\n\n')

    transport = httpx.MockTransport(respond)
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: original_client(transport=transport, **kwargs))

    async def collect():
        return [part async for part in main.stream_library_book_chat([{"role": "user", "content": "问题"}],
            {"api_key": "x", "base_url": "https://example.com/v1", "model": "test"})]

    assert main.asyncio.run(collect()) == ["第一段", "第二段"]


def test_openai_compatible_chat_stream_rejects_missing_completion(monkeypatch):
    original_client = httpx.AsyncClient
    transport = httpx.MockTransport(lambda _request: httpx.Response(200,
        text='data: {"choices":[{"delta":{"content":"未完成"}}]}\n\n'))
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: original_client(transport=transport, **kwargs))

    async def collect():
        return [part async for part in main.stream_library_book_chat([{"role": "user", "content": "问题"}],
            {"api_key": "x", "base_url": "https://example.com/v1", "model": "test"})]

    with pytest.raises(main.HTTPException) as failure:
        main.asyncio.run(collect())
    assert failure.value.status_code == 502


def test_summary_worker_stops_after_bounded_transient_retries(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "retries.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test", "base_url": "https://example.com/v1", "model": "test"})
    calls = []

    async def fail_summary(*_args):
        calls.append(1)
        raise main.HTTPException(status_code=502, detail="暂时不可用")

    monkeypatch.setattr(main, "generate_library_summary", fail_summary)
    with TestClient(app) as admin:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (owner,))
            seed_book(db, "retry-book", owner, status="draft")
        assert admin.post("/api/v1/admin/library/books/retry-book/publish").status_code == 200
        for attempt in range(3):
            assert main.asyncio.run(main.process_next_library_summary_job()) is True
            with database() as db:
                job = db.execute("SELECT status,attempts FROM library_summary_jobs WHERE book_id='retry-book'").fetchone()
                assert job["attempts"] == attempt + 1
                db.execute("UPDATE library_summary_jobs SET next_attempt_at=0 WHERE book_id='retry-book'")
        assert job["status"] == "failed"
        assert main.asyncio.run(main.process_next_library_summary_job()) is False
        assert len(calls) == 3
        assert admin.get("/api/v1/library/books/retry-book/summary").json()["status"] == "failed"


def test_republish_requeues_failed_summary(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "republish.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    with TestClient(app) as admin:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (owner,))
            seed_book(db, "republish", owner, status="draft")
        assert admin.post("/api/v1/admin/library/books/republish/publish").status_code == 200
        with database() as db:
            db.execute("UPDATE library_summary_jobs SET status='failed',attempts=3,last_error='temporary' WHERE book_id='republish'")
        assert admin.post("/api/v1/admin/library/books/republish/unpublish").status_code == 200
        assert admin.post("/api/v1/admin/library/books/republish/publish").status_code == 200
        with database() as db:
            job = db.execute("SELECT status,attempts,last_error FROM library_summary_jobs WHERE book_id='republish'").fetchone()
        assert dict(job) == {"status": "pending", "attempts": 0, "last_error": None}


def test_summary_backfill_enqueues_all_legacy_documents_once(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "backfill.db")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: None)
    with TestClient(app) as admin:
        owner = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        with database() as db:
            for index in range(101):
                seed_book(db, f"book-{index:03d}", owner)
        assert main.seed_missing_library_summary_jobs() == 101
        assert main.seed_missing_library_summary_jobs() == 0
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM library_summary_jobs").fetchone()[0] == 101
        assert main.asyncio.run(main.process_next_library_summary_job()) is False
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM library_summary_jobs WHERE attempts>0").fetchone()[0] == 0


def test_summary_retry_delay_starts_after_failure(monkeypatch):
    clock = [1000]
    monkeypatch.setattr(main.time, "time", lambda: clock[0])
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test", "base_url": "https://example.com/v1", "model": "test"})
    async def delayed_failure(*_args):
        clock[0] += 90
        raise main.HTTPException(504, "模型超时")
    monkeypatch.setattr(main, "generate_library_summary", delayed_failure)
    with database() as db:
        seed_book(db, "slow", "owner")
        db.execute("INSERT INTO library_summary_jobs(book_id,status,next_attempt_at,updated_at) VALUES('slow','pending',0,0)")
    assert main.asyncio.run(main.process_next_library_summary_job())
    with database() as db:
        job = db.execute("SELECT * FROM library_summary_jobs WHERE book_id='slow'").fetchone()
    assert job["next_attempt_at"] == 1150 and job["updated_at"] == 1090
    assert not main.asyncio.run(main.process_next_library_summary_job())


def test_stream_heartbeat_and_close_cancel_preparation(monkeypatch):
    released = []
    monkeypatch.setattr(main, "LIBRARY_CHAT_HEARTBEAT_SECONDS", .01)
    context = SimpleNamespace(config={"api_key": "test"}, request_id="cancel-me")
    monkeypatch.setattr(main, "prepare_library_book_chat", lambda *_args: context)
    monkeypatch.setattr(main, "fail_library_book_chat_request", released.append)

    async def run():
        stopped = main.asyncio.Event()
        async def prepare(*_args):
            try:
                await main.asyncio.Event().wait()
            finally:
                stopped.set()
        monkeypatch.setattr(main, "library_book_chat_prompt", prepare)
        response = await main.ask_library_book_stream("book", main.LibraryBookChatRequest(message="问题"), {})
        iterator = response.body_iterator
        assert "正在读取" in await anext(iterator)
        assert "长文档需要更多时间" in await anext(iterator)
        await iterator.aclose()
        assert stopped.is_set()
    main.asyncio.run(run())
    assert released == ["cancel-me"]


def test_unpublished_during_stream_does_not_emit_or_persist_content(monkeypatch):
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test", "base_url": "https://example.com/v1", "model": "test"})
    async def unpublish_then_stream(*_args):
        with database() as db:
            db.execute("UPDATE library_books SET status='draft' WHERE id='revoked-stream'")
        yield "已下架文件的条款 [D1C1]"
    monkeypatch.setattr(main, "stream_library_book_chat", unpublish_then_stream)
    with TestClient(app) as client:
        owner = client.post("/api/v1/auth/development-login", json={"display_name": "撤权测试"}).json()["user_id"]
        with database() as db:
            seed_book(db, "revoked-stream", owner)
        response = client.post("/api/v1/library/books/revoked-stream/chat/stream", json={"message": "要求？"})
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
        assert not any(event["type"] in {"delta", "done"} for event in events)
        assert events[-1]["type"] == "error"
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM library_book_chat_messages").fetchone()[0] == 0
