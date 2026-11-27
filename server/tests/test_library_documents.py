"""Complete, bounded document extraction and document-scoped evidence retrieval."""
from __future__ import annotations

import asyncio
from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import sqlite3
import zipfile
from xml.sax.saxutils import escape

import pytest
from fastapi import HTTPException
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from server.app import library_documents as documents


DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def write_docx(path: Path, paragraphs, *, table_text=""):
    body = []
    for text, style in paragraphs:
        properties = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
        body.append(f'<w:p>{properties}<w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>')
    if table_text:
        body.append(f'<w:tbl><w:tr><w:tc><w:p><w:r><w:t>{escape(table_text)}</w:t></w:r></w:p></w:tc></w:tr></w:tbl>')
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        archive.writestr("word/document.xml", f'<w:document xmlns:w="{W}"><w:body>{"".join(body)}</w:body></w:document>')


def write_docx_note_package(path: Path, body: str, parts: dict[str, str]):
    relationship_ns = "http://schemas.openxmlformats.org/package/2006/relationships"
    office_relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
    overrides = ['<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>']
    relationships = []
    for name in parts:
        kind = Path(name).stem
        overrides.append(f'<Override PartName="/{name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>')
        relationships.append(f'<Relationship Id="{kind}" Type="{office_relationship}{kind}" Target="{kind}.xml"/>')
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' + ''.join(overrides) + '</Types>')
        archive.writestr("_rels/.rels", f'<Relationships xmlns="{relationship_ns}"><Relationship Id="document" Type="{office_relationship}officeDocument" Target="word/document.xml"/></Relationships>')
        archive.writestr("word/_rels/document.xml.rels", f'<Relationships xmlns="{relationship_ns}">{"".join(relationships)}</Relationships>')
        archive.writestr("word/document.xml", f'<w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>')
        for name, xml in parts.items():
            archive.writestr(name, xml)


