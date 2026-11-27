"""Persistent administrative quest inventory and generation/publication history."""
import json
import os
import tempfile

os.environ.setdefault('APP_ENV', 'development')
os.environ.setdefault('APP_DATABASE_PATH', os.path.join(tempfile.gettempdir(), 'regulatory-admin-quest-test.db'))

from fastapi.testclient import TestClient
from server.app.main import app, database


def test_quest_inventory_and_durable_batch_history(monkeypatch, tmp_path):
    monkeypatch.setattr('server.app.main.DB_PATH', tmp_path / 'quests.db')
    monkeypatch.setattr('server.app.main.read_book_content', lambda _: '资料正文')

    async def completion(*args, **kwargs):
        return json.dumps({'questions': [dict(stem=f'问题 {n}', options=[{'id': key, 'text': key} for key in 'abcd'],
            answer=['a'], explanation='解析', hints=['一', '二', '三'], source_locator='第一章') for n in range(10)]})

    monkeypatch.setattr('server.app.main.ai_question_completion', completion)
    with TestClient(app) as client:
        assert client.get('/api/v1/admin/quest-events').status_code == 401
        user_id = client.post('/api/v1/auth/development-login', json={'display_name': '管理员'}).json()['user_id']
        assert client.get('/api/v1/admin/quests').status_code == 403
        assert client.get('/api/v1/admin/quest-events').status_code == 403
        with database() as db:
            db.execute("UPDATE users SET role='training_admin' WHERE id=?", (user_id,))
            db.execute("INSERT INTO library_books VALUES('book','测试书','test.docx','test.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',1,'published',?,1,NULL)", (user_id,))
            db.execute("INSERT INTO quests VALUES('library-book-book','测试关卡','描述',60,NULL,'draft')")
        inventory = {q['id']: q for q in client.get('/api/v1/admin/quests').json()}
        assert inventory['library-book-book'] == dict(id='library-book-book', title='测试关卡', description='描述', passing_score=60,
            status='draft', question_count=0, draft_question_count=0, published_question_count=0, source_book_id='book')
        batches = []
        for _ in range(2):
            response = client.post('/api/v1/admin/question-jobs', json={'book_id': 'book', 'quest_id': 'library-book-book'})
            assert response.status_code == 201, response.text
            batches.append(response.json())
        generated_question = batches[0]['questions'][0]
        moved = client.patch(f"/api/v1/admin/questions/{generated_question['id']}/draft",
                             json={**generated_question, 'quest_id': 'consent-basics'})
        assert moved.status_code == 409 and '生成批次' in moved.json()['detail']
        with database() as db:
            assert db.execute('SELECT quest_id FROM quest_questions WHERE id=?', (generated_question['id'],)).fetchone()[0] == 'library-book-book'
        published = client.post('/api/v1/admin/questions/batch/approve-and-publish', json={'batch_id': batches[0]['batch_id']})
        assert published.status_code == 200, published.text
        assert client.post('/api/v1/admin/questions/batch/approve-and-publish', json={'batch_id': batches[0]['batch_id']}).status_code == 409
        inventory = {q['id']: q for q in client.get('/api/v1/admin/quests').json()}['library-book-book']
        assert (inventory['status'], inventory['draft_question_count'], inventory['published_question_count']) == ('published', 10, 10)
        events = client.get('/api/v1/admin/quest-events').json()
        assert [e['action'] for e in events] == ['published', 'generated', 'generated']
        assert all(e['quest_id'] == 'library-book-book' and e['count'] == 10 for e in events)
        # A new application/client lifecycle reads the same saved records.
    with TestClient(app) as refreshed:
        refreshed.post('/api/v1/auth/development-login', json={'display_name': '管理员'})
        with database() as db:
            db.execute("UPDATE users SET role='training_admin'")
        assert refreshed.get('/api/v1/admin/quest-events').json() == events
        question_id = batches[1]['questions'][0]['id']
        assert refreshed.post(f'/api/v1/admin/questions/{question_id}/review', json={'approved': True}).status_code == 200
        with database() as db:
            db.execute("UPDATE quests SET status='draft' WHERE id='library-book-book'")
        assert refreshed.post(f'/api/v1/admin/questions/{question_id}/publish').status_code == 200
        event = refreshed.get('/api/v1/admin/quest-events').json()[0]
        assert event['action'] == 'published' and event['count'] == 1
        assert event['quest_id'] == 'library-book-book'
        assert event['question_id'] == question_id
        with database() as db:
            assert db.execute("SELECT status FROM quests WHERE id='library-book-book'").fetchone()[0] == 'published'
            # Simulate audit rows written before quest metadata was recorded.
            db.execute("UPDATE audit_events SET detail_json=? WHERE action='review_and_publish'", (json.dumps({'count': 10}),))
        legacy = [e for e in refreshed.get('/api/v1/admin/quest-events').json() if e['id'] == events[0]['id']][0]
        assert legacy['quest_id'] == 'library-book-book' and legacy['quest_title'] == '测试关卡'
        revision = refreshed.post(f'/api/v1/admin/questions/{question_id}/revision')
        assert revision.status_code == 201, revision.text
        draft = revision.json()
        assert draft['revision_of'] == question_id and draft['generation_batch_id'] is None
        assert draft['status'] == 'draft' and draft['review_status'] == 'draft'
        assert refreshed.post(f'/api/v1/admin/questions/{question_id}/revision').json()['id'] == draft['id']
        draft['stem'] = '已修改的问题'
        assert refreshed.patch(f"/api/v1/admin/questions/{draft['id']}/draft", json=draft).status_code == 200
        with database() as db:
            original = db.execute('SELECT * FROM quest_questions WHERE id=?', (question_id,)).fetchone()
            assert original['status'] == 'published' and original['stem'] != draft['stem']
        assert refreshed.post(f"/api/v1/admin/questions/{draft['id']}/publish").status_code == 409
        assert refreshed.post(f"/api/v1/admin/questions/{draft['id']}/review", json={'approved': True}).status_code == 200
        assert refreshed.post(f"/api/v1/admin/questions/{draft['id']}/publish").status_code == 200
        with database() as db:
            assert db.execute('SELECT status FROM quest_questions WHERE id=?', (question_id,)).fetchone()[0] == 'withdrawn'
            assert db.execute("SELECT COUNT(*) FROM quest_questions WHERE quest_id='library-book-book' AND status='published'").fetchone()[0] == 11
        assert refreshed.post(f'/api/v1/admin/questions/{question_id}/revision').status_code == 409
