"""Isolated regression checks; never initialize the application database."""
import json
import asyncio
from collections import Counter
from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from server.app import main


@pytest.fixture(autouse=True)
def isolated_database(monkeypatch, tmp_path):
    monkeypatch.setattr(main, 'DB_PATH', tmp_path / 'isolated.db')


def test_balanced_answers_preserve_correct_content():
    rows = [dict(stem=f'题 {i}', options=[dict(id=k, text=f'{i}-{k}') for k in 'abcd'],
                 answer=['a'], explanation='正确内容说明', hints=['一', '二', '三'], source_locator='第一章')
            for i in range(10)]
    for _ in range(20):
        drafts = main.parse_generated_questions(json.dumps({'questions': rows}), '书本', 'quest')
        counts = Counter(d.answer[0] for d in drafts)
        assert sorted(counts.values()) == [2, 2, 3, 3]
        for i, draft in enumerate(drafts):
            assert [o.id for o in draft.options] == list('abcd')
            assert next(o.text for o in draft.options if o.id == draft.answer[0]) == f'{i}-a'
            assert {o.text for o in draft.options} == {f'{i}-{k}' for k in 'abcd'}


def test_pdf_text_is_grounded_and_empty_pdf_rejected(monkeypatch, tmp_path):
    monkeypatch.setattr(main, 'LIBRARY_BOOK_UPLOAD_DIRECTORY', tmp_path)
    (tmp_path / 'book.pdf').touch()
    row = {'stored_filename': 'book.pdf', 'content_type': 'application/pdf'}
    monkeypatch.setattr(main, 'PdfReader', lambda _: SimpleNamespace(pages=[SimpleNamespace(extract_text=lambda: '法规正文。' * 100)]))
    content = main.read_book_content(row)
    assert content.startswith('[第 1 页]\n法规正文。')
    monkeypatch.setattr(main, 'PdfReader', lambda _: SimpleNamespace(pages=[SimpleNamespace(extract_text=lambda: '')]))
    with pytest.raises(HTTPException) as error:
        main.read_book_content(row)
    assert error.value.status_code == 422


def test_invalid_answer_rejected_before_shuffle():
    rows = [dict(stem='题', options=[dict(id=k, text=k) for k in 'abcd'], answer=['z'],
                 explanation='说明', hints=['一', '二', '三'], source_locator='第一章') for _ in range(10)]
    with pytest.raises(HTTPException):
        main.parse_generated_questions(json.dumps({'questions': rows}), '书', 'quest')


def test_generation_passes_pdf_body_not_attachment_instruction(monkeypatch):
    book = {'id': 'book', 'status': 'published', 'content_type': 'application/pdf', 'title': '法规', 'original_filename': 'book.pdf'}

    class FakeDatabase:
        def execute(self, *_):
            return SimpleNamespace(fetchone=lambda: book)

    @contextmanager
    def fake_database():
        yield FakeDatabase()

    class Captured(Exception):
        pass

    async def generate(prompt, pdf_path, filename, title, quest_id):
        assert '<source>\n真实法规正文\n</source>' in prompt
        assert '随本请求附带' not in prompt
        assert '\"answer\":[\"a\"]' not in prompt
        assert pdf_path is None
        raise Captured()

    monkeypatch.setattr(main, 'database', fake_database)
    monkeypatch.setattr(main, 'read_book_content', lambda _: '真实法规正文')
    monkeypatch.setattr(main, 'generate_complete_question_batch', generate)
    with pytest.raises(Captured):
        asyncio.run(main.create_question_generation_job(main.QuestionGenerationRequest(book_id='book', quest_id='quest'), {'id': 'admin'}))
