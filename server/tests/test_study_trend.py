from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from server.app import main


CHINA = timezone(timedelta(hours=8))


def stamp(day: str, hour: int = 12) -> int:
    return int(datetime.fromisoformat(day).replace(tzinfo=CHINA).replace(hour=hour).timestamp())


def test_study_trend_is_seven_beijing_days_of_current_users_confirmed_events(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "trend.db")
    monkeypatch.setattr(main, "APP_ENV", "development")
    monkeypatch.setenv("APP_COOKIE_SECURE", "false")
    monkeypatch.setattr(main.time, "time", lambda: stamp("2026-09-25"))
    with TestClient(main.app) as client:
        other = client.post("/api/v1/auth/development-login", json={"display_name": "其他用户"}).json()["user_id"]
        learner = client.post("/api/v1/auth/development-login", json={"display_name": "学习用户"}).json()["user_id"]
        with main.database() as db:
            course_id = db.execute("SELECT id FROM courses LIMIT 1").fetchone()[0]
            for index, (owner, at, elapsed) in enumerate((
                (learner, stamp("2026-09-18", 23), 999),
                (learner, stamp("2026-09-19", 0), 60_000),
                (learner, stamp("2026-09-25", 11), 120_000),
                (learner, stamp("2026-09-25", 13), 999),
                (other, stamp("2026-09-25", 11), 999),
            )):
                db.execute("INSERT INTO learning_events VALUES(?,?,?,?,?,?,?)", (f"trend-{index}", owner, course_id, 0, 1000, elapsed, at))
        response = client.get("/api/v1/me/study-trend")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "private, no-store"
        assert response.json()["days"] == [
            {"date": "2026-09-19", "watched_ms": 60_000},
            {"date": "2026-09-20", "watched_ms": 0},
            {"date": "2026-09-21", "watched_ms": 0},
            {"date": "2026-09-22", "watched_ms": 0},
            {"date": "2026-09-23", "watched_ms": 0},
            {"date": "2026-09-24", "watched_ms": 0},
            {"date": "2026-09-25", "watched_ms": 120_000},
        ]
