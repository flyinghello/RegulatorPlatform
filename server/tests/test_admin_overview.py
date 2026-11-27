"""Regression coverage for bounded admin usage totals and live history order."""
import os
import tempfile
import time
from datetime import datetime, timedelta, timezone

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("APP_DATABASE_PATH", os.path.join(tempfile.gettempdir(), "regulatory-admin-overview-test.db"))

from fastapi.testclient import TestClient

from server.app.main import app, database


def test_overview_uses_confirmed_events_and_enforces_admin_access(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "overview.db")
    now = int(time.time())
    with TestClient(app) as admin, TestClient(app) as learner:
        assert admin.get("/api/v1/admin/overview").status_code == 401
        admin_id = admin.post("/api/v1/auth/development-login", json={"display_name": "概览管理员"}).json()["user_id"]
        learner_id = learner.post("/api/v1/auth/development-login", json={"display_name": "概览学员"}).json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (admin_id,))
            db.execute("""INSERT INTO learning_events(event_id,user_id,course_id,media_from_ms,media_to_ms,elapsed_ms,created_at)
              VALUES('overview-today',?, 'clinical-gcp',0,3600000,3600000,?)""", (learner_id, now))
            db.execute("""INSERT INTO learning_events(event_id,user_id,course_id,media_from_ms,media_to_ms,elapsed_ms,created_at)
              VALUES('overview-old',?, 'clinical-gcp',0,7200000,7200000,?)""", (learner_id, now - 10 * 86400))
            db.execute("""INSERT INTO attempts(id,user_id,quest_id,status,score,passed,created_at,submitted_at)
              VALUES('overview-attempt',?,'consent-basics','submitted',0,0,?,?)""", (learner_id, now, now))
            db.execute("""INSERT INTO attempt_responses(attempt_id,question_id,answer_json,updated_at)
              VALUES('overview-attempt','consent-q1','[\"a\"]',?)""", (now,))
            db.execute("""INSERT INTO course_checkpoints(id,course_version_id,question_id,media_at_ms,position,required,stem,type,options_json,answer_json,explanation,hints_json,source_title,source_locator,created_by,created_at,updated_at)
              VALUES('overview-checkpoint','course-version-clinical-gcp-v1','consent-q1',1000,1,1,'题目','single','[]','[]','','[]','','',?,?,?)""", (admin_id, now, now))
            db.execute("""INSERT INTO checkpoint_interactions(checkpoint_id,user_id,status,correct,activated_at,answered_at)
              VALUES('overview-checkpoint',?,'answered',1,?,?)""", (learner_id, now, now))
        assert learner.get("/api/v1/admin/overview").status_code == 403
        response = admin.get("/api/v1/admin/overview?days=7")
        assert response.status_code == 200, response.text
        data = response.json()
        assert (data["login_users"], data["video_viewers"], data["answer_count"], data["accuracy_pct"], data["study_ms"]) == (2, 1, 2, 50.0, 3600000)
        assert len(data["daily"]) == 7 and sum(day["study_ms"] for day in data["daily"]) == 3600000
        assert admin.get("/api/v1/admin/overview?days=30").json()["study_ms"] == 10800000
        assert admin.get("/api/v1/admin/overview?days=14").status_code == 422


def test_live_history_orders_by_creation_even_when_start_times_differ(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("server.app.main.DB_PATH", tmp_path / "live-history.db")
    with TestClient(app) as admin:
        user_id = admin.post("/api/v1/auth/development-login", json={"display_name": "直播管理员"}).json()["user_id"]
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (user_id,))
        tomorrow = datetime.now(timezone.utc) + timedelta(days=1)
        for title, day in (("先创建，较晚开播", tomorrow + timedelta(days=10)), ("后创建，较早开播", tomorrow)):
            payload = {"title": title, "speaker": "讲师", "description": "直播介绍", "url": "https://vc.feishu.cn/j/test",
                       "start_at": day.isoformat(), "end_at": (day + timedelta(hours=1)).isoformat(), "timezone": "Asia/Shanghai"}
            response = admin.post("/api/v1/admin/live-events", json=payload)
            assert response.status_code == 201, response.text
        rows = admin.get("/api/v1/admin/live-events").json()
        assert [row["title"] for row in rows[:2]] == ["后创建，较早开播", "先创建，较晚开播"]
