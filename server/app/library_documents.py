"""Complete document sources with bounded parsing, atomic caching and local FTS.

Only server-side library rows are accepted by DocumentStore. Callers retain
responsibility for authorizing access to those rows before reading any chunks.
"""
from __future__ import annotations

import argparse
import asyncio
from dataclasses import dataclass
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time
from typing import Callable, ContextManager, Mapping
import uuid
from xml.etree import ElementTree
import zipfile

from fastapi import HTTPException
from pypdf import PdfReader


PARSER_VERSION = "2"
MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_PDF_PAGES = 1000
MAX_TEXT_CHARACTERS = 2_000_000
MAX_CHUNKS = 2000
MAX_CHUNK_BYTES = 6000
MAX_DOCX_XML_BYTES = 5 * 1024 * 1024
MAX_PARSE_SECONDS = 60
MAX_PARSE_OUTPUT_BYTES = 16 * 1024 * 1024
MAX_PARSE_MEMORY_BYTES = 768 * 1024 * 1024
MAX_CONCURRENT_PARSERS = 2
LEASE_SECONDS = 90
MAX_HEADING_CHARACTERS = 200
MAX_SEARCH_QUERIES = 8
MAX_QUERY_CHARACTERS = 2000
MAX_QUERY_TERMS = 256
DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_NOTE_LABELS = {"footnote": "脚注", "endnote": "尾注"}
_TERMS = re.compile(r"[a-z0-9]+|[\u3400-\u9fff\U00020000-\U0002fa1f]+", re.IGNORECASE)
_HEADING = re.compile(r"^(?:第[零一二三四五六七八九十百千万两〇\d]+[编部章节条]|[一二三四五六七八九十]+[、.]|\d+(?:\.\d+){1,4}\s)")
_SENTENCE_END = re.compile(r"[。！？；.!?;\n](?:[ \t]+|$)?")
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DocumentInfo:
    book_id: str
    fingerprint: str
    chunk_count: int
    token_count: int
    page_count: int | None
    source_scope: str
    warnings: list[str]


@dataclass(frozen=True)
class Chunk:
    book_id: str
    ordinal: int
    text: str
    heading: str
    page_start: int | None
    page_end: int | None
    token_count: int


def init_schema(db: sqlite3.Connection) -> None:
    db.executescript("""
      CREATE TABLE IF NOT EXISTS library_document_sources (
        book_id TEXT PRIMARY KEY REFERENCES library_books(id) ON DELETE CASCADE,
        stored_filename TEXT NOT NULL, file_size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
        content_type TEXT NOT NULL, parser_version TEXT NOT NULL, fingerprint TEXT NOT NULL,
        chunk_count INTEGER NOT NULL, token_count INTEGER NOT NULL, page_count INTEGER,
        source_scope TEXT NOT NULL, warnings TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS library_document_leases (
        book_id TEXT PRIMARY KEY REFERENCES library_books(id) ON DELETE CASCADE,
        lease_token TEXT NOT NULL, lease_until REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS library_document_lease_expiry ON library_document_leases(lease_until);
      CREATE TABLE IF NOT EXISTS library_document_chunks (
        id INTEGER PRIMARY KEY, book_id TEXT NOT NULL REFERENCES library_document_sources(book_id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL, text TEXT NOT NULL, heading TEXT NOT NULL,
        page_start INTEGER, page_end INTEGER, token_count INTEGER NOT NULL,
        book_key TEXT NOT NULL, tokens TEXT NOT NULL, UNIQUE(book_id,ordinal)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS library_document_fts USING fts5(
        book_key, tokens, content='library_document_chunks', content_rowid='id', tokenize='unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS library_document_chunk_insert AFTER INSERT ON library_document_chunks BEGIN
        INSERT INTO library_document_fts(rowid,book_key,tokens) VALUES(new.id,new.book_key,new.tokens);
      END;
      CREATE TRIGGER IF NOT EXISTS library_document_chunk_delete AFTER DELETE ON library_document_chunks BEGIN
        INSERT INTO library_document_fts(library_document_fts,rowid,book_key,tokens)
          VALUES('delete',old.id,old.book_key,old.tokens);
      END;
      CREATE TRIGGER IF NOT EXISTS library_document_source_delete BEFORE DELETE ON library_document_sources BEGIN
        DELETE FROM library_document_chunks WHERE book_id=old.book_id;
      END;
      CREATE TRIGGER IF NOT EXISTS library_document_book_delete BEFORE DELETE ON library_books BEGIN
        DELETE FROM library_document_sources WHERE book_id=old.id;
        DELETE FROM library_document_leases WHERE book_id=old.id;
      END;
    """)


