"""Tiny SQLite store for demo users and their ratings (standard library only).

Scaling path: the same two tables map directly onto PostgreSQL; swap `sqlite3.connect` for a pooled driver
and add an index on ratings(user_id). The service layer never touches SQL.
"""
from __future__ import annotations
import sqlite3, threading, uuid
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ratings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  movie_id INTEGER NOT NULL, rating REAL NOT NULL CHECK (rating >= 0.5 AND rating <= 5.0),
  updated_at TEXT NOT NULL, PRIMARY KEY (user_id, movie_id));
CREATE TABLE IF NOT EXISTS posters (movie_id INTEGER PRIMARY KEY, url TEXT, fetched_at TEXT NOT NULL);
"""


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, path: str | Path):
        self.path = str(path)
        self._lock = threading.Lock()
        self.conn = sqlite3.connect(self.path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.executescript(SCHEMA)

    def create_user(self, name: str = "Guest") -> dict:
        uid = uuid.uuid4().hex
        with self._lock, self.conn:
            self.conn.execute("INSERT INTO users VALUES (?,?,?)", (uid, name, _now()))
        return {"id": uid, "name": name}

    def get_user(self, uid: str):
        row = self.conn.execute("SELECT id, name, created_at FROM users WHERE id=?", (uid,)).fetchone()
        return dict(row) if row else None

    def delete_user(self, uid: str) -> bool:
        with self._lock, self.conn:
            return self.conn.execute("DELETE FROM users WHERE id=?", (uid,)).rowcount > 0

    def set_rating(self, uid: str, movie_id: int, rating: float):
        with self._lock, self.conn:
            self.conn.execute("INSERT INTO ratings VALUES (?,?,?,?) ON CONFLICT(user_id, movie_id) "
                              "DO UPDATE SET rating=excluded.rating, updated_at=excluded.updated_at",
                              (uid, movie_id, rating, _now()))

    def delete_rating(self, uid: str, movie_id: int) -> bool:
        with self._lock, self.conn:
            return self.conn.execute("DELETE FROM ratings WHERE user_id=? AND movie_id=?", (uid, movie_id)).rowcount > 0

    def ratings(self, uid: str) -> dict[int, float]:
        rows = self.conn.execute("SELECT movie_id, rating FROM ratings WHERE user_id=? ORDER BY updated_at DESC", (uid,)).fetchall()
        return {r["movie_id"]: r["rating"] for r in rows}

    def poster(self, movie_id: int):
        row = self.conn.execute("SELECT url FROM posters WHERE movie_id=?", (movie_id,)).fetchone()
        return (True, row["url"]) if row else (False, None)

    def save_poster(self, movie_id: int, url: str | None):
        with self._lock, self.conn:
            self.conn.execute("INSERT OR REPLACE INTO posters VALUES (?,?,?)", (movie_id, url, _now()))
