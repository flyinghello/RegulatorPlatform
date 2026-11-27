"""Link already-embedded source versions to the application's uploaded files."""
import hashlib

from server.app.library_documents import _terms
from server.app.main import LIBRARY_BOOK_UPLOAD_DIRECTORY, database


def main():
    with database() as db:
        if not getattr(db, "is_postgres", False):
            raise SystemExit("Set DATABASE_URL to the PostgreSQL application database")
        conn = db.connection
        conn.execute("""CREATE TABLE IF NOT EXISTS platform.regulation_embedding_books (
            book_id text PRIMARY KEY REFERENCES platform.library_books(id) ON DELETE CASCADE,
            stored_filename text NOT NULL, fingerprint text NOT NULL
        )""")
        conn.execute("ALTER TABLE regulation_embeddings.chunks ADD COLUMN IF NOT EXISTS search_terms text")
        missing = conn.execute("""SELECT fingerprint,ordinal,model,dimensions,text
            FROM regulation_embeddings.chunks WHERE search_terms IS NULL""").fetchall()
        with conn.cursor() as cursor:
            cursor.executemany("""UPDATE regulation_embeddings.chunks SET search_terms=%s
                WHERE fingerprint=%s AND ordinal=%s AND model=%s AND dimensions=%s""",
                ((" ".join(_terms(row["text"])), row["fingerprint"], row["ordinal"],
                  row["model"], row["dimensions"]) for row in missing))
        conn.execute("""CREATE INDEX IF NOT EXISTS regulation_embedding_terms
            ON regulation_embeddings.chunks USING gin(to_tsvector('simple', search_terms))""")
        indexed = {row["fingerprint"] for row in conn.execute(
            "SELECT DISTINCT fingerprint FROM regulation_embeddings.documents WHERE status='indexed'"
        )}
        books = conn.execute("SELECT id,stored_filename FROM platform.library_books WHERE deleted_at IS NULL").fetchall()
        links = []
        for book in books:
            path = LIBRARY_BOOK_UPLOAD_DIRECTORY / book["stored_filename"]
            if not path.is_file():
                continue
            with path.open("rb") as source:
                fingerprint = hashlib.file_digest(source, "sha256").hexdigest()
            if fingerprint in indexed:
                links.append((book["id"], book["stored_filename"], fingerprint))
        conn.execute("DELETE FROM platform.regulation_embedding_books")
        with conn.cursor() as cursor:
            cursor.executemany("INSERT INTO platform.regulation_embedding_books VALUES (%s,%s,%s)", links)
        print(f"Matched {len(links)} of {len(books)} library files")


if __name__ == "__main__":
    main()