def _terms(text: str):
    for match in _TERMS.finditer(text.lower()):
        word = match.group()
        if word[0].isascii() or len(word) == 1:
            yield word
        else:
            # Spaces keep adjacent Chinese bigrams separate for SQLite's tokenizer.
            yield from (word[index:index + 2] for index in range(len(word) - 1))


def _book_key(book_id: str) -> str:
    return "d" + hashlib.sha256(book_id.encode("utf-8")).hexdigest()


def _row_info(row) -> DocumentInfo:
    return DocumentInfo(row["book_id"], row["fingerprint"], row["chunk_count"], row["token_count"],
                        row["page_count"], row["source_scope"], json.loads(row["warnings"]))


def _row_chunk(row) -> Chunk:
    return Chunk(row["book_id"], row["ordinal"], row["text"], row["heading"],
                 row["page_start"], row["page_end"], row["token_count"])


class DocumentStore:
    def __init__(self, database_factory: Callable[[], ContextManager[sqlite3.Connection]], upload_directory: Path):
        self.database = database_factory
        self.upload_directory = Path(upload_directory).resolve()

    def _snapshot(self, book: Mapping) -> tuple[Path, tuple[int, int]]:
        filename = book["stored_filename"]
        if (not isinstance(filename, str) or not filename or filename in {".", ".."}
                or len(filename) > 255 or any(char in filename for char in ("/", "\\", ":", "\0"))):
            raise HTTPException(422, "法规文件路径无效")
        try:
            path = (self.upload_directory / filename).resolve(strict=True)
            if path.parent != self.upload_directory:
                raise HTTPException(422, "法规文件路径不在上传目录内")
            if not path.is_file():
                raise HTTPException(410, "法规文件已不可用")
            stat = path.stat()
        except (OSError, RuntimeError):
            raise HTTPException(410, "法规文件已不可用") from None
        if stat.st_size <= 0 or stat.st_size > MAX_FILE_BYTES:
            raise HTTPException(422, "法规文件为空或超过 50 MB 解析上限")
        return path, (stat.st_size, stat.st_mtime_ns)

    @staticmethod
    def _verify_book(db: sqlite3.Connection, book: Mapping) -> None:
        row = db.execute("SELECT stored_filename,content_type,deleted_at FROM library_books WHERE id=?", (book["id"],)).fetchone()
        if not row or row["deleted_at"] is not None:
            raise HTTPException(410, "法规文件已不可用")
        if row["stored_filename"] != book["stored_filename"] or row["content_type"] != book["content_type"]:
            raise HTTPException(409, "法规文件已变更，请重新读取")

    async def ensure(self, book: Mapping) -> DocumentInfo:
        if book["content_type"] not in {"application/pdf", DOCX_TYPE}:
            raise HTTPException(422, "仅支持 PDF 或 DOCX 法规正文")
        path, snapshot = self._snapshot(book)
        book_id, lease_token = book["id"], uuid.uuid4().hex
        now = time.time()
        with self.database() as db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN IMMEDIATE")
            self._verify_book(db, book)
            cached = db.execute("SELECT * FROM library_document_sources WHERE book_id=?", (book_id,)).fetchone()
            if (cached and cached["stored_filename"] == book["stored_filename"]
                    and cached["content_type"] == book["content_type"] and cached["parser_version"] == PARSER_VERSION
                    and (cached["file_size"], cached["mtime_ns"]) == snapshot):
                return _row_info(cached)
            active = db.execute("SELECT lease_until FROM library_document_leases WHERE book_id=?", (book_id,)).fetchone()
            if active and active["lease_until"] > now:
                raise HTTPException(503, "此法规正文正在解析，请稍后重试", headers={"Retry-After": "3"})
            # A database claim also caps parsing across server processes, without a waiting queue.
            active_count = len(db.execute("SELECT book_id FROM library_document_leases WHERE lease_until>? LIMIT ?",
                                         (now, MAX_CONCURRENT_PARSERS)).fetchall())
            if active_count >= MAX_CONCURRENT_PARSERS:
                raise HTTPException(503, "法规正文解析繁忙，请稍后重试", headers={"Retry-After": "3"})
            db.execute("""INSERT INTO library_document_leases(book_id,lease_token,lease_until) VALUES(?,?,?)
              ON CONFLICT(book_id) DO UPDATE SET lease_token=excluded.lease_token,lease_until=excluded.lease_until""",
                       (book_id, lease_token, now + LEASE_SECONDS))
        try:
            parsed = await _parse_in_subprocess(path, book["content_type"])
            _validate_result(parsed)
            with self.database() as db:
                db.row_factory = sqlite3.Row
                db.execute("BEGIN IMMEDIATE")
                lease = db.execute("SELECT lease_token,lease_until FROM library_document_leases WHERE book_id=?", (book_id,)).fetchone()
                if not lease or lease["lease_token"] != lease_token or lease["lease_until"] <= time.time():
                    raise HTTPException(503, "正文解析租约已失效，请重试")
                self._verify_book(db, book)
                current_path, current_snapshot = self._snapshot(book)
                if current_path != path or current_snapshot != snapshot:
                    raise HTTPException(409, "法规文件在解析期间发生变更，请重试")
                # Keep the previous complete source visible until metadata, chunks and FTS all commit.
                db.execute("""INSERT INTO library_document_sources
                  (book_id,stored_filename,file_size,mtime_ns,content_type,parser_version,fingerprint,chunk_count,
                   token_count,page_count,source_scope,warnings) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                  ON CONFLICT(book_id) DO UPDATE SET stored_filename=excluded.stored_filename,
                    file_size=excluded.file_size,mtime_ns=excluded.mtime_ns,content_type=excluded.content_type,
                    parser_version=excluded.parser_version,fingerprint=excluded.fingerprint,
                    chunk_count=excluded.chunk_count,token_count=excluded.token_count,page_count=excluded.page_count,
                    source_scope=excluded.source_scope,warnings=excluded.warnings""",
                           (book_id, book["stored_filename"], *snapshot, book["content_type"], PARSER_VERSION,
                            parsed["fingerprint"], parsed["chunk_count"], parsed["token_count"], parsed["page_count"],
                            parsed["source_scope"], json.dumps(parsed["warnings"], ensure_ascii=False)))
                db.execute("DELETE FROM library_document_chunks WHERE book_id=?", (book_id,))
                key = _book_key(book_id)
                db.executemany("""INSERT INTO library_document_chunks
                  (book_id,ordinal,text,heading,page_start,page_end,token_count,book_key,tokens)
                  VALUES(?,?,?,?,?,?,?,?,?)""", ((book_id, chunk["ordinal"], chunk["text"], chunk["heading"],
                    chunk["page_start"], chunk["page_end"], chunk["token_count"], key,
                    " ".join(_terms(chunk["text"]))) for chunk in parsed["chunks"]))
                db.execute("DELETE FROM library_document_leases WHERE book_id=? AND lease_token=?", (book_id, lease_token))
            return DocumentInfo(book_id, parsed["fingerprint"], parsed["chunk_count"], parsed["token_count"],
                                parsed["page_count"], parsed["source_scope"], parsed["warnings"])
        except BaseException:
            self._release_lease(book_id, lease_token)
            raise

    def _release_lease(self, book_id: str, lease_token: str) -> None:
        try:
            with self.database() as db:
                db.execute("DELETE FROM library_document_leases WHERE book_id=? AND lease_token=?", (book_id, lease_token))
        except sqlite3.Error:
            # An unavailable database cannot be repaired by retrying in the cancellation path.
            # The short lease expiry still permits later requests to recover.
            logger.warning("Could not release a document parsing lease; it will expire automatically")

    def get_chunks(self, book_id: str, *, offset: int = 0, limit: int = 200) -> list[Chunk]:
        if type(offset) is not int or type(limit) is not int or offset < 0 or not 1 <= limit <= 200:
            raise HTTPException(422, "正文分页 offset 必须非负，limit 必须在 1 至 200 之间")
        if offset >= MAX_CHUNKS:
            return []
        with self.database() as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""SELECT book_id,ordinal,text,heading,page_start,page_end,token_count
              FROM library_document_chunks WHERE book_id=? ORDER BY ordinal LIMIT ? OFFSET ?""", (book_id, limit, offset)).fetchall()
        return [_row_chunk(row) for row in rows]

    def search(self, book_id: str, queries: list[str], *, limit: int = 12) -> list[Chunk]:
        if type(limit) is not int or not 1 <= limit <= 50:
            raise HTTPException(422, "正文检索 limit 必须在 1 至 50 之间")
        if (not isinstance(queries, list) or len(queries) > MAX_SEARCH_QUERIES
                or any(not isinstance(query, str) or len(query) > MAX_QUERY_CHARACTERS for query in queries)):
            raise HTTPException(422, "正文检索最多支持 8 条查询，每条最多 2000 字")
        terms = list(dict.fromkeys(term for query in queries for term in _terms(query)))
        if len(terms) > MAX_QUERY_TERMS:
            raise HTTPException(422, "正文检索词超过 256 个，请缩短查询")
        if not terms:
            return []
        expression = 'book_key : "' + _book_key(book_id) + '" AND tokens : ('
        expression += " OR ".join('"' + term + '"' for term in terms) + ")"
        with self.database() as db:
            db.row_factory = sqlite3.Row
            if getattr(db, "is_postgres", False):
                rows = db.execute("""SELECT book_id,ordinal,text,heading,page_start,page_end,token_count
                  FROM library_document_chunks, to_tsquery('simple', ?) AS query
                  WHERE book_id=? AND to_tsvector('simple', tokens) @@ query
                  ORDER BY ts_rank_cd(to_tsvector('simple',tokens),query) DESC, ordinal LIMIT ?""",
                                  (" | ".join(terms), book_id, limit)).fetchall()
                return [_row_chunk(row) for row in rows]
            rows = db.execute("""SELECT c.book_id,c.ordinal,c.text,c.heading,c.page_start,c.page_end,c.token_count
              FROM library_document_fts JOIN library_document_chunks c ON c.id=library_document_fts.rowid
              WHERE library_document_fts MATCH ? AND c.book_id=?
              ORDER BY bm25(library_document_fts,0.0,1.0),c.ordinal LIMIT ?""", (expression, book_id, limit)).fetchall()
        return [_row_chunk(row) for row in rows]

    def delete(self, book_id: str) -> None:
        with self.database() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM library_document_sources WHERE book_id=?", (book_id,))
            db.execute("DELETE FROM library_document_leases WHERE book_id=?", (book_id,))


class _Chunks:
    def __init__(self):
        self.chunks: list[dict] = []
        self.text = ""
        self.bytes = self.characters = 0
        self.heading = ""
        self.page_start = self.page_end = None

    def _flush(self) -> None:
        if not self.text:
            return
        if len(self.chunks) >= MAX_CHUNKS:
            raise HTTPException(422, f"正文超过 {MAX_CHUNKS} 块解析上限，请拆分文件")
        self.chunks.append({"ordinal": len(self.chunks) + 1, "text": self.text, "heading": self.heading,
                            "page_start": self.page_start, "page_end": self.page_end, "token_count": self.bytes})
        self.text, self.bytes = "", 0
        self.page_start = self.page_end = None

    def add(self, text: str, page: int | None, heading: bool = False) -> None:
        text = text.strip()
        if not text:
            return
        self.characters += len(text) + (2 if self.characters else 0)
        if self.characters > MAX_TEXT_CHARACTERS:
            raise HTTPException(422, f"正文超过 {MAX_TEXT_CHARACTERS:,} 字符解析上限，请拆分文件")
        if heading:
            self._flush()
            self.heading = text[:MAX_HEADING_CHARACTERS]
        for piece in _split_paragraph(text):
            piece_size = len(piece.encode("utf-8"))
            separator = "\n\n" if self.text else ""
            if self.bytes + len(separator) + piece_size > MAX_CHUNK_BYTES:
                self._flush()
                separator = ""
            self.text += separator + piece
            self.bytes += len(separator) + piece_size
            if page is not None:
                self.page_start = page if self.page_start is None else self.page_start
                self.page_end = page

    def finish(self) -> list[dict]:
        self._flush()
        if not self.chunks:
            raise HTTPException(422, "文件没有可提取的文字，请使用含文字的 PDF 或 DOCX")
        return self.chunks


def _split_paragraph(text: str):
    encoded = text.encode("utf-8")
    start = 0
    while len(encoded) - start > MAX_CHUNK_BYTES:
        prefix = encoded[start:start + MAX_CHUNK_BYTES].decode("utf-8", errors="ignore")
        end = len(prefix)
        # Prefer a nearby sentence boundary, but do not create tiny fragments for long lines.
        for boundary in _SENTENCE_END.finditer(prefix):
            if boundary.end() >= len(prefix) // 2:
                end = boundary.end()
        if end == 0:
            raise HTTPException(422, "正文块字节上限不足以容纳文字")
        piece = prefix[:end]
        start += len(piece.encode("utf-8"))
        if piece.strip():
            yield piece.strip()
    remaining = encoded[start:].decode("utf-8").strip()
    if remaining:
        yield remaining


def _is_heading(text: str) -> bool:
    return len(text) <= MAX_HEADING_CHARACTERS and bool(_HEADING.match(text))


def _pdf_paragraphs(text: str):
    # PDF extractors often separate headings with a single line break.
    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n").replace("\r", "\n")):
        pending = []
        for line in block.split("\n"):
            if _is_heading(line.strip()):
                if pending:
                    yield "\n".join(pending), False
                    pending = []
                yield line.strip(), True
            else:
                pending.append(line)
        if pending:
            yield "\n".join(pending), False


def _read_xml(archive: zipfile.ZipFile, name: str):
    member = archive.getinfo(name)
    if member.file_size > MAX_DOCX_XML_BYTES:
        raise HTTPException(422, "DOCX XML 超过 5 MB 安全上限")
    with archive.open(member) as stream:
        raw = stream.read(MAX_DOCX_XML_BYTES + 1)
    if len(raw) > MAX_DOCX_XML_BYTES or b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        raise HTTPException(422, "DOCX XML 超过安全限制或包含不允许的实体声明")
    return ElementTree.fromstring(raw)


def _docx_heading_styles(archive: zipfile.ZipFile) -> set[str]:
    if "word/styles.xml" not in archive.namelist():
        return set()
    root = _read_xml(archive, "word/styles.xml")
    headings, parents = set(), {}
    for style in root.iter(_WORD_NS + "style"):
        name = style.find(_WORD_NS + "name")
        based_on = style.find(_WORD_NS + "basedOn")
        style_id = style.get(_WORD_NS + "styleId", "")
        display = name.get(_WORD_NS + "val", "") if name is not None else ""
        if (re.match(r"(?:heading|标题)\s*\d", display, re.IGNORECASE)
                or style.find(f"{_WORD_NS}pPr/{_WORD_NS}outlineLvl") is not None):
            headings.add(style_id)
        if based_on is not None:
            parents[style_id] = based_on.get(_WORD_NS + "val", "")
    # Word supports nine heading levels; cap inheritance traversal for malformed style graphs.
    for _ in range(9):
        inherited = {style_id for style_id, parent in parents.items() if parent in headings}
        if inherited.issubset(headings):
            break
        headings.update(inherited)
    return headings


def _note_id(node) -> str:
    value = node.get(_WORD_NS + "id", "")
    if not re.fullmatch(r"[+-]?[0-9]{1,10}", value):
        raise HTTPException(422, "DOCX 注记引用编号无效")
    return str(int(value))


def _paragraph_text(paragraph, references: list[tuple[str, str]] | None = None) -> str:
    parts = []

    def visit(node):
        for child in node:
            if child.tag == _WORD_NS + "p":
                # Textboxes may nest paragraphs; the outer body iterator visits them separately.
                continue
            if child.tag == _WORD_NS + "t":
                parts.append(child.text or "")
            elif child.tag == _WORD_NS + "tab":
                parts.append("\t")
            elif child.tag in {_WORD_NS + "br", _WORD_NS + "cr"}:
                parts.append("\n")
            elif child.tag in {_WORD_NS + "footnoteReference", _WORD_NS + "endnoteReference"}:
                kind = child.tag[len(_WORD_NS):-len("Reference")]
                identifier = _note_id(child)
                parts.append(f"[{_NOTE_LABELS[kind]} {identifier}]")
                if references is not None:
                    references.append((kind, identifier))
            else:
                visit(child)

    visit(paragraph)
    return "".join(parts)


def _read_docx_notes(archive: zipfile.ZipFile, kind: str) -> dict[str, ElementTree.Element]:
    try:
        root = _read_xml(archive, f"word/{kind}s.xml")
    except KeyError:
        raise HTTPException(422, f"DOCX 正文引用的{_NOTE_LABELS[kind]}文件缺失") from None
    if root.tag != _WORD_NS + kind + "s":
        raise HTTPException(422, f"DOCX {_NOTE_LABELS[kind]}文件结构无效")
    notes = {}
    for note in root.findall(_WORD_NS + kind):
        if note.get(_WORD_NS + "type") in {"separator", "continuationSeparator", "continuationNotice"}:
            continue
        identifier = _note_id(note)
        if identifier in notes:
            raise HTTPException(422, f"DOCX {_NOTE_LABELS[kind]}编号重复，无法确定引用原文")
        notes[identifier] = note
    return notes


def _append_docx_notes(archive, references, chunks, note_parts, seen) -> None:
    for kind, identifier in references:
        key = (kind, identifier)
        if key in seen:
            continue
        if kind not in note_parts:
            note_parts[kind] = _read_docx_notes(archive, kind)
        note = note_parts[kind].get(identifier)
        if note is None:
            raise HTTPException(422, f"DOCX 正文引用的{_NOTE_LABELS[kind]}不存在或属于系统分隔注记")
        has_text = False
        for paragraph in note.iter(_WORD_NS + "p"):
            nested_references: list[tuple[str, str]] = []
            text = _paragraph_text(paragraph, nested_references).strip()
            if nested_references:
                raise HTTPException(422, "DOCX 注记包含不支持的嵌套注记引用，无法完整解析")
            if text:
                prefix = f"[{_NOTE_LABELS[kind]} {identifier}]\n" if not has_text else ""
                # Notes belong to the referencing body section. Their local heading
                # styles must not replace the heading of subsequent body paragraphs.
                chunks.add(prefix + text, None)
                has_text = True
        if not has_text:
            raise HTTPException(422, f"DOCX 引用的{_NOTE_LABELS[kind]}没有可提取的文字")
        seen.add(key)


def _extract_docx(path: Path, chunks: _Chunks) -> None:
    try:
        with zipfile.ZipFile(path) as archive:
            members = archive.infolist()
            if (len(members) > 500 or sum(member.file_size for member in members) > 100 * 1024 * 1024
                    or {"[Content_Types].xml", "word/document.xml"}.difference(archive.namelist())):
                raise HTTPException(422, "DOCX 文件超过安全限制或结构无效")
            root = _read_xml(archive, "word/document.xml")
            heading_styles = _docx_heading_styles(archive)
            body = root.find(_WORD_NS + "body")
            if body is None:
                raise HTTPException(422, "DOCX 正文结构无效")
            note_parts: dict[str, dict[str, ElementTree.Element]] = {}
            seen_notes: set[tuple[str, str]] = set()
            # A single document-order walk includes table cells exactly once.
            for paragraph in body.iter(_WORD_NS + "p"):
                references: list[tuple[str, str]] = []
                text = _paragraph_text(paragraph, references)
                style = paragraph.find(f"{_WORD_NS}pPr/{_WORD_NS}pStyle")
                style_id = style.get(_WORD_NS + "val", "") if style is not None else ""
                is_heading = bool(re.match(r"(?:heading|标题)\s*\d", style_id, re.IGNORECASE))
                is_heading = is_heading or style_id in heading_styles or _is_heading(text.strip())
                is_heading = is_heading or paragraph.find(f"{_WORD_NS}pPr/{_WORD_NS}outlineLvl") is not None
                chunks.add(text, None, is_heading)
                _append_docx_notes(archive, references, chunks, note_parts, seen_notes)
    except HTTPException:
        raise
    except (OSError, KeyError, ValueError, RuntimeError, zipfile.BadZipFile, ElementTree.ParseError, RecursionError):
        raise HTTPException(422, "DOCX 正文无法读取，请检查文件是否有效") from None


def _parse_file(path: Path, content_type: str) -> dict:
    try:
        if not 0 < path.stat().st_size <= MAX_FILE_BYTES:
            raise HTTPException(422, "法规文件为空或超过 50 MB 解析上限")
        digest = hashlib.sha256()
        file_bytes = 0
        with path.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                file_bytes += len(block)
                if file_bytes > MAX_FILE_BYTES:
                    raise HTTPException(422, "法规文件超过 50 MB 解析上限")
                digest.update(block)
    except OSError:
        raise HTTPException(410, "法规文件已不可用") from None
    chunks = _Chunks()
    warnings: list[str] = []
    page_count = None
    if content_type == "application/pdf":
        try:
            reader = PdfReader(path)
            page_count = len(reader.pages)
            if page_count > MAX_PDF_PAGES:
                raise HTTPException(422, f"PDF 超过 {MAX_PDF_PAGES} 页解析上限，请拆分文件")
            extracted_pages = 0
            raw_characters = 0
            for number, page in enumerate(reader.pages, start=1):
                try:
                    text = page.extract_text() or ""
                except MemoryError:
                    raise HTTPException(422, "PDF 解析内存超过 768 MiB 安全上限，请拆分文件") from None
                except Exception:
                    warnings.append(f"第 {number} 页文字提取失败，该页未纳入正文。")
                    continue
                raw_characters += len(text)
                if raw_characters > MAX_TEXT_CHARACTERS:
                    raise HTTPException(422, f"正文超过 {MAX_TEXT_CHARACTERS:,} 字符解析上限，请拆分文件")
                if not text.strip():
                    warnings.append(f"第 {number} 页未提取到文字，可能为扫描页或空白页。")
                    continue
                extracted_pages += 1
                for paragraph, heading in _pdf_paragraphs(text):
                    chunks.add(paragraph, number, heading)
            scope = f"全部 {page_count} 页中的可提取正文（{extracted_pages} 页含文字；不含图片及无法提取的内容）"
        except HTTPException:
            raise
        except MemoryError:
            raise HTTPException(422, "PDF 解析内存超过 768 MiB 安全上限，请拆分文件") from None
        except Exception:
            raise HTTPException(422, "PDF 正文无法提取，请使用含可复制文字的 PDF 或 DOCX") from None
    elif content_type == DOCX_TYPE:
        _extract_docx(path, chunks)
        scope = "全部可提取的 DOCX 正文（含表格及正文引用的脚注、尾注；不含图片、批注和页眉页脚）"
    else:
        raise HTTPException(422, "仅支持 PDF 或 DOCX 法规正文")
    result_chunks = chunks.finish()
    return {"fingerprint": digest.hexdigest(), "chunk_count": len(result_chunks),
            "token_count": sum(chunk["token_count"] for chunk in result_chunks), "page_count": page_count,
            "source_scope": scope, "warnings": warnings, "chunks": result_chunks}


def _validate_result(parsed) -> None:
    def require(condition):
        if not condition:
            raise ValueError

    try:
        require(isinstance(parsed, dict) and re.fullmatch(r"[0-9a-f]{64}", parsed["fingerprint"]))
        chunks = parsed["chunks"]
        require(isinstance(chunks, list) and 0 < len(chunks) <= MAX_CHUNKS)
        require(type(parsed["chunk_count"]) is int and parsed["chunk_count"] == len(chunks))
        page_count = parsed["page_count"]
        require(page_count is None or type(page_count) is int and 0 < page_count <= MAX_PDF_PAGES)
        require(isinstance(parsed["source_scope"], str) and 0 < len(parsed["source_scope"]) <= 500)
        require(isinstance(parsed["warnings"], list) and len(parsed["warnings"]) <= MAX_PDF_PAGES)
        require(all(isinstance(warning, str) and len(warning) <= 300 for warning in parsed["warnings"]))
        total = characters = 0
        for ordinal, chunk in enumerate(chunks, 1):
            require(isinstance(chunk, dict) and type(chunk["ordinal"]) is int and chunk["ordinal"] == ordinal)
            require(isinstance(chunk["text"], str) and chunk["text"].strip())
            require(isinstance(chunk["heading"], str) and len(chunk["heading"]) <= MAX_HEADING_CHARACTERS)
            size = len(chunk["text"].encode("utf-8"))
            require(type(chunk["token_count"]) is int and 0 < chunk["token_count"] == size <= MAX_CHUNK_BYTES)
            if page_count is None:
                require(chunk["page_start"] is None and chunk["page_end"] is None)
            else:
                require(type(chunk["page_start"]) is int and type(chunk["page_end"]) is int)
                require(1 <= chunk["page_start"] <= chunk["page_end"] <= page_count)
            total += size
            characters += len(chunk["text"])
        require(characters <= MAX_TEXT_CHARACTERS)
        require(type(parsed["token_count"]) is int and parsed["token_count"] == total)
    except (ValueError, KeyError, TypeError, UnicodeError):
        raise HTTPException(422, "正文解析结果无效或超过处理上限") from None


async def _stop_process(process) -> None:
    if process.returncode is None:
        try:
            process.kill()
        except ProcessLookupError:
            pass
    await asyncio.shield(process.wait())


async def _parse_in_subprocess(path: Path, content_type: str) -> dict:
    async def run():
        options = {"cwd": str(Path(__file__).resolve().parents[2]), "stdin": asyncio.subprocess.DEVNULL,
                   "stdout": asyncio.subprocess.PIPE, "stderr": asyncio.subprocess.DEVNULL, "limit": 64 * 1024}
        if os.name == "nt":
            options["creationflags"] = subprocess.CREATE_NO_WINDOW
        starting = asyncio.create_task(asyncio.create_subprocess_exec(
            sys.executable, "-m", "server.app.library_documents", "--parse", str(path),
            "--content-type", content_type, **options))
        try:
            process = await asyncio.shield(starting)
        except asyncio.CancelledError:
            # Cancellation can land after the OS starts a process but before asyncio returns its handle.
            process = await starting
            await _stop_process(process)
            raise
        try:
            output = bytearray()
            while block := await process.stdout.read(64 * 1024):
                if len(output) + len(block) > MAX_PARSE_OUTPUT_BYTES:
                    raise HTTPException(422, "正文解析输出超过安全上限")
                output.extend(block)
            await process.wait()
            try:
                result = json.loads(output.decode("utf-8"))
            except (ValueError, UnicodeError):
                raise HTTPException(422, "正文解析进程未返回有效结果") from None
            if isinstance(result, dict) and "error" in result:
                code = result.get("status_code")
                detail = result.get("error")
                if code not in {410, 422, 503} or not isinstance(detail, str) or len(detail) > 500:
                    raise HTTPException(422, "正文解析失败")
                raise HTTPException(code, detail)
            if process.returncode:
                raise HTTPException(422, "正文解析进程异常结束")
            return result
        except BaseException:
            await _stop_process(process)
            raise

    try:
        return await asyncio.wait_for(run(), timeout=MAX_PARSE_SECONDS)
    except TimeoutError:
        raise HTTPException(504, "正文解析超过 60 秒上限，请拆分文件后重试") from None
    except (OSError, NotImplementedError):
        raise HTTPException(503, "正文解析服务暂不可用，请稍后重试") from None


def _restrict_parser_memory():
    """The limit applies inside the disposable parser, before decompression."""
    if os.name != "nt":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (MAX_PARSE_MEMORY_BYTES, MAX_PARSE_MEMORY_BYTES))
        return None

    import ctypes
    from ctypes import wintypes

    class BasicLimits(ctypes.Structure):
        _fields_ = [("process_time", ctypes.c_int64), ("job_time", ctypes.c_int64),
                    ("flags", wintypes.DWORD), ("min_working_set", ctypes.c_size_t),
                    ("max_working_set", ctypes.c_size_t), ("active_processes", wintypes.DWORD),
                    ("affinity", ctypes.c_size_t), ("priority", wintypes.DWORD), ("scheduling", wintypes.DWORD)]

    class IoCounters(ctypes.Structure):
        _fields_ = [(name, ctypes.c_uint64) for name in ("read_ops", "write_ops", "other_ops", "read_bytes", "write_bytes", "other_bytes")]

    class ExtendedLimits(ctypes.Structure):
        _fields_ = [("basic", BasicLimits), ("io", IoCounters), ("process_memory", ctypes.c_size_t),
                    ("job_memory", ctypes.c_size_t), ("peak_process_memory", ctypes.c_size_t), ("peak_job_memory", ctypes.c_size_t)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.argtypes = (ctypes.c_void_p, wintypes.LPCWSTR)
    kernel.CreateJobObjectW.restype = wintypes.HANDLE
    kernel.SetInformationJobObject.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD)
    kernel.SetInformationJobObject.restype = wintypes.BOOL
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.AssignProcessToJobObject.argtypes = (wintypes.HANDLE, wintypes.HANDLE)
    kernel.AssignProcessToJobObject.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel.CloseHandle.restype = wintypes.BOOL
    job = kernel.CreateJobObjectW(None, None)
    if not job:
        raise OSError("Cannot create parser memory limit")
    limits = ExtendedLimits()
    limits.basic.flags = 0x100  # JOB_OBJECT_LIMIT_PROCESS_MEMORY
    limits.process_memory = MAX_PARSE_MEMORY_BYTES
    if (not kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits))
            or not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess())):
        kernel.CloseHandle(job)
        raise OSError("Cannot enforce parser memory limit")
    # The OS closes this handle when the child exits; keep it alive for this entire parse.
    return job


def _main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--parse", type=Path, required=True)
    parser.add_argument("--content-type", required=True)
    args = parser.parse_args()
    try:
        try:
            _memory_limit = _restrict_parser_memory()
        except (OSError, ValueError, ImportError):
            raise HTTPException(503, "当前环境无法设置正文解析内存上限，请检查服务配置") from None
        result = _parse_file(args.parse, args.content_type)
        _validate_result(result)
        code = 0
    except HTTPException as error:
        result, code = {"error": error.detail, "status_code": error.status_code}, 1
    except MemoryError:
        result, code = {"error": "正文解析内存超过 768 MiB 安全上限，请拆分文件", "status_code": 422}, 1
    except Exception:
        result, code = {"error": "正文解析失败，请检查文件或拆分后重试", "status_code": 422}, 1
    data = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(data) > MAX_PARSE_OUTPUT_BYTES:
        data, code = b'{"error":"Document parsing output exceeds the limit","status_code":422}', 1
    sys.stdout.buffer.write(data)
    return code


if __name__ == "__main__":
    raise SystemExit(_main())
