"""Full coverage, evidence selection and bounded model work."""
import asyncio
import json
import re
import sqlite3
from contextlib import contextmanager
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException

from server.app import library_analysis as analysis


CONFIG = {"api_key": "test-key", "base_url": "https://example.com/v1", "model": "deepseek-flash"}


@pytest.fixture
def database(tmp_path):
    path = tmp_path / "analysis.db"

    @contextmanager
    def connect():
        db = sqlite3.connect(path)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        finally:
            db.close()

    with connect() as db:
        db.execute("CREATE TABLE library_books(id TEXT PRIMARY KEY,status TEXT DEFAULT 'published',deleted_at INTEGER)")
        db.executemany("INSERT INTO library_books(id) VALUES(?)", [("a",), ("b",)])
        db.execute("CREATE TABLE library_document_sources(book_id TEXT PRIMARY KEY,fingerprint TEXT)")
        db.executemany("INSERT INTO library_document_sources VALUES(?,?)", [("a", "f" * 64), ("b", "f" * 64)])
        analysis.init_schema(db)
    return connect


class Store:
    def __init__(self, count=1, width=100, books=("a",)):
        self.chunks = {book: [SimpleNamespace(book_id=book, ordinal=i + 1,
            text=(f"第{i + 1}条要求" + "正文" * width + ("尾部特殊期限七日" if i == count - 1 else "")),
            heading=f"第{i + 1}条", page_start=i + 1, page_end=i + 1,
            token_count=0) for i in range(count)] for book in books}
        for values in self.chunks.values():
            for chunk in values:
                chunk.token_count = analysis.estimate_tokens(chunk.text)
        self.searched = []

    async def ensure(self, book):
        chunks = self.chunks[book["id"]]
        return SimpleNamespace(book_id=book["id"], fingerprint="f" * 64, chunk_count=len(chunks),
            token_count=sum(c.token_count for c in chunks), page_count=len(chunks),
            source_scope="全部可提取正文", warnings=[])

    def get_chunks(self, book_id, *, offset=0, limit=200):
        return self.chunks[book_id][offset:offset + limit]

    def search(self, book_id, queries, *, limit=12):
        self.searched.append(book_id)
        return self.chunks[book_id][-1:]


