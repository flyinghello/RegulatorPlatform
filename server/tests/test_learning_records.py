import pytest
from fastapi.testclient import TestClient

from server.app import main


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", tmp_path / "learning.db")
    monkeypatch.setattr(main, "APP_ENV", "development")
    monkeypatch.setenv("APP_COOKIE_SECURE", "false")
    with TestClient(main.app) as client:
        client.post("/api/v1/auth/development-login", json={"display_name": "Learner"})
        yield client


def event(client, identity, start=0, stop=5000, elapsed=5000, **extra):
    return client.post("/api/v1/courses/clinical-gcp/events", json={
        "event_id": identity.ljust(16, "0"), "media_from_ms": start,
        "media_to_ms": stop, "elapsed_ms": elapsed,
        "course_version": 1, "duration_ms": 10000, **extra,
    })


def records(client):
    return client.get("/api/v1/me/records").json()["courses"]


def test_duplicate_confirmation_and_owner_isolation(client):
    first = event(client, "same")
    assert first.status_code == 200
    assert first.json()["accepted"] is True
    assert event(client, "same").json() == {**first.json(), "duplicate": True}
    assert event(client, "same", stop=4000).status_code == 409
    assert records(client)[0]["watched_ms"] == 5000
    owner = first.json()["user_id"]
    client.post("/api/v1/auth/development-login", json={"display_name": "Other"})
    assert event(client, "same").status_code == 409
    assert event(client, "owner", user_id=owner).status_code == 403
    assert records(client) == []


def test_union_actual_duration_and_latest_resume(client):
    assert event(client, "first", stop=10000).status_code == 200  # 2x
    assert event(client, "rewatch", stop=2500, elapsed=5000).status_code == 200  # 0.5x
    course = records(client)[0]
    assert course["coverage"] == 1
    assert course["watched_ms"] == 10000
    assert course["resume_at_ms"] == 2500
    assert course["status"] == "completed"
    assert client.get("/api/v1/me/progress").json() == records(client)
    assert event(client, "invalid", stop=10000, elapsed=1000).status_code == 422
    assert event(client, "beyond", stop=12000).status_code == 422


def test_completion_requires_required_checkpoint_answer(client):
    owner = event(client, "initial", stop=9000).json()["user_id"]
    with main.database() as db:
        db.execute("""INSERT INTO course_checkpoints VALUES(
          'required','course-version-clinical-gcp-v1','consent-q1',1000,0,1,
          'Question','single','[]','[]','Explain','[]','Source','Location',?,1,1)""", (owner,))
        db.execute("""INSERT INTO checkpoint_interactions(checkpoint_id,user_id,status,activated_at)
          VALUES('required',?,'skipped',1)""", (owner,))
    assert records(client)[0]["status"] == "in_progress"
    with main.database() as db:
        db.execute("UPDATE checkpoint_interactions SET status='answered',correct=0 WHERE user_id=?", (owner,))
    assert records(client)[0]["status"] == "completed"


def test_versions_and_legacy_do_not_share_coverage(client):
    owner = event(client, "v1", stop=10000).json()["user_id"]
    with main.database() as db:
        db.execute("""INSERT INTO course_versions(id,course_id,version,title,media_url,source_version_ids_json,
          completion_coverage,status,created_by,created_at,published_at)
          VALUES('version2','clinical-gcp',2,'New title','','[]',90,'published',?,1,1)""", (owner,))
        db.execute("UPDATE courses SET version=2,title='New title' WHERE id='clinical-gcp'")
        db.execute("INSERT INTO learning_events VALUES('legacy',?,'clinical-gcp',0,10000,10000,1)", (owner,))
    assert event(client, "v2", course_version=2).status_code == 200
    courses = {course["version"]: course for course in records(client)}
    assert courses[1]["coverage"] == 1
    assert courses[1]["title"] != "New title"
    assert courses[2]["coverage"] == 0.5
    assert courses[2]["status"] == "in_progress"
    assert courses[None]["coverage"] is None
    assert courses[None]["status"] == "in_progress"
    assert event(client, "missing", course_version=99).status_code == 404


def test_missing_or_conflicting_duration_cannot_complete(client):
    assert event(client, "no-duration", stop=10000, duration_ms=None).status_code == 200
    assert records(client)[0]["coverage"] is None
    assert event(client, "known", stop=10000).status_code == 200
    assert records(client)[0]["coverage"] == 1
    assert event(client, "conflicting", stop=10000, duration_ms=20000).status_code == 200
    assert records(client)[0]["coverage"] is None


def test_published_museum_video_events_are_idempotent_and_appear_in_records(client):
    with main.database() as db:
        owner = db.execute("SELECT id FROM users WHERE display_name='Learner'").fetchone()[0]
        db.execute("""INSERT INTO museum_videos(id,floor,hall,theme,original_filename,stored_filename,content_type,size,status,created_by,created_at,published_at)
          VALUES('museum-lesson',1,2,'不良事件报告','lesson.mp4','lesson.mp4','video/mp4',1,'published',?,1,1)""", (owner,))
    payload = {"event_id": "museum-event-0001", "media_from_ms": 0, "media_to_ms": 5000,
               "elapsed_ms": 5000, "course_version": 1, "duration_ms": 10000}
    first = client.post("/api/v1/museum-videos/museum-lesson/events", json=payload)
    assert first.status_code == 200
    assert client.post("/api/v1/museum-videos/museum-lesson/events", json=payload).json()["duplicate"] is True
    museum = next(course for course in records(client) if course["course_id"] == "museum:museum-lesson")
    assert museum["title"] == "2 号展厅 · 不良事件报告"
    assert museum["watched_ms"] == 5000
