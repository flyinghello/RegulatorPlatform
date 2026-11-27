"""Build a resumable local snapshot of the Ark regulation embeddings."""
import concurrent.futures
import hashlib
import os
import sqlite3
import struct
import time
from pathlib import Path

import httpx

from server.app.library_documents import DOCX_TYPE, _parse_file

MODEL = "doubao-embedding-vision-251215"
DIMENSIONS = 1024
ROOT = Path("data/regulations_original")
DATABASE = Path("data/regulation_embeddings.db")


def embed(client, content):
    for attempt in range(4):
        try:
            response = client.post(
                "https://ark.cn-beijing.volces.com/api/v3/embeddings/multimodal",
                json={"model": MODEL, "dimensions": DIMENSIONS,
                      "input": [{"type": "text", "text": content}]},
            )
            if response.status_code in (401, 403, 404):
                return None, f"HTTP {response.status_code}", True
            response.raise_for_status()
            vector = response.json()["data"]["embedding"]
            if len(vector) != DIMENSIONS:
                return None, "Unexpected vector dimension", True
            return struct.pack(f"<{DIMENSIONS}f", *vector), None, False
        except httpx.HTTPStatusError as failure:
            error = f"HTTP {failure.response.status_code}"
            if failure.response.status_code < 500 and failure.response.status_code != 429:
                break
        except (httpx.RequestError, ValueError, KeyError) as failure:
            error = type(failure).__name__
        time.sleep(2 ** attempt)
    return None, error, False


def main():
    key = os.environ["ARK_API_KEY"]
    with sqlite3.connect(DATABASE) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS documents (
                path TEXT PRIMARY KEY, fingerprint TEXT, status TEXT NOT NULL,
                expected INTEGER, details TEXT
            );
            CREATE TABLE IF NOT EXISTS chunks (
                fingerprint TEXT NOT NULL, ordinal INTEGER NOT NULL,
                heading TEXT, page_start INTEGER, page_end INTEGER, text TEXT NOT NULL,
                model TEXT NOT NULL, dimensions INTEGER NOT NULL, embedding BLOB, error TEXT,
                PRIMARY KEY (fingerprint, ordinal, model, dimensions)
            );
        """)
        paths = sorted(p for p in ROOT.iterdir() if p.is_file())
        work = {}
        for path in paths:
            if path.suffix.lower() not in {".pdf", ".docx"}:
                db.execute("INSERT OR REPLACE INTO documents VALUES (?,NULL,'unsupported',NULL,?)",
                           (path.as_posix(), path.suffix))
                continue
            try:
                fingerprint = hashlib.sha256(path.read_bytes()).hexdigest()
                saved = db.execute("SELECT fingerprint,status,expected FROM documents WHERE path=?",
                                   (path.as_posix(),)).fetchone()
                if saved and saved[0] == fingerprint and saved[1] in {"indexed", "parsed"}:
                    work.setdefault(fingerprint, saved[2])
                    continue
                parsed = _parse_file(path, DOCX_TYPE if path.suffix.lower() == ".docx" else "application/pdf")
                db.executemany("""INSERT OR IGNORE INTO chunks
                    (fingerprint,ordinal,heading,page_start,page_end,text,model,dimensions)
                    VALUES (?,?,?,?,?,?,?,?)""",
                    ((fingerprint, c["ordinal"], c["heading"], c["page_start"],
                      c["page_end"], c["text"], MODEL, DIMENSIONS) for c in parsed["chunks"]))
                count = len(parsed["chunks"])
                work.setdefault(fingerprint, count)
                db.execute("INSERT OR REPLACE INTO documents VALUES (?,?,'parsed',?,?)",
                           (path.as_posix(), fingerprint, count, "\n".join(parsed["warnings"])))
            except Exception as failure:
                db.execute("INSERT OR REPLACE INTO documents VALUES (?,NULL,'parse_failed',NULL,?)",
                           (path.as_posix(), getattr(failure, "detail", type(failure).__name__)))
            db.commit()
        pending = db.execute("""SELECT fingerprint,ordinal,text FROM chunks WHERE embedding IS NULL
            AND model=? AND dimensions=? AND fingerprint IN (SELECT fingerprint FROM documents
              WHERE status IN ('parsed','indexed'))""", (MODEL, DIMENSIONS)).fetchall()
        print(f"Parsed {len(work)} unique documents; {len(pending)} pending chunks", flush=True)
        with httpx.Client(headers={"Authorization": f"Bearer {key}"}, timeout=30) as client:
            with concurrent.futures.ThreadPoolExecutor(max_workers=12) as workers:
                for start in range(0, len(pending), 96):
                    batch = pending[start:start + 96]
                    results = workers.map(lambda item: embed(client, item[2]), batch)
                    fatal = False
                    for (fingerprint, ordinal, _), (vector, error, blocked) in zip(batch, results):
                        db.execute("""UPDATE chunks SET embedding=?, error=? WHERE fingerprint=? AND ordinal=?
                            AND model=? AND dimensions=?""",
                            (vector, error, fingerprint, ordinal, MODEL, DIMENSIONS))
                        db.commit()
                        fatal |= blocked
                    print(f"Attempted {start + len(batch)}/{len(pending)} chunks", flush=True)
                    if fatal:
                        print("Stopping after endpoint or credential failure", flush=True)
                        break
        for fingerprint, expected in work.items():
            saved = db.execute("""SELECT COUNT(*) FROM chunks WHERE fingerprint=? AND model=?
                AND dimensions=? AND embedding IS NOT NULL""", (fingerprint, MODEL, DIMENSIONS)).fetchone()[0]
            db.execute("UPDATE documents SET status=? WHERE fingerprint=?",
                       ("indexed" if saved == expected else "parsed", fingerprint))
        db.commit()
        print(db.execute("SELECT status, COUNT(*) FROM documents GROUP BY status").fetchall(), flush=True)


if __name__ == "__main__":
    main()