def model(monkeypatch, *, planner="focused", bad_citation=False, truncate=False, empty_document=None):
    calls = []
    original = httpx.AsyncClient

    def respond(request):
        payload = json.loads(request.content)
        calls.append(payload)
        raw = json.dumps(payload["messages"][1:], ensure_ascii=False)
        if "检索规划" in payload["messages"][0]["content"]:
            content = json.dumps({"coverage": planner, "queries": ["特殊期限"], "dimensions": ["时限"]})
        elif "结构化证据" in payload["messages"][0]["content"]:
            items = json.loads(payload["messages"][1]["content"].split("：", 1)[1])
            findings = [{"text": "保留条款要求", "evidence_id": item["spans"][0]["id"]} for item in items
                        if not empty_document or not (item.get("id") or item["source"]["id"]).startswith(empty_document)]
            if bad_citation:
                findings[0]["evidence_id"] = "E999999"
            if "最多3项关键主题" in payload["messages"][0]["content"]:
                findings = findings[:3]
            content = json.dumps({"findings": findings}, ensure_ascii=False)
        else:
            ids = list(dict.fromkeys(re.findall(r"D\d+C\d+", raw)))
            content = "期限要求见原文。" + " ".join(f"[{item}]" for item in ids)
            if bad_citation:
                content += "[D99C999]"
        return httpx.Response(200, json={"choices": [{"finish_reason": "length" if truncate else "stop", "message": {"content": content}}]})

    monkeypatch.setattr(analysis.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
    return calls


def settings(**values):
    return analysis.AnalysisSettings(**{"input_tokens": 12_000, "context_tokens": 20_000, **values})


def test_direct_summary_includes_tail_and_citations(database, monkeypatch):
    calls = model(monkeypatch)
    store = Store(count=35, width=2)
    engine = analysis.LibraryAnalysis(store, database, CONFIG, settings())
    result = asyncio.run(engine.summarize({"id": "a", "title": "测试法规"}))
    assert "尾部特殊期限七日" in json.dumps(calls[0]["messages"], ensure_ascii=False)
    assert result.coverage[0]["used_chunks"] == 35
    assert result.coverage[0]["total_chunks"] == 35
    assert result.sources[-1]["page_start"] == 35
    assert calls[0]["thinking"] == {"type": "disabled"}


def test_hierarchical_summary_visits_every_chunk_and_reuses_notes(database, monkeypatch):
    calls = model(monkeypatch)
    store = Store(count=14, width=350)
    engine = analysis.LibraryAnalysis(store, database, CONFIG, settings())
    first = asyncio.run(engine.summarize({"id": "a", "title": "长法规"}))
    count = len(calls)
    assert count > 2
    sent = "\n".join(json.dumps(call["messages"], ensure_ascii=False) for call in calls)
    assert all(f"第{i}条要求" in sent for i in range(1, 15))
    assert first.coverage[0]["used_chunks"] == 14
    second = asyncio.run(analysis.LibraryAnalysis(store, database, CONFIG, settings()).summarize({"id": "a", "title": "长法规"}))
    assert second.sources
    assert len(calls) - count < count
    assert all(analysis.messages_tokens(call["messages"]) <= 12_000 for call in calls)


def test_focused_comparison_searches_each_document_tail(database, monkeypatch):
    calls = model(monkeypatch)
    store = Store(count=30, width=250, books=("a", "b"))
    engine = analysis.LibraryAnalysis(store, database, CONFIG, settings())
    prepared = asyncio.run(engine.prepare_chat([{"id": b, "title": b} for b in ("a", "b")], "特殊期限有什么不同？", []))
    assert store.searched == ["a", "b"]
    assert all(item["mode"] == "retrieval" for item in prepared.coverage)
    assert {item["book_id"] for item in prepared.sources.values()} == {"a", "b"}
    assert "尾部特殊期限七日" in json.dumps(calls, ensure_ascii=False)
    assert all(item["page_start"] == 30 for item in prepared.sources.values())


def test_full_comparison_covers_every_file_without_retrieval(database, monkeypatch):
    calls = model(monkeypatch, planner="full")
    store = Store(count=8, width=300, books=("a", "b"))
    prepared = asyncio.run(analysis.LibraryAnalysis(store, database, CONFIG, settings()).prepare_chat(
        [{"id": b, "title": b} for b in ("a", "b")], "全面比较两份法规", []))
    assert store.searched == []
    assert [c["used_chunks"] for c in prepared.coverage] == [8, 8]
    assert all(c["mode"] == "full" for c in prepared.coverage)
    assert len(calls) > 2
    raw = prepared.messages[1]["content"]
    assert '"title": "a"' in raw and '"title": "b"' in raw
    assert "version" in raw and "page_start" in raw


def test_unknown_citation_is_rejected(database, monkeypatch):
    model(monkeypatch, bad_citation=True)
    with pytest.raises(HTTPException) as error:
        asyncio.run(analysis.LibraryAnalysis(Store(), database, CONFIG, settings()).summarize({"id": "a", "title": "法规"}))
    assert error.value.status_code == 502


def test_truncated_model_output_is_not_accepted(database, monkeypatch):
    model(monkeypatch, truncate=True)
    with pytest.raises(HTTPException) as error:
        asyncio.run(analysis.LibraryAnalysis(Store(), database, CONFIG, settings()).summarize({"id": "a", "title": "法规"}))
    assert error.value.status_code == 502
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_model_calls").fetchone()[0] == 0


def test_task_budget_stops_calls_before_partial_summary(database, monkeypatch):
    calls = model(monkeypatch)
    with pytest.raises(HTTPException) as error:
        asyncio.run(analysis.LibraryAnalysis(Store(count=20, width=500), database, CONFIG,
            settings(max_calls=1)).summarize({"id": "a", "title": "很长法规"}))
    assert error.value.status_code == 422
    assert len(calls) <= 1


def test_context_error_is_permanent_and_redacted(database, monkeypatch):
    original = httpx.AsyncClient
    monkeypatch.setattr(analysis.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(
        lambda _: httpx.Response(400, json={"error": "maximum context length test-key"})), **kw))
    with pytest.raises(HTTPException) as error:
        asyncio.run(analysis.LibraryAnalysis(Store(), database, CONFIG, settings()).summarize({"id": "a", "title": "法规"}))
    assert error.value.status_code == 422
    assert "test-key" not in str(error.value.detail)


