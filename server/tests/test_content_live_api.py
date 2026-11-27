"""Minimal regression coverage for content publication and external-live rules.

Run with: APP_DATABASE_PATH=/tmp/regulatory-test.db pytest server/tests/test_content_live_api.py
"""
import os
import tempfile
import json
import time
import uuid
import asyncio
from io import BytesIO
from datetime import datetime, timezone

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-content-live-test.db"))

from fastapi.testclient import TestClient
from fastapi import HTTPException
import pytest
from pydantic import ValidationError

from server.app.main import CourseVersionDraft, app, database, dispatch_due_live_reminders, generate_complete_question_batch


def as_training_admin(client: TestClient) -> None:
    response = client.post("/api/v1/auth/development-login", json={"display_name": "内容管理员"})
    assert response.status_code == 200
    with database() as db:
        db.execute("UPDATE users SET role='training_admin' WHERE id=?", (response.json()["user_id"],))


def test_badge_progress_is_private_and_uses_server_aggregates(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "badge-progress.db")
    with TestClient(app) as client:
        login = client.post("/api/v1/auth/development-login", json={"display_name": "勋章学员"})
        user_id = login.json()["user_id"]
        base = 1_700_000_000
        with database() as db:
            for index, created_at in enumerate((base, base + 86_400, base + 172_800)):
                db.execute("""INSERT INTO learning_events(event_id,user_id,course_id,media_from_ms,media_to_ms,elapsed_ms,created_at)
                  VALUES(?,?,?,?,?,?,?)""", (f"badge-event-{index}", user_id, "clinical-gcp", 0, 200_000, 200_000, created_at))
            for index in range(10):
                attempt_id = f"badge-attempt-{index}"
                db.execute("INSERT INTO attempts(id,user_id,quest_id,status,created_at,submitted_at) VALUES(?,?,?,?,?,?)", (attempt_id, user_id, "consent-basics", "submitted", base, base))
                db.execute("INSERT INTO attempt_responses(attempt_id,question_id,answer_json,updated_at) VALUES(?,?,?,?)", (attempt_id, "consent-q1", '["b"]', base))
        result = client.get("/api/v1/me/badge-progress")
        assert result.status_code == 200
        assert result.headers["cache-control"] == "private, no-store"
        assert result.json()["firstLoginAt"] > 0
        assert result.json() | {"firstLoginAt": 0} == {"firstLoginAt": 0, "loginDays": 1, "learningDays": 3,
                                                           "answerCount": 10, "watchedMs": 600_000, "readingMs": 0}


def test_generation_retries_once_and_accepts_only_one_complete_ten_question_batch(monkeypatch) -> None:
    def response(count: int) -> str:
        questions = [{
            "stem": f"第 {index} 题", "options": [
                {"id": "a", "text": "甲"}, {"id": "b", "text": "乙"},
                {"id": "c", "text": "丙"}, {"id": "d", "text": "丁"},
            ], "answer": ["a"], "explanation": "依据资料。",
            "hints": ["提示一", "提示二", "提示三"], "source_locator": f"第 {index} 节",
        } for index in range(1, count + 1)]
        return json.dumps({"questions": questions}, ensure_ascii=False)

    responses = iter([response(9), response(10)])
    calls = 0

    async def completion(*_args, **_kwargs) -> str:
        nonlocal calls
        calls += 1
        return next(responses)

    monkeypatch.setattr("server.app.main.ai_question_completion", completion)
    drafts = asyncio.run(generate_complete_question_batch("出题", None, "source.docx", "测试资料", "quest-1"))
    assert calls == 2
    assert len(drafts) == 10
    assert all(draft.quest_id == "quest-1" for draft in drafts)


def test_generation_rejects_two_incomplete_batches_without_a_partial_result(monkeypatch) -> None:
    incomplete = json.dumps({"questions": []})
    calls = 0

    async def completion(*_args, **_kwargs) -> str:
        nonlocal calls
        calls += 1
        return incomplete

    monkeypatch.setattr("server.app.main.ai_question_completion", completion)
    with pytest.raises(HTTPException, match="连续两次未一次返回完整"):
        asyncio.run(generate_complete_question_batch("出题", None, "source.docx", "测试资料", "quest-1"))
    assert calls == 2


