"""Recovered full-text features remain compatible with durable AI jobs."""
import asyncio
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from server.app import main
from server.app.library_analysis import AnalysisResult, PreparedAnalysis


@pytest.fixture
def clients(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "jobs.db")
    monkeypatch.setattr(main, "LIBRARY_BOOK_UPLOAD_DIRECTORY", tmp_path)
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test-secret", "base_url": "https://example.invalid/v1", "model": "test"})

    async def summary(book, config, prompt=""):
        return AnalysisResult(f"完整总结：{book['id']} {prompt}", [{"book_id": book["id"], "locator": "第100页"}], [{"book_id": book["id"], "chunks": 100}], "全部正文")

    monkeypatch.setattr(main, "generate_library_summary", summary)
    with TestClient(main.app) as admin, TestClient(main.app) as learner:
        admin_id = admin.post("/api/v1/auth/development-login", json={"display_name": "管理员"}).json()["user_id"]
        learner_id = learner.post("/api/v1/auth/development-login", json={"display_name": "学员"}).json()["user_id"]
        with main.database() as db:
            db.execute("UPDATE users SET role='system_admin' WHERE id=?", (admin_id,))
            for book_id in ("first", "second", "third"):
                (tmp_path / f"{book_id}.pdf").write_bytes(f"%PDF fake {book_id}".encode())
                db.execute("""INSERT INTO library_books(id,title,original_filename,stored_filename,content_type,size,status,created_by,created_at)
                  VALUES(?,?,?,?,?,1000,'published',?,1)""", (book_id, book_id, f"{book_id}.pdf", f"{book_id}.pdf", "application/pdf", admin_id))
            db.execute("""INSERT INTO library_book_summaries(book_id,configuration_hash,summary,source_scope,created_at,sources_json,coverage_json)
              VALUES('first','legacy','上午全文总结','全部正文',1,'[{"locator":"第100页"}]','[{"chunks":100}]')""")
        yield admin, learner, admin_id, learner_id


def create_summary(client, book="first", key="summary-request"):
    response = client.post(f"/api/v1/library/books/{book}/summary-jobs", json={"idempotency_key": key})
    assert response.status_code == 202, response.text
    return response.json()["job_id"]


def run_job():
    assert asyncio.run(main.process_next_ai_job()) is True


def test_schema_and_original_summary_survive_and_new_jobs_are_shared(clients):
    admin, learner, _, _ = clients
    before = learner.get("/api/v1/library/books/first/summary").json()
    main.init_database()
    assert learner.get("/api/v1/library/books/first/summary").json() == before
    job_id = create_summary(admin)
    assert create_summary(learner, key="other-summary-request") == job_id
    assert learner.get(f"/api/v1/ai-jobs/{job_id}").status_code == 200
    run_job()
    assert learner.get(f"/api/v1/ai-jobs/{job_id}").json()["status"] == "succeeded"
    assert learner.get("/api/v1/library/books/first/ai-summary").json()["summary"]["content"].startswith("完整总结")
    assert learner.get("/api/v1/library/books/first/summary").json() == before
    assert create_summary(admin) == job_id
    assert asyncio.run(main.process_next_ai_job()) is False


def test_private_summary_remains_private_and_preserves_evidence(clients):
    admin, learner, _, _ = clients
    # Existing summaries use the recovered schema; no new generation is needed.
    response = learner.post("/api/v1/library/books/first/summary-jobs/private", json={"idempotency_key": "private-request", "supplemental_information": "关注执行步骤"})
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    assert admin.get(f"/api/v1/ai-jobs/{job_id}").status_code == 404
    run_job()
    private = learner.get("/api/v1/library/books/first/summary").json()
    assert private["is_custom"] and private["prompt"] == "关注执行步骤"
    assert private["coverage"][0]["chunks"] == 100
    assert admin.get("/api/v1/library/books/first/summary").json()["summary"] == "上午全文总结"
    listed = learner.get("/api/v1/ai-jobs?book_id=first").json()["items"]
    assert listed[0]["id"] == job_id and listed[0]["status"] == "succeeded"
    assert learner.delete("/api/v1/library/books/first/summary/custom").json()["summary"] == "上午全文总结"


def test_idempotency_key_cannot_be_reused_for_another_book(clients):
    admin, _, _, _ = clients
    create_summary(admin)
    response = admin.post("/api/v1/library/books/second/summary-jobs", json={"idempotency_key": "summary-request"})
    assert response.status_code == 409
    with main.database() as db:
        assert db.execute("SELECT COUNT(*) FROM ai_jobs").fetchone()[0] == 1


