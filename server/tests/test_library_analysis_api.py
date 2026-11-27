import json
import re
import time
import zipfile
from xml.sax.saxutils import escape

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import main


@pytest.fixture
def app_setup(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "library.db")
    monkeypatch.setattr(main, "LIBRARY_BOOK_UPLOAD_DIRECTORY", tmp_path / "books")
    monkeypatch.setattr(main, "LIBRARY_SUMMARY_WORKER_ENABLED", False)
    monkeypatch.setattr(main, "ai_configuration", lambda: {"api_key": "test-key", "base_url": "https://example.com/v1", "model": "deepseek-flash"})
    original = httpx.AsyncClient
    requests = []

    def respond(request):
        payload = json.loads(request.content)
        requests.append(payload)
        if "检索规划" in payload["messages"][0]["content"]:
            answer = json.dumps({"coverage": "focused", "queries": ["特殊期限"], "dimensions": ["期限"]})
        elif "结构化证据" in payload["messages"][0]["content"]:
            items = json.loads(payload["messages"][1]["content"].split("：", 1)[1])
            answer = json.dumps({"findings": [{"text": "法规要求", "evidence_id": item["spans"][0]["id"]} for item in items]}, ensure_ascii=False)
        else:
            text = json.dumps(payload["messages"][1:], ensure_ascii=False)
            ids = list(dict.fromkeys(re.findall(r"D\d+C\d+", text)))
            answer = "法规明确特殊期限为七日。" + " ".join(f"[{value}]" for value in ids)
        if payload.get("stream"):
            return httpx.Response(200, text="data: " + json.dumps({"choices": [{"delta": {"content": answer}}]}, ensure_ascii=False) + "\n\ndata: [DONE]\n\n")
        return httpx.Response(200, json={"choices": [{"message": {"content": answer}, "finish_reason": "stop"}]})

    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
    with TestClient(main.app) as client:
        owner = client.post("/api/v1/auth/development-login", json={"display_name": "全文管理员"}).json()["user_id"]
        with main.database() as db:
            db.execute("UPDATE users SET role='system_admin' WHERE id=?", (owner,))
        yield client, owner, requests


def seed_long_book(owner, book_id):
    path = main.LIBRARY_BOOK_UPLOAD_DIRECTORY / f"{book_id}.docx"
    path.parent.mkdir(parents=True, exist_ok=True)
    paragraphs = ["一般要求。" * 250 for _ in range(32)] + ["第三十三条 特殊期限为七日，适用紧急报告。"]
    xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + ''.join(f'<w:p><w:r><w:t>{escape(p)}</w:t></w:r></w:p>' for p in paragraphs) + '</w:body></w:document>'
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("word/document.xml", xml)
        archive.writestr("[Content_Types].xml", "<Types/>")
    with main.database() as db:
        db.execute("""INSERT INTO library_books(id,title,original_filename,stored_filename,content_type,size,status,created_by,created_at)
            VALUES(?,?,?,?,?,?,'published',?,?)""", (book_id, book_id, path.name, path.name,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document", path.stat().st_size, owner, int(time.time())))


def test_shared_summary_covers_tail_and_persists_provenance(app_setup):
    client, owner, requests = app_setup
    seed_long_book(owner, "full")
    assert main.seed_missing_library_summary_jobs() == 1
    assert main.asyncio.run(main.process_next_library_summary_job())
    result = client.get("/api/v1/library/books/full/summary").json()
    assert result["status"] == "ready", result
    assert result["sources"]
    assert result["coverage"][0]["used_chunks"] == result["coverage"][0]["total_chunks"]
    assert "特殊期限为七日" in json.dumps(requests, ensure_ascii=False)
    count = len(requests)
    assert client.post("/api/v1/admin/library/books/full/unpublish").status_code == 200
    assert client.get("/api/v1/library/books/full/summary").status_code == 404
    assert client.post("/api/v1/admin/library/books/full/publish").status_code == 200
    assert not main.asyncio.run(main.process_next_library_summary_job())
    assert len(requests) == count


def test_comparison_stream_retrieves_each_tail_and_hides_withdrawn_sources(app_setup, monkeypatch):
    client, owner, requests = app_setup
    monkeypatch.setenv("LIBRARY_AI_INPUT_TOKENS", "16000")
    for book in ("first", "second"):
        seed_long_book(owner, book)
    response = client.post("/api/v1/library/books/first/chat/stream", json={"message": "特殊期限有什么差别？", "related_book_ids": ["second"]})
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    assert events[-1]["type"] == "done", events
    result = events[-1]
    assert {s["book_id"] for s in result["sources"]} == {"first", "second"}
    assert all(c["mode"] == "retrieval" for c in result["coverage"])
    assert all("特殊期限" in s["excerpt"] for s in result["sources"])
    assert client.get("/api/v1/library/books/first/chat").json()["messages"][-1]["sources"] == result["sources"]
    source = result["sources"][-1]
    url = f"/api/v1/library/books/{source['book_id']}/sources/{source['ordinal']}?version={source['version']}"
    assert client.get(url).status_code == 200
    assert client.post("/api/v1/admin/library/books/second/unpublish").status_code == 200
    assert client.get(url).status_code == 404
    assert client.get("/api/v1/library/books/first/chat").json()["messages"] == []


def test_long_analysis_remains_active_past_old_ninety_second_expiry(app_setup):
    _client, owner, _requests = app_setup
    request_id = main.reserve_assistant_request(owner, 100, ttl=600)
    with main.database() as db:
        db.execute("UPDATE assistant_requests SET created_at=created_at-100 WHERE id=?", (request_id,))
    with pytest.raises(main.HTTPException) as error:
        main.reserve_assistant_request(owner, 100)
    assert error.value.status_code == 429