def test_direct_checkpoint_groups_and_ungraded_text(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "checkpoint.db")
    with TestClient(app) as client:
        as_training_admin(client)
        version_id = "course-version-clinical-gcp-v1"
        with database() as db:
            db.execute("UPDATE course_versions SET status='draft',media_url='https://example.org/v.mp4' WHERE id=?", (version_id,))
        base = f"/api/v1/admin/course-versions/{version_id}"
        choice = {"media_at_ms": 0, "type": "single", "stem": "选择", "options": [{"id": "a", "text": "甲"}, {"id": "b", "text": "乙"}], "answer": ["a"]}
        first = client.post(base + "/checkpoint-questions", json=choice)
        assert first.status_code == 201, first.text
        text_question = {"media_at_ms": 0, "type": "text", "stem": "说明原因", "answer": ["参考说明"]}
        second = client.post(base + "/checkpoint-questions", json=text_question)
        assert second.status_code == 201, second.text
        assert [first.json()["position"], second.json()["position"]] == [1, 2]
        second_id = second.json()["id"]
        edit = client.patch(f"/api/v1/admin/checkpoint-questions/{second_id}", json={**text_question, "stem": "修改后的说明"})
        assert edit.status_code == 200 and edit.json()["position"] == 2
        for bad in ({**choice, "stem": " "}, {**choice, "answer": ["a", "b"]}, {**choice, "options": [{"id": "a", "text": " "}, {"id": "b", "text": "乙"}]}, {**text_question, "answer": [" "]}):
            assert client.post(base + "/checkpoint-questions", json=bad).status_code == 422
        assert client.post(base + "/publish").status_code == 200
        assert client.post(base + "/checkpoint-questions", json=choice).status_code == 409
        with TestClient(app) as learner:
            learner.post("/api/v1/auth/development-login", json={"display_name": "简答学员"})
            assert learner.post(base + "/checkpoint-questions", json=choice).status_code == 403
            endpoint = f"/api/v1/checkpoints/{second_id}"
            active = learner.post(endpoint + "/activate").json()["checkpoint"]
            assert active["hasHints"] is False
            assert not {"answer", "submittedAnswer", "explanation", "correct"}.intersection(active)
            assert learner.post(endpoint + "/hint", json={"request_id": "no-hints-request"}).json()["exhausted"] is True
            assert learner.post(endpoint + "/answer", json={"answer": [" "]}).status_code == 422
            answered = learner.post(endpoint + "/answer", json={"answer": ["自己的理解"]}).json()["checkpoint"]
            assert answered["correct"] is None and answered["submittedAnswer"] == ["自己的理解"]
            assert answered["answer"] == ["参考说明"]
            listed = learner.get("/api/v1/courses/clinical-gcp/versions/1/checkpoints").json()["checkpoints"]
            assert listed[1]["submittedAnswer"] == ["自己的理解"] and listed[1]["correct"] is None
            assert "answer" not in listed[0]
        assert client.post(base + "/unpublish").status_code == 200
        assert client.delete(base + "/checkpoint-groups/0").status_code == 204
        assert client.get(base + "/checkpoints").json() == []
        with database() as db:
            assert db.execute("SELECT COUNT(*) FROM checkpoint_interactions").fetchone()[0] == 0