def test_model_concurrency_is_shared_and_cancellation_releases_leases(database, monkeypatch):
    original = httpx.AsyncClient

    async def run():
        started = asyncio.Event()
        hold = asyncio.Event()
        entered = 0

        async def respond(_request):
            nonlocal entered
            entered += 1
            if entered == 2:
                started.set()
            await hold.wait()
            return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": "结果"}}]})

        monkeypatch.setattr(analysis.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
        messages = [{"role": "user", "content": "问题"}]
        tasks = [asyncio.create_task(analysis.ModelSession(database, CONFIG, settings()).complete(messages)) for _ in range(2)]
        await asyncio.wait_for(started.wait(), 3)
        with pytest.raises(HTTPException) as error:
            await analysis.ModelSession(database, CONFIG, settings()).complete(messages)
        assert error.value.status_code == 503
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM library_model_calls").fetchone()[0] == 0
        hold.set()
        assert await analysis.ModelSession(database, CONFIG, settings()).complete(messages) == "结果"

    asyncio.run(run())


def test_empty_evidence_cannot_authorize_an_unreferenced_claim():
    prepared = analysis.PreparedAnalysis([], {}, [], "检索未命中")
    with pytest.raises(HTTPException):
        analysis.finish_analysis(prepared, "该法规要求七天内报告。")
    with pytest.raises(HTTPException):
        analysis.cited_ids("未找到相关依据。该法规要求七天内报告。", {"D1C1": {}})


def test_semantically_empty_document_remains_in_final_comparison(database, monkeypatch):
    model(monkeypatch, empty_document="D2")
    store = Store(count=30, width=250, books=("a", "b"))
    prepared = asyncio.run(analysis.LibraryAnalysis(store, database, CONFIG, settings()).prepare_chat(
        [{"id": "a", "title": "有相关条款"}, {"id": "b", "title": "没有相关证据的文件"}], "特殊期限区别？", []))
    raw = prepared.messages[1]["content"]
    assert "没有相关证据的文件" in raw and '"evidence_status": "not_found"' in raw
    assert "不代表法规不存在相关规定" in raw
    assert {source["book_id"] for source in prepared.sources.values()} == {"a"}
    assert len(prepared.coverage) == 2


def test_empty_document_identity_survives_multiple_reduction_levels(database):
    engine = analysis.LibraryAnalysis(Store(), database, CONFIG, settings(input_tokens=6000))
    sources = {f"D1C{i}": {"id": f"D1C{i}", "book_id": "a", "title": "有证据文件", "version": "f" * 64,
               "heading": f"第{i}条", "page_start": i, "page_end": i} for i in range(1, 33)}
    notes = [{"source": source, "evidence": "事实" * 350, "quote": "原文" * 100} for source in sources.values()]
    groups = []

    async def merge(messages, **kwargs):
        items = json.loads(messages[1]["content"].split("：", 1)[1])
        groups.append(items)
        item = items[0]
        return json.dumps({"findings": [{"text": "合并要求", "evidence_id": item["spans"][0]["id"]}]}, ensure_ascii=False)

    engine.model.complete = merge
    documents = [{"document_id": "D2", "title": "未找到证据文件", "version": "e" * 64,
                  "evidence_status": "not_found", "note": "未找到相关依据，不代表法规不存在相关规定"}]
    messages, result_sources = asyncio.run(engine._reduce(notes, "全面比较", sources, documents=documents))
    assert any(item["evidence"] == "合并要求" for group in groups for item in group)
    assert "未找到证据文件" in messages[1]["content"]
    assert '"evidence_status": "not_found"' in messages[1]["content"]
    assert result_sources and all(source["book_id"] == "a" for source in result_sources.values())


def test_map_cannot_cite_a_chunk_outside_its_batch(database, monkeypatch):
    original = httpx.AsyncClient
    def respond(request):
        payload = json.loads(request.content)
        items = json.loads(payload["messages"][1]["content"].split("：", 1)[1])
        assert all(item.get("id") != "D1C14" for item in items)
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps({"findings": [
            {"text": "错误指向未读尾部", "source_id": "D1C14", "quote": items[0]["spans"][0]["text"][:40]}]}, ensure_ascii=False)}}]})
    monkeypatch.setattr(analysis.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
    with pytest.raises(HTTPException) as error:
        asyncio.run(analysis.LibraryAnalysis(Store(count=14, width=350), database, CONFIG, settings()).summarize({"id": "a", "title": "法规"}))
    assert error.value.status_code == 502
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_analysis_notes").fetchone()[0] == 0


def test_exact_quote_repairs_neighbouring_chunk_id_but_not_another_document():
    group = [{"id": "D1C1", "text": "本办法适用于境内注册。"},
             {"id": "D1C2", "text": "境内发生严重事件应在七日内报告。"}]
    sources = {item["id"]: {"id": item["id"], "book_id": "a", "page_start": index}
               for index, item in enumerate(group, 1)}
    answer = json.dumps({"findings": [{"text": "严重事件报告期限七日", "source_id": "D1C1", "quote": "应在七日内报告"}]}, ensure_ascii=False)
    result = analysis.LibraryAnalysis._findings(answer, group, sources)
    assert result[0]["source"]["id"] == "D1C2" and result[0]["source"]["page_start"] == 2
    sources["D1C2"]["book_id"] = "b"
    with pytest.raises(HTTPException):
        analysis.LibraryAnalysis._findings(answer, group, sources)
    sources["D1C2"]["book_id"] = "a"
    group.append({"id": "D1C3", "text": "应在七日内报告"})
    sources["D1C3"] = {"id": "D1C3", "book_id": "a"}
    with pytest.raises(HTTPException):
        analysis.LibraryAnalysis._findings(answer, group, sources)


def test_explicit_quote_omissions_preserve_verbatim_order():
    original = "申请人应当提交产品风险分析资料。产品检验报告可以是自检报告。符合免评情形的，可以免于提交临床评价资料。"
    assert analysis.quote_matches("申请人应当提交产品风险分析资料。……符合免评情形的，可以免于提交临床评价资料。", original)
    assert not analysis.quote_matches("符合免评情形的，可以免于提交临床评价资料。……申请人应当提交产品风险分析资料。", original)
    assert not analysis.quote_matches("申请人无需提交产品风险分析资料。……符合免评情形的，可以免于提交临床评价资料。", original)
    assert not analysis.quote_matches("申请人……无需", original)


def test_inflight_extraction_cannot_recreate_deleted_document_notes(database, monkeypatch):
    model(monkeypatch)
    engine = analysis.LibraryAnalysis(Store(count=14, width=350), database, CONFIG, settings())
    extract = engine._extract_findings
    async def delete_during_extraction(*args):
        result = await extract(*args)
        with database() as db:
            db.execute("UPDATE library_books SET deleted_at=123 WHERE id='a'")
            db.execute("DELETE FROM library_analysis_notes WHERE book_id='a'")
        return result
    engine._extract_findings = delete_during_extraction
    with pytest.raises(HTTPException) as error:
        asyncio.run(engine.summarize({"id": "a", "title": "处理中删除的法规"}))
    assert error.value.status_code == 409
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_analysis_notes").fetchone()[0] == 0


def test_evidence_correction_is_bounded_and_provider_errors_do_not_retry(database):
    async def run():
        engine = analysis.LibraryAnalysis(Store(), database, CONFIG, settings())
        calls = []
        async def invalid(*_args, **_kwargs):
            calls.append(1)
            return '{"findings":[{"text":"结论","source_id":"D99C1","quote":"不存在"}]}'
        engine.model.complete = invalid
        with pytest.raises(HTTPException):
            await engine._extract_findings([{"id": "D1C1", "text": "明确的原文"}], "问题", {"D1C1": {"book_id": "a"}}, "map")
        assert len(calls) == 2
        calls.clear()
        async def unavailable(*_args, **_kwargs):
            calls.append(1)
            raise HTTPException(504, "服务超时")
        engine.model.complete = unavailable
        with pytest.raises(HTTPException):
            await engine._extract_findings([], "问题", {}, "map")
        assert len(calls) == 1
    asyncio.run(run())


def test_stream_rejects_oversized_unterminated_line_before_reading_more(database, monkeypatch):
    closed = []
    class OversizedStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"data: " + b"x" * 1_000_001
            pytest.fail("must reject the first oversized chunk before waiting for a newline")
        async def aclose(self):
            closed.append(True)
    original = httpx.AsyncClient
    monkeypatch.setattr(analysis.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(
        lambda _: httpx.Response(200, stream=OversizedStream())), **kw))
    async def run():
        with pytest.raises(HTTPException) as error:
            async for _ in analysis.ModelSession(database, CONFIG, settings()).stream([{"role": "user", "content": "问题"}]):
                pass
        assert error.value.status_code == 502
    asyncio.run(run())
    assert closed
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_model_calls").fetchone()[0] == 0


def test_maximum_selection_retrieves_evidence_from_every_long_document(database, monkeypatch):
    calls = model(monkeypatch)
    books = [{"id": f"document-{i}", "title": f"长文档{i}"} for i in range(21)]
    with database() as db:
        db.executemany("INSERT INTO library_books(id) VALUES(?)", [(book["id"],) for book in books])
        db.executemany("INSERT INTO library_document_sources VALUES(?,?)", [(book["id"], "f" * 64) for book in books])
    store = Store(count=30, width=500, books=tuple(book["id"] for book in books))
    prepared = asyncio.run(analysis.LibraryAnalysis(store, database, CONFIG).prepare_chat(books, "特殊期限有什么不同？", []))
    assert store.searched == [book["id"] for book in books]
    assert len(prepared.coverage) == 21 and all(item["used_chunks"] == 1 for item in prepared.coverage)
    assert {source["book_id"] for source in prepared.sources.values()} == {book["id"] for book in books}
    assert len(calls) == 22
    assert all(analysis.messages_tokens(call["messages"]) <= 96_000 for call in calls)
