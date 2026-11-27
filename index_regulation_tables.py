"""Add searchable PDF table rows to the existing regulation index."""
import argparse
import hashlib
import os
import re
import struct
from concurrent.futures import ThreadPoolExecutor

import httpx
import pdfplumber

from build_regulation_embeddings import embed
from server.app.assistant_regulations import ARK_BASE, DIMENSIONS, MODEL, TABLE_ORDINAL_BASE
from server.app.library_documents import MAX_FILE_BYTES, MAX_PDF_PAGES, _terms
from server.app.main import LIBRARY_BOOK_UPLOAD_DIRECTORY, ai_configuration, database


def clean(cell):
    return re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", cell or "").strip().replace("\n", " ")


def table_rows(path):
    with pdfplumber.open(path) as pdf:
        if len(pdf.pages) > MAX_PDF_PAGES:
            raise ValueError("PDF page limit exceeded")
        previous_table = None
        for page in pdf.pages:
            row_number = 0
            for table in page.find_tables():
                columns = sorted({round(cell[0], 1) for cell in table.cells})
                headers = None
                if previous_table:
                    previous_page, previous_columns, previous_headers = previous_table
                    if previous_page == page.page_number - 1 and previous_columns == columns:
                        headers = previous_headers
                for row_index, cells in enumerate(table.extract()):
                    row_number += 1
                    if row_number >= 10000:
                        raise ValueError("PDF table row limit exceeded")
                    values = list(map(clean, cells))
                    if len(values) < 2:
                        continue
                    # A complete, distinct label row is required. A leading
                    # empty cell can be the unnamed row-number column.
                    labels = values[1:] if not values[0] else values
                    if (row_index == 0 and len(labels) >= 2 and len(set(labels)) == len(labels)
                            and all(0 < len(label) <= 30 for label in labels)
                            and not any(re.fullmatch(r"[\d.]+|[xX✓✔]", label) for label in labels)):
                        headers = values if values[0] else ["序号", *labels]
                        continue
                    if not headers or len(headers) != len(values) or sum(bool(v) for v in values) < 2:
                        continue
                    text = "\n".join(f"{label}：{value or '（空白）'}" for label, value in zip(headers, values))
                    ordinal = TABLE_ORDINAL_BASE + page.page_number * 10000 + row_number
                    yield ordinal, page.page_number, text
                previous_table = page.page_number, columns, headers
            page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--title", help="Only index files whose titles contain this text")
    args = parser.parse_args()
    configuration = ai_configuration() or {}
    key = os.getenv("ARK_API_KEY")
    if not key and configuration.get("base_url", "").rstrip("/") in {ARK_BASE, ARK_BASE + "/chat/completions"}:
        key = configuration.get("api_key")
    if not key:
        raise SystemExit("Ark embedding credential unavailable")
    with database() as db:
        documents = db.connection.execute("""
            SELECT DISTINCT ON (m.fingerprint) m.fingerprint, b.stored_filename, b.title
            FROM platform.regulation_embedding_books m
            JOIN platform.library_books b ON b.id=m.book_id AND b.stored_filename=m.stored_filename
            WHERE b.content_type='application/pdf' AND b.status='published' AND b.deleted_at IS NULL
              AND strpos(b.title, %s) > 0
            ORDER BY m.fingerprint, b.id
        """, (args.title or "",)).fetchall()
    failures = 0
    with httpx.Client(headers={"Authorization": f"Bearer {key}"}, timeout=30) as client, ThreadPoolExecutor(max_workers=8) as workers:
        for document in documents:
            fingerprint = document["fingerprint"]
            path = LIBRARY_BOOK_UPLOAD_DIRECTORY / document["stored_filename"]
            try:
                if not 0 < path.stat().st_size <= MAX_FILE_BYTES:
                    raise ValueError("PDF file size limit exceeded")
                with path.open("rb") as source:
                    if hashlib.file_digest(source, "sha256").hexdigest() != fingerprint:
                        raise ValueError("PDF version changed")
                rows = list(table_rows(path))
                with database() as db:
                    existing = {row["ordinal"]: row["text"] for row in db.connection.execute("""
                        SELECT ordinal,text FROM regulation_embeddings.chunks WHERE fingerprint=%s
                        AND model=%s AND dimensions=%s AND ordinal>=100000000 AND embedding IS NOT NULL
                    """, (fingerprint, MODEL, DIMENSIONS))}
                missing = [row for row in rows if existing.get(row[0]) != row[2]]
                results = workers.map(lambda row: embed(client, row[2]), missing)
                pending = []
                for (ordinal, page, text), (vector, error, fatal) in zip(missing, results):
                    if fatal:
                        raise SystemExit(f"Embedding service refused indexing: {error}")
                    if vector is None:
                        raise ValueError(f"Embedding failed: {error}")
                    literal = "[" + ",".join(map(str, struct.unpack(f"<{DIMENSIONS}f", vector))) + "]"
                    pending.append((fingerprint, ordinal, "表格记录", page, page, text, MODEL,
                                    DIMENSIONS, literal, " ".join(_terms(document["title"] + " " + text))))
                with database() as db, db.connection.cursor() as cursor:
                    cursor.executemany("""
                        INSERT INTO regulation_embeddings.chunks
                          (fingerprint,ordinal,heading,page_start,page_end,text,model,dimensions,embedding,search_terms)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s::vector,%s)
                        ON CONFLICT (fingerprint,ordinal,model,dimensions) DO UPDATE SET
                          text=excluded.text, embedding=excluded.embedding, search_terms=excluded.search_terms
                    """, pending)
                print(f"{document['title']}: {len(rows)} rows, {len(pending)} updated", flush=True)
            except Exception as failure:
                failures += 1
                print(f"{document['title']}: {type(failure).__name__}", flush=True)
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