def test_atomic_replay_save_legacy_metadata_and_upload_rollback(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "replays.db")
    monkeypatch.setattr("server.app.main.REPLAY_UPLOAD_DIRECTORY", tmp_path / "videos")
    video = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 20
    with TestClient(app) as client:
        as_training_admin(client)
        seed_id = "course-version-clinical-gcp-v1"
        with database() as db:
            db.execute("UPDATE course_versions SET status='draft',subtitles_url='[]',completion_coverage=85 WHERE id=?", (seed_id,))
        with pytest.raises(ValidationError, match="HTTPS"):
            CourseVersionDraft.model_validate({"title": "历史回放", "subtitles_url": "[]"})
        saved = client.patch(f"/api/v1/admin/replays/{seed_id}", data={"title": "历史回放", "speaker": "老师"},
                             files={"video": ("lesson.mp4", video, "video/mp4")})
        assert saved.status_code == 200, saved.text
        assert saved.json()["completion_coverage"] == 85
        assert saved.json()["source_version_ids_json"] == "[]"
        url = saved.json()["media_url"]
        assert client.post(f"/api/v1/admin/course-versions/{seed_id}/publish").status_code == 200
        assert client.get(url).content == video
        with database() as db:
            before = tuple(db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] for table in ("courses", "course_versions", "replay_uploads"))
        bad = client.post("/api/v1/admin/replays", data={"title": "不应保存"}, files={"video": ("bad.mp4", b"invalid", "video/mp4")})
        assert bad.status_code == 422
        with database() as db:
            after = tuple(db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] for table in ("courses", "course_versions", "replay_uploads"))
        assert before == after
        assert len(list((tmp_path / "videos").iterdir())) == 1
        with monkeypatch.context() as failure:
            def fail_audit(*args, **kwargs):
                raise RuntimeError("simulated database failure")
            failure.setattr("server.app.main.audit", fail_audit)
            with pytest.raises(RuntimeError, match="simulated database failure"):
                client.post("/api/v1/admin/replays", data={"title": "事务回滚"}, files={"video": ("valid.mp4", video, "video/mp4")})
        with database() as db:
            assert tuple(db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] for table in ("courses", "course_versions", "replay_uploads")) == before
        assert len(list((tmp_path / "videos").iterdir())) == 1
        assert client.post(f"/api/v1/admin/course-versions/{seed_id}/unpublish").status_code == 200
        bad_update = client.patch(f"/api/v1/admin/replays/{seed_id}", data={"title": "不应覆盖"}, files={"video": ("bad.mp4", b"invalid", "video/mp4")})
        assert bad_update.status_code == 422
        with database() as db:
            row = db.execute("SELECT * FROM course_versions WHERE id=?", (seed_id,)).fetchone()
            assert row["title"] == "历史回放" and row["media_url"] == url
        new = client.post("/api/v1/admin/replays", data={"title": "新增回放"}, files={"video": ("new.mp4", video, "video/mp4")})
        assert new.status_code == 201, new.text
        assert new.json()["status"] == "draft" and new.json()["media_url"]
        edited = client.patch(f"/api/v1/admin/replays/{new.json()['id']}", data={"title": "只改标题"})
        assert edited.status_code == 200 and edited.json()["media_url"] == new.json()["media_url"]
    with TestClient(app):
        with database() as db:
            assert db.execute("SELECT subtitles_url FROM course_versions WHERE id=?", (seed_id,)).fetchone()[0] is None


