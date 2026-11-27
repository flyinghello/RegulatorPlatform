"""PostgreSQL connection and the shared SQL dialect used by legacy repositories."""
import re
import sqlite3

import psycopg


class Row(dict):
    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


def row_factory(cursor):
    names = [column.name for column in cursor.description or ()]
    return lambda values: Row(zip(names, values))


class InsertResult:
    def __init__(self, lastrowid, rowcount):
        self.lastrowid = lastrowid
        self.rowcount = rowcount


class PostgresDatabase:
    is_postgres = True

    def __init__(self, url):
        self.connection = psycopg.connect(url, row_factory=row_factory,
                                          options="-c search_path=platform,public")

    def execute(self, statement, parameters=()):
        sql = statement.strip()
        if sql.upper() == "BEGIN IMMEDIATE":
            return self.connection.execute("SELECT pg_advisory_xact_lock(82017354)")
        sql = re.sub(r"date\(created_at,\s*'unixepoch',\s*'\+8 hours'\)",
                     "to_char(to_timestamp(created_at) AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD')", sql)
        sql = re.sub(r"json_each\(([\w.]+),'\$\.related_book_ids'\)",
                     r"json_each_array(\1::jsonb->'related_book_ids')", sql)
        sql = re.sub(r"json_each\(([\w.]+)\)", r"json_each_array(\1::jsonb)", sql)
        sql = re.sub(r"\? IS NULL", "CAST(? AS text) IS NULL", sql)
        sql = re.sub(r"\bIS \?", "IS NOT DISTINCT FROM ?", sql)
        sql = re.sub(r"(?im)^(INSERT OR IGNORE INTO )", "INSERT INTO ", sql)
        if re.match(r"INSERT OR IGNORE INTO ", statement.strip(), re.I):
            sql += " ON CONFLICT DO NOTHING"
        if sql.startswith("INSERT OR REPLACE INTO library_analysis_notes"):
            sql = sql.replace("INSERT OR REPLACE", "INSERT", 1) + (
                " ON CONFLICT(book_id,cache_key) DO UPDATE SET content=excluded.content,created_at=excluded.created_at"
            )
        returning_id = sql.startswith("INSERT INTO library_book_chat_messages(")
        if returning_id:
            sql += " RETURNING id"
        sql = self.bind(sql, parameters)
        try:
            cursor = self.connection.execute(sql, parameters or None)
        except psycopg.IntegrityError:
            raise sqlite3.IntegrityError("PostgreSQL constraint violation") from None
        if returning_id:
            return InsertResult(cursor.fetchone()["id"], cursor.rowcount)
        return cursor

    @staticmethod
    def bind(sql, parameters):
        return sql.replace("%", "%%").replace("?", "%s") if parameters else sql

    def executemany(self, statement, parameters):
        with self.connection.cursor() as cursor:
            cursor.executemany(self.bind(statement, True), parameters)

    def commit(self):
        self.connection.commit()

    def rollback(self):
        self.connection.rollback()

    def close(self):
        self.connection.close()
