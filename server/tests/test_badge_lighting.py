"""Regression coverage for badge lighting from a learner's recorded activity.

Run with:
    uv run --with-requirements server/requirements.txt --with pytest python -m pytest server/tests/test_badge_lighting.py

The test uses a temporary SQLite database and a synthetic development user. It
never reads or changes the application's configured database or a real user.
"""

from datetime import date, timedelta

from fastapi.testclient import TestClient

from server.app import main


BADGE_THRESHOLDS = {
    "loginDays": (1, 7, 30, 100),
    "answerCount": (10, 50, 100, 500),
    "watchedMs": tuple(minutes * 60_000 for minutes in (10, 30, 60, 100)),
    "readingMs": tuple(minutes * 60_000 for minutes in (10, 30, 60, 100)),
}


def test_synthetic_user_activity_unlocks_every_badge(monkeypatch, tmp_path):
    database_path = tmp_path / "badge-lighting.db"
    monkeypatch.setattr(main, "DB_PATH", database_path)
    monkeypatch.setattr(main, "APP_ENV", "development")

    with TestClient(main.app) as client:
        login = client.post("/api/v1/auth/development-login", json={"display_name": "勋章点亮测试用户"})
        assert login.status_code == 200
        user_id = login.json()["user_id"]

        with main.database() as db:
            course = db.execute("SELECT id FROM courses LIMIT 1").fetchone()
            quest = db.execute("SELECT id FROM quests LIMIT 1").fetchone()
            question = db.execute("SELECT id FROM quest_questions LIMIT 1").fetchone()
            assert course and quest and question

            db.execute("DELETE FROM user_login_days WHERE user_id=?", (user_id,))
            db.executemany(
                "INSERT INTO user_login_days(user_id,login_date,created_at) VALUES(?,?,?)",
                ((user_id, (date(2026, 1, 1) + timedelta(days=day)).isoformat(),
                  1_700_000_000 + day * 86_400) for day in range(99)),
            )

            # 1,000 one-minute events spread across 30 days: every day and duration badge qualifies.
            db.executemany(
                """INSERT INTO learning_events(event_id,user_id,course_id,media_from_ms,media_to_ms,elapsed_ms,created_at)
                VALUES(?,?,?,?,?,?,?)""",
                ((f"badge-lighting-event-{index}", user_id, course["id"], 0, 60_000, 60_000,
                  1_700_000_000 + (index % 30) * 86_400 + index)
                 for index in range(1_000)),
            )

            # 5,000 submitted answers: every answer-count badge qualifies.
            attempts = [(f"badge-lighting-attempt-{index}", user_id, quest["id"], "submitted", 1_700_000_000, 1_700_000_000)
                        for index in range(5_000)]
            db.executemany("INSERT INTO attempts(id,user_id,quest_id,status,created_at,submitted_at) VALUES(?,?,?,?,?,?)", attempts)
            db.executemany(
                "INSERT INTO attempt_responses(attempt_id,question_id,answer_json,updated_at) VALUES(?,?,?,?)",
                ((attempt_id, question["id"], '["a"]', 1_700_000_000) for attempt_id, *_ in attempts),
            )
            db.executemany(
                "INSERT INTO reading_events(event_id,user_id,book_id,elapsed_ms,created_at) VALUES(?,?,?,?,?)",
                ((f"badge-reading-event-{index}", user_id, "test-book", 60_000, 1_700_000_000 + index)
                 for index in range(1_000)),
            )

        response = client.get("/api/v1/me/badge-progress")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "private, no-store"
        progress = response.json()

    assert database_path.parent == tmp_path
    assert progress["firstLoginAt"] > 0
    assert progress["loginDays"] == 100
    assert progress["learningDays"] == 30
    assert progress["answerCount"] == 5_000
    assert progress["watchedMs"] == 60_000_000
    assert progress["readingMs"] == 60_000_000
    for key, thresholds in BADGE_THRESHOLDS.items():
        assert all(progress[key] >= threshold for threshold in thresholds)


def test_reading_events_are_private_idempotent_and_counted(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "reading-events.db")
    monkeypatch.setattr(main, "APP_ENV", "development")

    with TestClient(main.app) as client:
        login = client.post("/api/v1/auth/development-login", json={"display_name": "阅读时长测试用户"})
        user_id = login.json()["user_id"]
        with main.database() as db:
            db.execute(
                """INSERT INTO library_books(id,title,original_filename,stored_filename,content_type,size,status,created_by,created_at)
                VALUES(?,?,?,?,?,?,?,?,?)""",
                ("reading-test-book", "阅读测试", "reading.pdf", "reading-test.pdf", "application/pdf", 1,
                 "published", user_id, 1_700_000_000),
            )

        payload = {"event_id": "reading-event-0001", "elapsed_ms": 15_000}
        first = client.post("/api/v1/library/books/reading-test-book/reading-events", json=payload)
        duplicate = client.post("/api/v1/library/books/reading-test-book/reading-events", json=payload)
        progress = client.get("/api/v1/me/badge-progress")
        accepted_replays = [
            client.post("/api/v1/library/books/reading-test-book/reading-events", json={
                "event_id": f"reading-event-000{index}", "elapsed_ms": 15_000,
            })
            for index in range(2, 5)
        ]
        throttled = client.post("/api/v1/library/books/reading-test-book/reading-events", json={
            "event_id": "reading-event-0005", "elapsed_ms": 15_000,
        })

    assert first.status_code == 200
    assert first.json() == {"event_id": payload["event_id"], "accepted": True, "retryable": False, "elapsed_ms": 15_000}
    assert duplicate.status_code == 200
    assert duplicate.json() == {"event_id": payload["event_id"], "accepted": False, "retryable": False, "elapsed_ms": 0}
    assert progress.json()["readingMs"] == 15_000
    assert all(response.json()["accepted"] for response in accepted_replays)
    assert throttled.json() == {"event_id": "reading-event-0005", "accepted": False, "retryable": True, "elapsed_ms": 0}


def test_database_upgrade_backfills_distinct_historical_login_days(monkeypatch, tmp_path):
    database_path = tmp_path / "login-day-backfill.db"
    monkeypatch.setattr(main, "DB_PATH", database_path)
    main.init_database()

    with main.database() as db:
        user_id = "login-backfill-user"
        db.execute(
            "INSERT INTO users(id,display_name,role,status,created_at) VALUES(?,?,?,?,?)",
            (user_id, "登录历史迁移用户", "learner", "active", 1_700_000_000),
        )
        db.execute("DELETE FROM user_login_days WHERE user_id=?", (user_id,))
        db.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
        db.executemany(
            """INSERT INTO sessions(digest,user_id,expires_at,created_at,idle_expires_at,absolute_expires_at)
            VALUES(?,?,?,?,?,?)""",
            (
                ("login-backfill-1", user_id, 2_000_000_000, 1_700_000_000, 2_000_000_000, 2_000_000_000),
                ("login-backfill-2", user_id, 2_000_000_000, 1_700_000_100, 2_000_000_000, 2_000_000_000),
                ("login-backfill-3", user_id, 2_000_000_000, 1_700_086_400, 2_000_000_000, 2_000_000_000),
            ),
        )

    main.init_database()

    with main.database() as db:
        rows = db.execute(
            "SELECT login_date FROM user_login_days WHERE user_id=? ORDER BY login_date", (user_id,)
        ).fetchall()
    assert [row["login_date"] for row in rows] == ["2023-11-15", "2023-11-16"]