def test_replay_can_return_to_draft_without_losing_metadata() -> None:
    with TestClient(app) as client:
        as_training_admin(client)
        version_id = str(uuid.uuid4())
        with database() as db:
            db.execute("""INSERT INTO course_versions(id,course_id,version,title,media_url,subtitles_url,source_version_ids_json,completion_coverage,status,created_by,created_at,published_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", (version_id, "clinical-gcp", int(uuid.uuid4().hex[:8], 16), "已有回放信息", "", None, "[]", 90, "published", client.get("/api/v1/me").json()["id"], int(time.time()), int(time.time())))
        response = client.post(f"/api/v1/admin/course-versions/{version_id}/unpublish")
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "draft"
        with database() as db:
            row = db.execute("SELECT * FROM course_versions WHERE id=?", (version_id,)).fetchone()
            assert row["title"] == "已有回放信息"
            assert row["status"] == "draft" and row["published_at"] is None
        assert client.post(f"/api/v1/admin/course-versions/{version_id}/unpublish").status_code == 200
        assert client.post("/api/v1/admin/course-versions/missing/unpublish").status_code == 404


def test_replay_upload_metadata_and_publication(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.REPLAY_UPLOAD_DIRECTORY", tmp_path)
    with TestClient(app) as client:
        as_training_admin(client)
        course_id = "replay-" + uuid.uuid4().hex
        assert client.post("/api/v1/admin/courses", json={"id": course_id, "title": "回放测试"}).status_code == 201
        payload = {"title": "回放测试", "speaker": "王老师", "topic": "质量管理", "description": "课程介绍", "media_url": "", "source_version_ids": []}
        assert CourseVersionDraft.model_validate({**payload, "media_url": "  "}).media_url == ""
        created = client.post(f"/api/v1/admin/courses/{course_id}/versions", json=payload)
        assert created.status_code == 201, created.text
        version_id = created.json()["id"]
        base = f"/api/v1/admin/course-versions/{version_id}"
        assert client.post(base + "/publish").status_code == 409
        assert client.post(base + "/video", files={"video": ("fake.mp4", b"invalid", "video/mp4")}).status_code == 422
        video = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 20
        uploaded = client.post(base + "/video", files={"video": ("lesson.mp4", video, "video/mp4")})
        assert uploaded.status_code == 200, uploaded.text
        url = uploaded.json()["media_url"]
        assert client.get(url).content == video
        assert client.patch(base, json={**payload, "media_url": url, "description": "修改后介绍"}).status_code == 200
        with TestClient(app) as learner:
            learner.post("/api/v1/auth/development-login", json={"display_name": "回放学员"})
            assert learner.get(url).status_code == 404
            assert learner.post(base + "/video", files={"video": ("lesson.mp4", video, "video/mp4")}).status_code == 403
            assert client.post(base + "/publish").status_code == 200
            row = next(row for row in learner.get("/api/v1/courses").json() if row["id"] == course_id)
            assert (row["speaker"], row["topic"], row["description"]) == ("王老师", "质量管理", "修改后介绍")
            assert learner.get(url, headers={"Range": "bytes=0-7"}).status_code == 206
            assert client.post(base + "/unpublish").status_code == 200
            assert learner.get(url).status_code == 404
        assert client.delete(base).status_code == 204


def test_live_accepts_provider_links_with_parameters_and_reservation_is_idempotent() -> None:
    with TestClient(app) as client:
        as_training_admin(client)
        payload = {"title": "GCP 直播", "speaker": "讲师", "description": "", "start_at": "2026-10-01T10:00:00+08:00", "end_at": "2026-10-01T11:00:00+08:00", "url": "https://open.feishu.cn/live/example"}
        event = client.post("/api/v1/admin/live-events", json=payload)
        assert event.status_code == 201, event.text
        assert event.json()["title"] == payload["title"]
        assert event.json()["start_at"].endswith("+00:00")
        event_id = event.json()["id"]
        updated = client.patch(f"/api/v1/admin/live-events/{event_id}", json={**payload, "title": "已更新直播"})
        assert updated.status_code == 200
        assert updated.json()["title"] == "已更新直播"
        assert client.put(f"/api/v1/live-events/{event_id}/reservation").json()["reserved"] is True
        assert client.put(f"/api/v1/live-events/{event_id}/reservation").status_code == 200
        assert client.delete(f"/api/v1/live-events/{event_id}/reservation").status_code == 204
        assert client.delete(f"/api/v1/admin/live-events/{event_id}").status_code == 204
        assert event_id not in {row["id"] for row in client.get("/api/v1/admin/live-events").json()}
        assert event_id not in {row["id"] for row in client.get("/api/v1/live-events").json()}
        external = client.post("/api/v1/admin/live-events", json={**payload, "url": "https://live.example.test/watch?token=example#player"})
        assert external.status_code == 201, external.text


def test_live_join_uses_only_the_stored_url() -> None:
    with TestClient(app) as client:
        as_training_admin(client)
        payload = {"title": "平台中转直播", "speaker": "讲师", "description": "", "start_at": "2099-10-01T10:00:00+08:00", "end_at": "2099-10-01T11:00:00+08:00", "url": "https://live.example.test/watch?token=example#player"}
        event = client.post("/api/v1/admin/live-events", json=payload)
        assert event.status_code == 201, event.text
        joined = client.get(f"/api/v1/live-events/{event.json()['id']}/join?url=https://evil.example&return_to=https://evil.example", follow_redirects=False)
        assert joined.status_code == 303
        assert joined.headers["location"] == "https://applink.feishu.cn/client/web_url/open?url=https%3A%2F%2Flive.example.test%2Fwatch%3Ftoken%3Dexample%23player"
        assert joined.headers["cache-control"] == "no-store"
        assert client.get("/api/v1/live-events/no-such-event/join", follow_redirects=False).status_code == 404
        ended = client.post("/api/v1/admin/live-events", json={**payload, "title": "已结束直播", "start_at": "2000-10-01T10:00:00+08:00", "end_at": "2000-10-01T11:00:00+08:00"})
        assert ended.status_code == 201, ended.text
        expired = client.get(f"/api/v1/live-events/{ended.json()['id']}/join?return_to=https://evil.example", follow_redirects=False)
        assert expired.status_code == 303
        assert expired.headers["location"] == "/#live"
        assert expired.headers["cache-control"] == "no-store"
        assert expired.headers["referrer-policy"] == "no-referrer"


def test_live_list_clears_expired_reservations_and_distinguishes_active_events(monkeypatch, tmp_path) -> None:
    now = 1_800_000_000
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "live-lifecycle.db")
    monkeypatch.setattr("server.app.main.time.time", lambda: now)
    with TestClient(app) as client:
        as_training_admin(client)
        def create(title: str, start_at: int, end_at: int) -> str:
            response = client.post("/api/v1/admin/live-events", json={
                "title": title, "speaker": "讲师", "description": "",
                "start_at": datetime.fromtimestamp(start_at, tz=timezone.utc).isoformat(),
                "end_at": datetime.fromtimestamp(end_at, tz=timezone.utc).isoformat(),
                "url": "https://open.feishu.cn/live/example",
            })
            assert response.status_code == 201, response.text
            return response.json()["id"]

        expired_id = create("已结束", now - 7200, now - 1)
        active_id = create("正在直播", now - 1, now + 3600)
        scheduled_id = create("待预约", now + 3600, now + 7200)
        with database() as db:
            db.execute("INSERT INTO live_reservations(event_id,user_id,created_at) VALUES(?,?,?)", (expired_id, "user", now - 2))

        events = client.get("/api/v1/live-events")
        assert events.status_code == 200
        by_id = {item["id"]: item for item in events.json()}
        assert expired_id not in by_id
        assert by_id[active_id]["live_status"] == "live"
        assert by_id[scheduled_id]["live_status"] == "scheduled"
        with database() as db:
            assert db.execute("SELECT 1 FROM live_reservations WHERE event_id=?", (expired_id,)).fetchone() is None
        assert client.put(f"/api/v1/live-events/{active_id}/reservation").status_code == 409
        assert client.put(f"/api/v1/live-events/{scheduled_id}/reservation").status_code == 200


def test_live_reservation_reminder_sends_once_and_cancellation_removes_pending(monkeypatch, tmp_path) -> None:
    now = 1_800_100_000
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "live-reminders.db")
    monkeypatch.setattr("server.app.main.time.time", lambda: now)
    monkeypatch.setenv("FEISHU_APP_ID", "cli_test_bot")
    sent: list[tuple[str, str]] = []

    async def fake_send(open_id, event):
        sent.append((open_id, event["id"] if "id" in event.keys() else event["event_id"]))
        return "om_test_message"

    monkeypatch.setattr("server.app.main.send_feishu_live_reminder", fake_send)
    with TestClient(app) as client:
        login = client.post("/api/v1/auth/development-login", json={"display_name": "预约提醒管理员"})
        user_id = login.json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (user_id,))
            db.execute("INSERT INTO identities(provider,app_id,tenant_key,subject,user_id,created_at,updated_at) VALUES('feishu',?,?,?,?,?,?)",
                       ("cli_test_bot", "tenant", "ou_reminder", user_id, now, now))
        event = client.post("/api/v1/admin/live-events", json={
            "title": "预约提醒测试", "speaker": "讲师", "description": "",
            "start_at": datetime.fromtimestamp(now + 600, tz=timezone.utc).isoformat(),
            "end_at": datetime.fromtimestamp(now + 3600, tz=timezone.utc).isoformat(),
            "url": "https://open.feishu.cn/live/reminder",
        })
        assert event.status_code == 201, event.text
        event_id = event.json()["id"]
        assert client.put(f"/api/v1/live-events/{event_id}/reservation").status_code == 200
        assert asyncio.run(dispatch_due_live_reminders(now)) == {"sent": 1, "failed": 0, "skipped": 0}
        assert sent == [("ou_reminder", event_id)]
        assert asyncio.run(dispatch_due_live_reminders(now)) == {"sent": 0, "failed": 0, "skipped": 0}
        with database() as db:
            reminder = db.execute("SELECT status,message_id FROM live_reminders WHERE event_id=? AND user_id=?", (event_id, user_id)).fetchone()
            assert dict(reminder) == {"status": "sent", "message_id": "om_test_message"}

        later = client.post("/api/v1/admin/live-events", json={
            "title": "取消预约测试", "speaker": "讲师", "description": "",
            "start_at": datetime.fromtimestamp(now + 3600, tz=timezone.utc).isoformat(),
            "end_at": datetime.fromtimestamp(now + 7200, tz=timezone.utc).isoformat(),
            "url": "https://open.feishu.cn/live/cancel",
        })
        later_id = later.json()["id"]
        assert client.put(f"/api/v1/live-events/{later_id}/reservation").status_code == 200
        assert client.delete(f"/api/v1/live-events/{later_id}/reservation").status_code == 204
        with database() as db:
            assert db.execute("SELECT 1 FROM live_reminders WHERE event_id=? AND user_id=?", (later_id, user_id)).fetchone() is None


def test_museum_video_server_side_crud_and_published_access() -> None:
    with TestClient(app) as client:
        as_training_admin(client)
        upload = client.post("/api/v1/admin/museum-videos", data={"floor": "1", "hall": "2", "theme": "GCP 导览", "replay_url": "https://meetings.example.com/recording/123"}, files={"video": ("tour.mp4", BytesIO(b"not-a-real-video"), "video/mp4")})
        assert upload.status_code == 201, upload.text
        item = upload.json()
        assert item["floor"] == 1 and item["hall"] == 2 and item["status"] == "draft"
        assert item["replay_url"] == "https://meetings.example.com/recording/123"
        assert client.get(item["videoUrl"]).status_code == 200  # administrators may preview drafts
        assert client.patch(f"/api/v1/admin/museum-videos/{item['id']}", json={"status": "publish"}).json()["status"] == "published"
        published = client.get("/api/v1/museum-videos").json()
        assert any(row["id"] == item["id"] and row["replay_url"] == item["replay_url"] for row in published)
        assert client.delete(f"/api/v1/admin/museum-videos/{item['id']}").status_code == 204
        assert client.get(item["videoUrl"]).status_code == 404


def test_question_draft_review_publish_keeps_answers_out_of_learner_attempt() -> None:
    with TestClient(app) as client:
        as_training_admin(client)
        payload = {"quest_id": "consent-basics", "stem": "是否应给予受试者提问时间？", "type": "single",
                   "options": [{"id": "yes", "text": "应给予"}, {"id": "no", "text": "不需要"}], "answer": ["yes"],
                   "explanation": "知情同意需有提问和考虑机会。", "hints": ["关注受试者理解", "想想签署前流程", "考虑提问机会"],
                   "source_title": "药物临床试验质量管理规范", "source_locator": "知情同意条款"}
        draft = client.post("/api/v1/admin/questions", json=payload)
        assert draft.status_code == 201, draft.text
        question_id = draft.json()["id"]
        assert draft.json()["status"] == "draft"
        assert client.post(f"/api/v1/admin/questions/{question_id}/review", json={"approved": True}).json()["status"] == "approved"
        assert client.post(f"/api/v1/admin/questions/{question_id}/publish").json()["status"] == "published"
        attempt = client.post("/api/v1/quests/consent-basics/attempts")
        assert attempt.status_code == 200
        learner_question = next(row for row in attempt.json()["attempt"]["questions"] if row["id"] == question_id)
        assert "answer" not in learner_question and "explanation" not in learner_question
        # A generation request needs both a source book and destination quest;
        # request validation happens before any AI configuration is consulted.
        assert client.post("/api/v1/admin/question-jobs", json={}).status_code == 422


def test_quest_list_is_not_cacheable() -> None:
    with TestClient(app) as client:
        client.post("/api/v1/auth/development-login", json={"display_name": "练习学员"})
        response = client.get("/api/v1/quests")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "private, no-store"


def test_multiple_replay_checkpoints_authoring_and_resume(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr('server.app.main.DB_PATH', tmp_path / 'checkpoints.db')
    monkeypatch.setattr('server.app.main.REPLAY_UPLOAD_DIRECTORY', tmp_path / 'media')
    with TestClient(app) as admin, TestClient(app) as learner:
        as_training_admin(admin)
        learner.post('/api/v1/auth/development-login', json={'display_name': '题点学员'})
        video = b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 20
        replay = admin.post('/api/v1/admin/replays', data={'title': '多题点回放'}, files={'video': ('lesson.mp4', video, 'video/mp4')}).json()
        base = f"/api/v1/admin/course-versions/{replay['id']}"
        question = admin.post('/api/v1/admin/questions', json={
            'quest_id': 'consent-basics', 'stem': '选择 A', 'type': 'single',
            'options': [{'id': 'a', 'text': 'A'}, {'id': 'b', 'text': 'B'}],
            'answer': ['a'], 'explanation': 'A 是正确答案', 'hints': ['一', '二', '三'],
            'source_title': '培训材料', 'source_locator': '第一节',
        }).json()
        payload = {'question_id': question['id'], 'media_at_ms': 1000, 'position': 1, 'required': True}
        assert admin.post(base + '/checkpoints', json=payload).status_code == 409
        admin.post(f"/api/v1/admin/questions/{question['id']}/review", json={'approved': True})
        admin.post(f"/api/v1/admin/questions/{question['id']}/publish")
        first = admin.post(base + '/checkpoints', json=payload)
        assert first.status_code == 201, first.text
        second = admin.post(base + '/checkpoints', json={**payload, 'media_at_ms': 2000, 'required': False}).json()
        assert len(admin.get(base + '/checkpoints').json()) == 2
        assert admin.post(base + '/publish').status_code == 200
        path = f"/api/v1/courses/{replay['course_id']}/versions/{replay['version']}/checkpoints"
        rows = learner.get(path).json()['checkpoints']
        assert [r['mediaAtMs'] for r in rows] == [1000, 2000]
        assert all('answer' not in r and 'explanation' not in r for r in rows)
        one = f"/api/v1/checkpoints/{first.json()['id']}"
        assert learner.post(one + '/activate').status_code == 200
        assert learner.post(one + '/skip').status_code == 409
        assert learner.post(one + '/answer', json={'answer': ['a']}).json()['checkpoint']['correct'] is True
        two = f"/api/v1/checkpoints/{second['id']}"
        assert learner.post(two + '/activate').status_code == 200
        assert learner.post(two + '/skip').status_code == 200
        assert [r['status'] for r in learner.get(path).json()['checkpoints']] == ['answered', 'skipped']
        assert admin.post(base + '/checkpoints', json=payload).status_code == 409


def test_checkpoint_hints_are_idempotent_and_answers_stay_private_until_submission() -> None:
    """The checkpoint contract must not rely on a front-end hiding fields."""
    with TestClient(app) as client:
        as_training_admin(client)
        admin_id = client.get("/api/v1/me").json()["id"]
        version_id, question_id = str(uuid.uuid4()), str(uuid.uuid4())
        version_number = 1_000_000 + int(uuid.uuid4().hex[:6], 16)
        now = int(time.time())
        with database() as db:
            db.execute("""INSERT INTO course_versions(id,course_id,version,title,media_url,subtitles_url,source_version_ids_json,completion_coverage,status,created_by,created_at,published_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", (version_id, "clinical-gcp", version_number, "题点测试", "https://example.test/video.mp4", None, "[]", 90, "draft", admin_id, now, None))
            db.execute("""INSERT INTO quest_questions(id,quest_id,stem,type,options_json,answer_json,explanation,source_title,source_locator,position,status,hints_json,review_status)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""", (question_id, "consent-basics", "哪一项正确？", "single", json.dumps([{"id": "a", "text": "A"}, {"id": "b", "text": "B"}]), json.dumps(["b"]), "B 才符合规范", "规范", "第 1 条", 99, "approved", json.dumps(["先回忆目标", "再看条件", "比较情境"]), "approved"))
        created = client.post(f"/api/v1/admin/course-versions/{version_id}/checkpoints", json={"question_id": question_id, "media_at_ms": 150000, "position": 1, "required": True})
        assert created.status_code == 201, created.text
        checkpoint_id = created.json()["id"]
        assert client.post(f"/api/v1/admin/course-versions/{version_id}/publish").status_code == 200

        visible = client.get(f"/api/v1/courses/clinical-gcp/versions/{version_number}/checkpoints")
        assert visible.status_code == 200
        checkpoint = visible.json()["checkpoints"][0]
        assert "answer" not in checkpoint and "explanation" not in checkpoint and "hints" not in checkpoint
        assert client.post(f"/api/v1/checkpoints/{checkpoint_id}/activate").status_code == 200
        hint = client.post(f"/api/v1/checkpoints/{checkpoint_id}/hint", json={"request_id": "request-0001"})
        assert hint.json()["hintLevel"] == 1 and hint.json()["hint"] == "先回忆目标"
        assert client.post(f"/api/v1/checkpoints/{checkpoint_id}/hint", json={"request_id": "request-0001"}).json()["hintLevel"] == 1
        assert client.post(f"/api/v1/checkpoints/{checkpoint_id}/skip").status_code == 409
        answered = client.post(f"/api/v1/checkpoints/{checkpoint_id}/answer", json={"answer": ["b"]})
        assert answered.status_code == 200
        assert answered.json()["checkpoint"]["correct"] is True
        assert answered.json()["checkpoint"]["usedHint"] is True
        assert answered.json()["checkpoint"]["answer"] == ["b"]