def write_pdf(path: Path, page_texts):
    writer = PdfWriter()
    font = writer._add_object(DictionaryObject({NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")}))
    for text in page_texts:
        page = writer.add_blank_page(width=612, height=792)
        if text:
            page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
            stream = DecodedStreamObject()
            escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            stream.set_data(f"BT /F1 11 Tf 50 750 Td ({escaped}) Tj ET".encode("ascii"))
            page[NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)


@pytest.fixture
def source_store(tmp_path):
    @contextmanager
    def database():
        db = sqlite3.connect(tmp_path / "documents.db")
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    with database() as db:
        db.execute("""CREATE TABLE library_books (id TEXT PRIMARY KEY, title TEXT NOT NULL,
          stored_filename TEXT NOT NULL UNIQUE, content_type TEXT NOT NULL, size INTEGER NOT NULL,
          deleted_at INTEGER)""")
        documents.init_schema(db)
    return documents.DocumentStore(database, tmp_path), database, tmp_path


def add_book(source_store, name="test", *, content_type=DOCX_TYPE, paragraphs=None, table_text="", page_texts=None):
    store, database, root = source_store
    path = root / (name + (".pdf" if content_type == "application/pdf" else ".docx"))
    if content_type == "application/pdf":
        write_pdf(path, page_texts or ["Complete original content."])
    else:
        write_docx(path, paragraphs or [("法规正文中包含完整执行要求。", "Heading1")], table_text=table_text)
    book = {"id": name, "title": name, "stored_filename": path.name, "content_type": content_type, "size": path.stat().st_size}
    with database() as db:
        db.execute("INSERT INTO library_books(id,title,stored_filename,content_type,size) VALUES(:id,:title,:stored_filename,:content_type,:size)", book)
    return book, path


def test_docx_subprocess_covers_tail_after_24k_and_real_table_once(source_store):
    store, _, _ = source_store
    tail = "第九十九条 紫杉醇备案失效后，必须在七日内销毁剩余原料。"
    book, path = add_book(source_store, paragraphs=[("第一章 总则", "Heading1"),
        ("一般要求应保持记录完整。" * 3000, None), (tail, "Heading2")], table_text="唯一表格追溯条款")
    info = asyncio.run(store.ensure(book))
    chunks = store.get_chunks(book["id"])
    text = "\n".join(chunk.text for chunk in chunks)
    assert len(text) > 24_000 and tail in text
    assert text.count("唯一表格追溯条款") == 1
    assert info.fingerprint == hashlib.sha256(path.read_bytes()).hexdigest()
    assert info.chunk_count == len(chunks) and info.page_count is None
    assert info.token_count == sum(chunk.token_count for chunk in chunks)
    assert all(0 < chunk.token_count == len(chunk.text.encode("utf-8")) <= 6000 for chunk in chunks)
    assert [chunk.ordinal for chunk in chunks] == list(range(1, len(chunks) + 1))
    assert chunks[-1].heading == tail
    hits = store.search(book["id"], ["紫杉醇备案失效"], limit=3)
    assert hits and tail in hits[0].text
    assert "可提取" in info.source_scope and "表格" in info.source_scope


def test_docx_subprocess_includes_referenced_notes_in_body_order_once(source_store):
    store, _, _ = source_store
    book, path = add_book(source_store, "footnotes-and-endnotes")
    body = '''<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 报告</w:t></w:r></w:p>
      <w:p><w:r><w:t>普通报告通常在七日内提交。</w:t><w:footnoteReference w:id="2"/>
      <w:endnoteReference w:id="5"/><w:footnoteReference w:id="7"/></w:r></w:p>
      <w:p><w:r><w:t>''' + "后续正文仍适用本章规定。" * 240 + '''</w:t></w:r></w:p>
      <w:p><w:r><w:t>重复引用同一注记。</w:t><w:footnoteReference w:id="2"/></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第三章 保存</w:t></w:r></w:p>'''
    footnotes = f'''<w:footnotes xmlns:w="{W}">
      <w:footnote w:id="-1" w:type="separator"><w:p><w:r><w:t>系统分隔符不可纳入</w:t></w:r></w:p></w:footnote>
      <w:footnote w:id="0" w:type="continuationSeparator"><w:p><w:r><w:t>系统续页符不可纳入</w:t></w:r></w:p></w:footnote>
      <w:footnote w:id="7"><w:p><w:r><w:t>随后引用的脚注要求保存回执。</w:t></w:r></w:p></w:footnote>
      <w:footnote w:id="2"><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:footnoteRef/><w:t>第二章 注内标题</w:t></w:r></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>危急报告须在24小时内提交。</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:footnote>
      <w:footnote w:id="99"><w:p><w:r><w:t>未被正文引用的废弃注记。</w:t></w:r></w:p></w:footnote></w:footnotes>'''
    endnotes = f'''<w:endnotes xmlns:w="{W}"><w:endnote w:id="5"><w:p><w:r><w:endnoteRef/>
      <w:t>尾注豁免条件：完成紧急审查的情形不适用七日期限。</w:t></w:r></w:p></w:endnote></w:endnotes>'''
    write_docx_note_package(path, body, {"word/footnotes.xml": footnotes, "word/endnotes.xml": endnotes})
    info = asyncio.run(store.ensure(book))
    chunks = store.get_chunks(book["id"])
    text = "\n".join(chunk.text for chunk in chunks)
    assert "通常在七日" in text and "24小时" in text and "不适用七日期限" in text
    assert text.index("危急报告") < text.index("尾注豁免条件") < text.index("随后引用的脚注") < text.index("后续正文")
    assert text.count("危急报告") == text.count("尾注豁免条件") == 1
    assert "系统分隔符" not in text and "系统续页符" not in text and "废弃注记" not in text
    assert all(chunk.heading == "第一章 报告" for chunk in chunks if "后续正文" in chunk.text)
    assert chunks[-1].heading == "第三章 保存"
    assert "脚注" in info.source_scope and "尾注" in info.source_scope
    assert store.search(book["id"], ["危急报告"])
    assert store.search(book["id"], ["豁免条件"])


@pytest.mark.parametrize("kind", ["footnote", "endnote"])
@pytest.mark.parametrize("fault", ["missing_part", "missing_id", "malformed_xml", "duplicate_id"])
def test_docx_broken_referenced_notes_are_not_labeled_complete(tmp_path, kind, fault):
    path = tmp_path / "broken-notes.docx"
    body = f'<w:p><w:r><w:t>完整正文需要其引用注记。</w:t><w:{kind}Reference w:id="2"/></w:r></w:p>'
    identifier = "3" if fault == "missing_id" else "2"
    note = f'<w:{kind} w:id="{identifier}"><w:p><w:r><w:t>必要的例外条款。</w:t></w:r></w:p></w:{kind}>'
    xml = f'<w:{kind}s xmlns:w="{W}">{note + note if fault == "duplicate_id" else note}</w:{kind}s>'
    if fault == "malformed_xml":
        xml = xml[:-20]
    parts = {} if fault == "missing_part" else {f"word/{kind}s.xml": xml}
    write_docx_note_package(path, body, parts)
    with pytest.raises(HTTPException) as error:
        documents._parse_file(path, DOCX_TYPE)
    assert error.value.status_code == 422


@pytest.mark.parametrize("kind", ["footnote", "endnote"])
@pytest.mark.parametrize("boundary", ["xml", "combined_characters"])
def test_docx_referenced_notes_share_xml_and_document_limits(tmp_path, monkeypatch, kind, boundary):
    path = tmp_path / "large-notes.docx"
    body = f'<w:p><w:r><w:t>常规正文及其适用条件。</w:t><w:{kind}Reference w:id="2"/></w:r></w:p>'
    note_text = "注记条款。" * 100
    xml = f'<w:{kind}s xmlns:w="{W}"><w:{kind} w:id="2"><w:p><w:r><w:t>{note_text}</w:t></w:r></w:p></w:{kind}></w:{kind}s>'
    write_docx_note_package(path, body, {f"word/{kind}s.xml": xml})
    if boundary == "xml":
        monkeypatch.setattr(documents, "MAX_DOCX_XML_BYTES", 500)
    else:
        # Each part is under the character limit independently; together they exceed it.
        monkeypatch.setattr(documents, "MAX_TEXT_CHARACTERS", len(note_text) + 2)
    with pytest.raises(HTTPException) as error:
        documents._parse_file(path, DOCX_TYPE)
    assert error.value.status_code == 422 and "上限" in error.value.detail


def test_pdf_subprocess_covers_page_31_and_records_blank_pages(source_store):
    store, _, _ = source_store
    pages = [f"Page {number}. " + "Ordinary regulatory requirements. " * 35 for number in range(1, 31)]
    pages += ["Exceptional final rule: xyloquarantine requires a seven day hold.", None]
    book, _ = add_book(source_store, content_type="application/pdf", page_texts=pages)
    info = asyncio.run(store.ensure(book))
    chunks = store.get_chunks(book["id"])
    assert sum(len(chunk.text) for chunk in chunks) > 24_000
    hits = store.search(book["id"], ["xyloquarantine"])
    assert hits and hits[0].page_start <= 31 <= hits[0].page_end
    assert info.page_count == 32 and "可提取" in info.source_scope
    assert any("32" in warning for warning in info.warnings)
    assert store.search(book["id"], ["absolutelynonexistentlexeme"]) == []


def test_search_is_bounded_and_isolated_and_handles_fts_syntax(source_store):
    store, _, _ = source_store
    first, _ = add_book(source_store, "first", paragraphs=[("Xyloquarantine 唯一目标条款。" * 600, None)])
    second, _ = add_book(source_store, "second", paragraphs=[("别本文档独享秘密条款。", None)])
    asyncio.run(store.ensure(first))
    asyncio.run(store.ensure(second))
    assert len(store.search(first["id"], ['" OR * Xyloquarantine NEAR()'], limit=1)) == 1
    assert store.search(first["id"], ["独享秘密"]) == []
    assert store.search(first["id"], ["  * () "]) == []
    assert len(store.get_chunks(first["id"], offset=1, limit=1)) == 1
    assert store.get_chunks(first["id"], offset=2000, limit=2) == []
    with pytest.raises(HTTPException) as error:
        store.get_chunks(first["id"], limit=201)
    assert error.value.status_code == 422


def test_cache_hit_does_not_parse_again_and_changed_file_invalidates(source_store, monkeypatch):
    store, _, _ = source_store
    book, path = add_book(source_store)
    calls = []

    async def parse(path, content_type):
        calls.append(path)
        return documents._parse_file(path, content_type)

    monkeypatch.setattr(documents, "_parse_in_subprocess", parse)
    initial = asyncio.run(store.ensure(book))
    assert asyncio.run(store.ensure(book)) == initial and len(calls) == 1
    before = path.stat()
    write_docx(path, [("更新后的尾部条款：要求绝缘监测并立即停用。", None)])
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns + 1_000_000))
    updated = asyncio.run(store.ensure(book))
    assert updated.fingerprint != initial.fingerprint and len(calls) == 2
    assert store.search(book["id"], ["完整执行"]) == []
    assert store.search(book["id"], ["绝缘监测"])
    monkeypatch.setattr(documents, "PARSER_VERSION", documents.PARSER_VERSION + "-new")
    asyncio.run(store.ensure(book))
    assert len(calls) == 3


def test_atomic_lease_allows_only_one_parser_across_store_instances(source_store, monkeypatch):
    store, database, root = source_store
    other = documents.DocumentStore(database, root)
    book, _ = add_book(source_store)
    calls = []

    async def scenario():
        started, finish = asyncio.Event(), asyncio.Event()

        async def parse(path, content_type):
            calls.append(path)
            started.set()
            await finish.wait()
            return documents._parse_file(path, content_type)

        monkeypatch.setattr(documents, "_parse_in_subprocess", parse)
        first = asyncio.create_task(store.ensure(book))
        await started.wait()
        with pytest.raises(HTTPException) as error:
            await other.ensure(book)
        assert error.value.status_code == 503
        finish.set()
        await first

    asyncio.run(scenario())
    assert len(calls) == 1
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_leases").fetchone()[0] == 0


def test_parser_concurrency_has_a_database_wide_cap(source_store, monkeypatch):
    store, database, root = source_store
    first_book, _ = add_book(source_store, "capacity-first")
    second_book, _ = add_book(source_store, "capacity-second")
    other = documents.DocumentStore(database, root)
    monkeypatch.setattr(documents, "MAX_CONCURRENT_PARSERS", 1)
    calls = []

    async def scenario():
        started, finish = asyncio.Event(), asyncio.Event()

        async def parse(path, content_type):
            calls.append(path)
            started.set()
            await finish.wait()
            return documents._parse_file(path, content_type)

        monkeypatch.setattr(documents, "_parse_in_subprocess", parse)
        active = asyncio.create_task(store.ensure(first_book))
        await asyncio.wait_for(started.wait(), timeout=2)
        with pytest.raises(HTTPException) as error:
            await other.ensure(second_book)
        assert error.value.status_code == 503
        finish.set()
        await active

    asyncio.run(scenario())
    assert len(calls) == 1


class HangingProcess:
    def __init__(self, started):
        self.started = started
        self.finished = asyncio.Event()
        self.stdout = self
        self.returncode = None
        self.kills = self.waits = 0

    async def read(self, _size):
        self.started.set()
        await self.finished.wait()
        return b""

    def kill(self):
        self.kills += 1
        self.returncode = -9
        self.finished.set()

    async def wait(self):
        self.waits += 1
        await self.finished.wait()
        return self.returncode


@pytest.mark.parametrize("cancel", [True, False])
def test_cancel_or_timeout_kills_and_waits_child_and_releases_lease(source_store, monkeypatch, cancel):
    store, database, _ = source_store
    book, _ = add_book(source_store)

    async def scenario():
        started = asyncio.Event()
        process = HangingProcess(started)

        async def create(*args, **kwargs):
            assert args[:4] == (documents.sys.executable, "-m", "server.app.library_documents", "--parse")
            assert kwargs["stderr"] == asyncio.subprocess.DEVNULL
            if os.name == "nt":
                assert kwargs["creationflags"] & 0x08000000
            return process

        monkeypatch.setattr(documents.asyncio, "create_subprocess_exec", create)
        if not cancel:
            monkeypatch.setattr(documents, "MAX_PARSE_SECONDS", 0.1)
        task = asyncio.create_task(store.ensure(book))
        await asyncio.wait_for(started.wait(), timeout=2)
        if cancel:
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        else:
            with pytest.raises(HTTPException) as error:
                await task
            assert error.value.status_code == 504
        assert process.kills == 1 and process.waits >= 1

    asyncio.run(scenario())
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_leases").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM library_document_chunks").fetchone()[0] == 0


