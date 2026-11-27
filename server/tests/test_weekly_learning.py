from datetime import datetime, timezone, timedelta

import pytest
from fastapi.testclient import TestClient
from server.app import main


def timestamp(value):
    return int(datetime.fromisoformat(value).replace(tzinfo=timezone(timedelta(hours=8))).timestamp())


@pytest.fixture
def weekly_client(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "weekly.db")
    monkeypatch.setattr(main, "APP_ENV", "development")
    monkeypatch.setenv("APP_COOKIE_SECURE", "false")
    monkeypatch.setattr(main.time, "time", lambda: timestamp("2026-09-23T12:00:00"))
    with TestClient(main.app) as client:
        yield client


def login(client, name="Learner"):
    return client.post("/api/v1/auth/development-login", json={"display_name": name}).json()["user_id"]


def test_authentication_and_empty_week(weekly_client):
    assert weekly_client.get("/api/v1/me/weekly-learning").status_code == 401
    login(weekly_client)
    result = weekly_client.get("/api/v1/me/weekly-learning")
    assert result.headers["cache-control"] == "private, no-store"
    assert result.json() == {"weekStart": timestamp("2026-09-21T00:00:00"),
                             "weekEnd": timestamp("2026-09-28T00:00:00"),
                             "timezone": "Asia/Shanghai", "courses": [], "quests": [], "checkpoints": []}


def test_weekly_activity_filters_and_user_isolation(weekly_client):
    other = login(weekly_client, "Other")
    user = login(weekly_client)
    start = timestamp("2026-09-21T00:00:00")
    now = timestamp("2026-09-23T12:00:00")
    end = timestamp("2026-09-28T00:00:00")
    with main.database() as db:
        course = db.execute("SELECT id,title FROM courses LIMIT 1").fetchone()
        quest = db.execute("SELECT id,title FROM quests LIMIT 1").fetchone()
        question = db.execute("SELECT id FROM quest_questions LIMIT 1").fetchone()[0]
        # Prior Sunday, Monday boundary, now, future, next Monday and other user.
        for n, (owner, at, elapsed) in enumerate([(user, start-1, 999), (user, start, 1000),
                (user, now, 2000), (user, now+1, 999), (user, end, 999),
                (other, start, 999), (user, now, 0), (user, now, -100)]):
            db.execute("INSERT INTO learning_events VALUES(?,?,?,?,?,?,?)", (f"e{n}", owner, course["id"], 0, 1000, elapsed, at))
        for n, (owner, at, state, passed) in enumerate([(user, start-1, "submitted", 1),
                (user, start, "submitted", 0), (user, now, "submitted", 1),
                (user, now+1, "submitted", 1), (user, end, "submitted", 1),
                (other, start, "submitted", 1), (user, start, "in_progress", 1)]):
            db.execute("INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?)", (f"a{n}", owner, quest["id"], state, 80, passed, start-100, at))
        db.execute("""INSERT INTO course_versions(id,course_id,version,title,media_url,subtitles_url,source_version_ids_json,
            completion_coverage,status,created_by,created_at,published_at)
            VALUES('weekly-v',?,99,'Historical title','video',NULL,'[]',80,'published',?,?,?)""", (course["id"], user, start, start))
        for n, (owner, at, state) in enumerate([(user, start-1, "answered"), (user, start, "answered"),
                (user, now, "answered"), (user, now+1, "answered"), (user, end, "answered"),
                (other, start, "answered"), (user, start, "skipped")]):
            db.execute("""INSERT INTO course_checkpoints VALUES(?, 'weekly-v', ?, ?, 0, 1,
                'Snapshot question','single','[]','[]','explanation','[]','source','locator',?,?,?)""",
                (f"c{n}", question, n, user, start, start))
            db.execute("""INSERT INTO checkpoint_interactions(checkpoint_id,user_id,status,activated_at,answered_at)
                VALUES(?,?,?,?,?)""", (f"c{n}", owner, state, start-100, at))
    result = weekly_client.get("/api/v1/me/weekly-learning").json()
    assert result["courses"] == [{"courseId": course["id"], "title": course["title"], "watchedMs": 3000, "lastLearnedAt": now}]
    assert result["quests"] == [{"questId": quest["id"], "title": quest["title"], "attemptCount": 2, "passedCount": 1, "lastLearnedAt": now}]
    assert result["checkpoints"] == [{"checkpointId": f"c{n}", "courseTitle": "Historical title", "stem": "Snapshot question", "answeredAt": at}
                                     for n, at in [(2, now), (1, start)]]


@pytest.mark.parametrize("instant,expected_start", [
    ("2026-09-20T23:59:59", "2026-09-14T00:00:00"),
    ("2026-09-21T00:00:00", "2026-09-21T00:00:00"),
])
def test_beijing_week_rollover(weekly_client, monkeypatch, instant, expected_start):
    monkeypatch.setattr(main.time, "time", lambda: timestamp(instant))
    login(weekly_client)
    result = weekly_client.get("/api/v1/me/weekly-learning").json()
    assert result["weekStart"] == timestamp(expected_start)
    assert result["weekEnd"] - result["weekStart"] == 7 * 86400
