"""Bounded, complete model output for precomputed library summaries."""

import asyncio
import json

import httpx
import pytest

from server.app import main
from server.app.library_analysis import ModelSession, AnalysisSettings, init_schema


CONFIG = {"api_key": "test", "base_url": "https://example.com/v1", "model": "deepseek-flash"}


@pytest.fixture(autouse=True)
def summary_database(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "requests.db")
    with main.database() as db:
        db.execute("CREATE TABLE library_books(id TEXT PRIMARY KEY)")
        init_schema(db)


async def summary_request(content, config):
    return await ModelSession(main.database, config, AnalysisSettings()).complete(
        [{"role": "user", "content": content}], output_tokens=2000)


def mock_summary_client(monkeypatch, respond):
    original_client = httpx.AsyncClient
    transport = httpx.MockTransport(respond)
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kwargs: original_client(transport=transport, **kwargs))


def test_deepseek_long_summary_returns_complete_answer_without_reasoning_budget(monkeypatch, tmp_path):
    requests = []

    def respond(request):
        payload = json.loads(request.content)
        requests.append(payload)
        if payload.get("thinking") != {"type": "disabled"}:
            return httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {
                "content": "", "reasoning_content": "推理" * 1000}}]})
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
            "content": "适用范围与核心要求的完整总结。"}}]})

    mock_summary_client(monkeypatch, respond)
    answer = asyncio.run(summary_request("法规正文" * 6000, CONFIG))

    assert answer == "适用范围与核心要求的完整总结。"
    assert requests[0]["thinking"] == {"type": "disabled"}
    assert requests[0]["max_tokens"] <= 2000


def test_summary_rejects_truncated_content(monkeypatch, tmp_path):
    mock_summary_client(monkeypatch, lambda _request: httpx.Response(200, json={"choices": [{
        "finish_reason": "length", "message": {"content": "尚未写完的总结"}}]}))

    with pytest.raises(main.HTTPException) as failure:
        asyncio.run(summary_request("法规正文" * 6000, CONFIG))

    assert failure.value.status_code == 502


def test_summary_keeps_deepseek_option_off_generic_models(monkeypatch, tmp_path):
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
            "content": "完整总结"}}]})

    mock_summary_client(monkeypatch, respond)
    config = {**CONFIG, "model": "other-compatible-model"}
    assert asyncio.run(summary_request("法规正文" * 100, config)) == "完整总结"
    assert "thinking" not in requests[0]