def test_stdout_limit_kills_child_and_releases_lease(source_store, monkeypatch):
    store, database, _ = source_store
    book, _ = add_book(source_store)

    async def scenario():
        class OutputProcess(HangingProcess):
            async def read(self, _size):
                return b"unbounded document output"

        process = OutputProcess(asyncio.Event())

        async def create(*_args, **_kwargs):
            return process

        monkeypatch.setattr(documents.asyncio, "create_subprocess_exec", create)
        monkeypatch.setattr(documents, "MAX_PARSE_OUTPUT_BYTES", 10)
        with pytest.raises(HTTPException) as error:
            await store.ensure(book)
        assert error.value.status_code == 422 and "输出" in error.value.detail
        assert process.kills == 1 and process.waits == 1

    asyncio.run(scenario())
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_leases").fetchone()[0] == 0


def test_cancellation_while_spawning_waits_for_handle_and_reaps_child(source_store, monkeypatch):
    store, database, _ = source_store
    book, _ = add_book(source_store)

    async def scenario():
        started, finish = asyncio.Event(), asyncio.Event()
        process = HangingProcess(asyncio.Event())

        async def create(*_args, **_kwargs):
            started.set()
            await finish.wait()
            return process

        monkeypatch.setattr(documents.asyncio, "create_subprocess_exec", create)
        task = asyncio.create_task(store.ensure(book))
        await asyncio.wait_for(started.wait(), timeout=2)
        task.cancel()
        finish.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert process.kills == 1 and process.waits == 1

    asyncio.run(scenario())
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_leases").fetchone()[0] == 0