def test_batch_retains_reused_jobs_and_processes_in_order(clients):
    admin, learner, _, _ = clients
    shared_job = create_summary(learner)
    created = admin.post("/api/v1/admin/library/summary-batches", json={"book_ids": ["first", "second", "third"]})
    assert created.status_code == 202, created.text
    batch = created.json()
    assert batch["items"][0]["job_id"] == shared_job
    endpoint = f"/api/v1/admin/library/summary-batches/{batch['id']}"
    assert len(admin.get(endpoint).json()["items"]) == 3
    assert learner.get(endpoint).status_code == 403
    run_job()
    assert [row["status"] for row in admin.get(endpoint).json()["items"]] == ["succeeded", "queued", "queued"]
    run_job()
    assert [row["status"] for row in admin.get(endpoint).json()["items"]] == ["succeeded", "succeeded", "queued"]
    assert admin.get("/api/v1/admin/library/summary-batches").json()["items"][0]["id"] == batch["id"]


def test_reversed_overlapping_batches_do_not_deadlock(clients):
    admin, _, _, _ = clients
    for ids in (["first", "second"], ["second", "first"]):
        assert admin.post("/api/v1/admin/library/summary-batches", json={"book_ids": ids}).status_code == 202
    run_job()
    run_job()
    assert asyncio.run(main.process_next_ai_job()) is False
    with main.database() as db:
        assert db.execute("SELECT COUNT(*) FROM ai_jobs WHERE status='succeeded'").fetchone()[0] == 2


def test_cancelled_job_does_not_write_a_late_result(clients, monkeypatch):
    admin, learner, _, _ = clients
    job_id = create_summary(admin)
    assert learner.post(f"/api/v1/ai-jobs/{job_id}/cancel").status_code == 404

    async def late_summary(book, config, prompt=""):
        assert admin.post(f"/api/v1/ai-jobs/{job_id}/cancel").json()["status"] == "cancelled"
        return AnalysisResult("迟到的结果", [], [], "全部正文")

    monkeypatch.setattr(main, "generate_library_summary", late_summary)
    run_job()
    assert admin.get(f"/api/v1/ai-jobs/{job_id}").json()["status"] == "cancelled"
    assert admin.get("/api/v1/library/books/first/ai-summary").json()["summary"] is None


def test_changed_file_and_expired_lease_cannot_publish(clients, tmp_path):
    admin, _, _, _ = clients
    job_id = create_summary(admin)
    (tmp_path / "first.pdf").write_bytes(b"changed")
    run_job()
    assert admin.get(f"/api/v1/ai-jobs/{job_id}").json()["status"] == "cancelled"
    other = create_summary(admin, book="second", key="second-request")
    with main.database() as db:
        db.execute("UPDATE ai_jobs SET status='running',lease_until=1,lease_token='expired' WHERE id=?", (other,))
    assert asyncio.run(main.process_next_ai_job()) is False
    assert admin.get(f"/api/v1/ai-jobs/{other}").json()["error_code"] == "lease_expired"


def test_conversation_jobs_preserve_questions_across_reload_without_network(clients):
    _, learner, _, _ = clients
    conversation = learner.post("/api/v1/conversations", json={}).json()["id"]
    endpoint = f"/api/v1/conversations/{conversation}/message-jobs"
    payload = {"idempotency_key": "question-request", "content": "未收录问题"}
    job = learner.post(endpoint, json=payload).json()
    assert learner.post(endpoint, json=payload).json()["job_id"] == job["job_id"]
    assert len(learner.get(f"/api/v1/conversations/{conversation}").json()["messages"]) == 1
    assert learner.get(f"/api/v1/ai-jobs?conversation_id={conversation}").json()["items"][0]["input"]["question"] == "未收录问题"
    run_job()
    assert learner.get(f"/api/v1/ai-jobs/{job['job_id']}").json()["status"] == "succeeded"
    assert len(learner.get(f"/api/v1/conversations/{conversation}").json()["messages"]) == 2


def test_durable_multifile_chat_keeps_original_history_and_evidence(clients, monkeypatch):
    _, learner, _, _ = clients
    observed = []

    async def prepare(context, engine):
        observed.append([row["id"] for row in context.selected])
        return PreparedAnalysis([], {"D1C1": {"book_id": "first", "locator": "第100页"}}, [{"book_id": "first", "chunks": 100}], "全部正文")

    async def complete(*args):
        return "核实结果 [D1C1]"

    monkeypatch.setattr(main, "library_book_chat_prompt", prepare)
    monkeypatch.setattr(main, "complete_library_book_chat", complete)
    payload = {"idempotency_key": "book-chat-request", "message": "比较两个文件", "related_book_ids": ["second"]}
    endpoint = "/api/v1/library/books/first/chat/jobs"
    response = learner.post(endpoint, json=payload)
    assert response.status_code == 202, response.text
    job_id = response.json()["job_id"]
    assert learner.post(endpoint, json=payload).json()["job_id"] == job_id
    assert len(learner.get("/api/v1/library/books/first/chat").json()["messages"]) == 1
    run_job()
    assert observed == [["first", "second"]]
    result = learner.get(f"/api/v1/ai-jobs/{job_id}").json()
    assert result["status"] == "succeeded", result
    history = learner.get("/api/v1/library/books/first/chat").json()["messages"]
    assert len(history) == 2 and history[-1]["sources"][0]["locator"] == "第100页"
    assert result["result"]["question_id"] == history[0]["id"]
    assert result["result"]["id"] == history[-1]["id"]
    with main.database() as db:
        db.execute("UPDATE library_books SET status='withdrawn' WHERE id='second'")
    assert learner.get(f"/api/v1/ai-jobs/{job_id}").status_code == 404
    assert learner.get("/api/v1/ai-jobs?book_id=first").json()["items"] == []
    assert learner.get("/api/v1/library/books/first/chat").json()["messages"] == []