def test_file_change_while_parsing_cannot_replace_valid_cache(source_store, monkeypatch):
    store, database, _ = source_store
    book, path = add_book(source_store)
    asyncio.run(store.ensure(book))
    old_chunks = store.get_chunks(book["id"])
    write_docx(path, [("新正文需要重新解析。", None)])

    async def parse(path, content_type):
        parsed = documents._parse_file(path, content_type)
        write_docx(path, [("解析期间再次变更的正文。", None)])
        return parsed

    monkeypatch.setattr(documents, "_parse_in_subprocess", parse)
    with pytest.raises(HTTPException) as error:
        asyncio.run(store.ensure(book))
    assert error.value.status_code == 409
    assert store.get_chunks(book["id"]) == old_chunks
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_leases").fetchone()[0] == 0


def test_failed_rebuild_preserves_cache_and_expired_lease_can_be_reclaimed(source_store, monkeypatch):
    store, database, _ = source_store
    book, path = add_book(source_store)
    asyncio.run(store.ensure(book))
    old_chunks = store.get_chunks(book["id"])
    write_docx(path, [("变更后的文本。", None)])
    with database() as db:
        db.execute("INSERT INTO library_document_leases(book_id,lease_token,lease_until) VALUES(?,?,0)", (book["id"], "expired"))

    async def fail(*_args):
        raise HTTPException(422, "明确解析失败")

    monkeypatch.setattr(documents, "_parse_in_subprocess", fail)
    with pytest.raises(HTTPException, match="明确解析失败"):
        asyncio.run(store.ensure(book))
    assert store.get_chunks(book["id"]) == old_chunks
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_leases").fetchone()[0] == 0


@pytest.mark.parametrize("hard_delete", [True, False])
def test_delete_removes_chunks_and_fts_even_with_legacy_foreign_keys_off(source_store, hard_delete):
    store, database, _ = source_store
    book, _ = add_book(source_store)
    asyncio.run(store.ensure(book))
    if hard_delete:
        with database() as db:
            db.execute("PRAGMA foreign_keys=OFF")
            db.execute("DELETE FROM library_books WHERE id=?", (book["id"],))
    else:
        store.delete(book["id"])
    assert store.get_chunks(book["id"]) == []
    assert store.search(book["id"], ["执行要求"]) == []
    with database() as db:
        assert db.execute("SELECT COUNT(*) FROM library_document_sources").fetchone()[0] == 0


def test_invalid_paths_and_file_size_are_rejected_before_parsing(source_store, monkeypatch):
    store, _, _ = source_store
    book, _ = add_book(source_store)
    for name in ("../outside.docx", "..\\outside.docx", "D:/outside.docx"):
        with pytest.raises(HTTPException) as error:
            asyncio.run(store.ensure({**book, "stored_filename": name}))
        assert error.value.status_code == 422
    monkeypatch.setattr(documents, "MAX_FILE_BYTES", 1)
    with pytest.raises(HTTPException) as error:
        asyncio.run(store.ensure(book))
    assert error.value.status_code == 422