def test_queued_conversation_followup_includes_previous_answer(clients, monkeypatch):
    from server.app import ai_jobs
    _, learner, _, _ = clients
    observed = []
    monkeypatch.setattr(ai_jobs, "regulation_sources", lambda *args: [{"document_id": "reg", "version_id": "v1", "version": 1,
        "title": "法规", "source_url": "https://example.invalid", "document_no": "GCP", "body": "正文"}])

    async def complete(self, messages):
        observed.append(messages)
        return "上一轮回答"

    monkeypatch.setattr(main.ModelSession, "complete", complete)
    conversation = learner.post("/api/v1/conversations", json={}).json()["id"]
    for number in (1, 2):
        assert learner.post(f"/api/v1/conversations/{conversation}/message-jobs", json={"idempotency_key": f"question-{number}", "content": f"问题{number}"}).status_code == 202
    run_job()
    run_job()
    assert {"role": "assistant", "content": "上一轮回答"} in observed[1]
    assert {"role": "user", "content": "问题2"} not in observed[0]


def test_busy_owner_stays_queued_until_existing_request_finishes(clients):
    _, learner, _, learner_id = clients
    response = learner.post("/api/v1/library/books/first/summary-jobs/private", json={"idempotency_key": "private-request", "supplemental_information": "执行步骤"})
    job_id = response.json()["job_id"]
    request_id = main.reserve_assistant_request(learner_id, 10)
    assert asyncio.run(main.process_next_ai_job()) is False
    assert learner.get(f"/api/v1/ai-jobs/{job_id}").json()["status"] == "queued"
    main.fail_library_book_chat_request(request_id)
    run_job()
    assert learner.get(f"/api/v1/ai-jobs/{job_id}").json()["status"] == "succeeded"


def test_existing_afternoon_job_tables_coexist_with_morning_summary_schema(monkeypatch, tmp_path):
    path = tmp_path / "mixed.db"
    monkeypatch.setattr(main, "DB_PATH", path)
    with sqlite3.connect(path) as db:
        # The durable-job and batch columns already created by 5b3abe5.
        db.executescript("""
          CREATE TABLE ai_jobs (
            id TEXT PRIMARY KEY,kind TEXT NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id),
            book_id TEXT REFERENCES library_books(id),conversation_id TEXT REFERENCES conversations(id),
            batch_id TEXT,batch_position INTEGER,source_fingerprint TEXT,idempotency_key TEXT NOT NULL,
            payload_json TEXT NOT NULL DEFAULT '{}',status TEXT NOT NULL DEFAULT 'queued',attempts INTEGER NOT NULL DEFAULT 0,
            lease_token TEXT,lease_until INTEGER,error_code TEXT,result_json TEXT,
            created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,completed_at INTEGER,
            UNIQUE(owner_id,kind,idempotency_key));
          CREATE TABLE library_summary_batches (id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL);
          CREATE TABLE library_book_summaries (book_id TEXT PRIMARY KEY,configuration_hash TEXT NOT NULL,summary TEXT NOT NULL,
            source_scope TEXT NOT NULL,created_at INTEGER NOT NULL,sources_json TEXT NOT NULL DEFAULT '[]',coverage_json TEXT NOT NULL DEFAULT '[]');
          INSERT INTO library_book_summaries VALUES('retained','config','保留上午的全文总结','全部正文',1,'[]','[]');
        """)
    main.init_database()
    main.init_database()
    with main.database() as db:
        assert db.execute("SELECT summary FROM library_book_summaries WHERE book_id='retained'").fetchone()[0] == "保留上午的全文总结"
        assert "content" not in {row["name"] for row in db.execute("PRAGMA table_info(library_book_summaries)")}
        assert "content" in {row["name"] for row in db.execute("PRAGMA table_info(library_ai_book_summaries)")}
    assert asyncio.run(main.process_next_ai_job()) is False