@pytest.mark.parametrize("boundary", ["pages", "characters", "chunks", "docx_xml"])
def test_resource_limits_report_422_without_partial_document(tmp_path, monkeypatch, boundary):
    path = tmp_path / "source.pdf"
    write_pdf(path, ["placeholder"])
    if boundary == "docx_xml":
        path = tmp_path / "source.docx"
        write_docx(path, [("完整正文", None)])
        monkeypatch.setattr(documents, "MAX_DOCX_XML_BYTES", 20)
        content_type = DOCX_TYPE
    else:
        class Page:
            def extract_text(self):
                return "Regulatory text. " * 100

        class Reader:
            def __init__(self, _path):
                self.pages = [Page(), Page()]

        monkeypatch.setattr(documents, "PdfReader", Reader)
        if boundary == "pages":
            monkeypatch.setattr(documents, "MAX_PDF_PAGES", 1)
        elif boundary == "characters":
            monkeypatch.setattr(documents, "MAX_TEXT_CHARACTERS", 20)
        else:
            monkeypatch.setattr(documents, "MAX_CHUNK_BYTES", 20)
            monkeypatch.setattr(documents, "MAX_CHUNKS", 1)
        content_type = "application/pdf"
    with pytest.raises(HTTPException) as error:
        documents._parse_file(path, content_type)
    assert error.value.status_code == 422
    assert any(word in str(error.value.detail) for word in ("上限", "超过", "安全"))


def test_pdf_without_extractable_text_is_422(source_store):
    store, _, _ = source_store
    book, _ = add_book(source_store, content_type="application/pdf", page_texts=[None, None])
    with pytest.raises(HTTPException) as error:
        asyncio.run(store.ensure(book))
    assert error.value.status_code == 422 and "文字" in error.value.detail
