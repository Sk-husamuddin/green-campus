"""SQLite connection, schema DDL, and transaction helpers.

No FastAPI imports. Connections are opened in autocommit mode
(isolation_level=None) so multi-statement writes use an explicit
``BEGIN IMMEDIATE`` transaction via ``tx()``.
"""
from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

CONNECT_TIMEOUT_SECONDS = 5.0
BUSY_TIMEOUT_MS = 5000

SCHEMA_SQL = """
-- users ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    email         TEXT    NOT NULL COLLATE NOCASE UNIQUE CHECK (length(email) <= 254),
    password_hash TEXT    NOT NULL,
    role          TEXT    NOT NULL CHECK (role IN ('student','faculty','admin','staff')),
    department    TEXT    NOT NULL DEFAULT '',
    created_at    TEXT    NOT NULL
);

-- issues -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS issues (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT    NOT NULL CHECK (length(title) BETWEEN 5 AND 120),
    description     TEXT    NOT NULL CHECK (length(description) BETWEEN 10 AND 1000),
    category        TEXT    NOT NULL CHECK (category IN ('water','electricity','waste','green_space','other')),
    priority        TEXT    NOT NULL CHECK (priority IN ('low','medium','high')),
    status          TEXT    NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending','in_progress',
                                              'awaiting_verification','resolved')),
    location_id     TEXT    NOT NULL CHECK (location_id IN (
                        'main_block','cse_block','library','labs','canteen',
                        'boys_hostel','girls_hostel','sports_ground','parking','garden')),
    location_detail TEXT    NOT NULL DEFAULT '' CHECK (length(location_detail) <= 120),
    reporter_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assigned_to_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    photo           TEXT             CHECK (photo IS NULL OR length(photo) <= 2000000),
    resolution_note TEXT    NOT NULL DEFAULT '',
    resolution_photo TEXT            CHECK (resolution_photo IS NULL OR length(resolution_photo) <= 2000000),
    submitted_at    TEXT,
    verified_by_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL,
    resolved_at     TEXT,
    -- invariant: resolved_at is set if and only if status = 'resolved'
    CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_issues_created  ON issues(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_issues_status   ON issues(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_category ON issues(category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_location ON issues(location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_reporter ON issues(reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_assigned ON issues(assigned_to_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_resolved ON issues(resolved_at) WHERE resolved_at IS NOT NULL;

-- issue_history ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS issue_history (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_id    INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    status      TEXT    NOT NULL CHECK (status IN ('pending','in_progress',
                                                   'awaiting_verification','resolved')),
    note        TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 500),
    by_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_issue ON issue_history(issue_id, created_at, id);

-- issue_supports ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS issue_supports (
    issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT    NOT NULL,
    PRIMARY KEY (issue_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_supports_user ON issue_supports(user_id);
"""


def _is_memory(path: str | Path) -> bool:
    text = str(path)
    return text == ":memory:" or text.startswith("file::memory:")


def connect(path: str | Path) -> sqlite3.Connection:
    """Open a connection with the PRAGMAs every query path relies on."""
    conn = sqlite3.connect(
        str(path),
        timeout=CONNECT_TIMEOUT_SECONDS,
        isolation_level=None,
        check_same_thread=False,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")  # must match BUSY_TIMEOUT_MS
    return conn


_REQUIRED_USER_COLUMNS = {"department"}
_REQUIRED_ISSUE_COLUMNS = {
    "assigned_to_id",
    "resolution_note",
    "resolution_photo",
    "submitted_at",
    "verified_by_id",
}


def _table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}


def _verify_schema(conn: sqlite3.Connection, path: str | Path) -> None:
    """Fail fast with a clear message when an older DB lacks the new schema."""
    problems: list[str] = []
    if not _REQUIRED_USER_COLUMNS <= _table_columns(conn, "users"):
        problems.append("users.department")
    if not _REQUIRED_ISSUE_COLUMNS <= _table_columns(conn, "issues"):
        problems.append("issues accountability columns")
    table_sql = {
        row["name"]: (row["sql"] or "")
        for row in conn.execute(
            "SELECT name, sql FROM sqlite_master WHERE type = 'table'"
        ).fetchall()
    }
    if "'staff'" not in table_sql.get("users", ""):
        problems.append("users role CHECK (staff)")
    if "'awaiting_verification'" not in table_sql.get("issues", ""):
        problems.append("issues status CHECK (awaiting_verification)")
    if "'awaiting_verification'" not in table_sql.get("issue_history", ""):
        problems.append("issue_history status CHECK (awaiting_verification)")
    if problems:
        raise RuntimeError(
            f"Database at {path} uses an older schema and is missing: "
            + ", ".join(problems)
            + ". Delete that SQLite file (and its -wal/-shm files) and restart "
            "the backend to recreate and reseed it with the accountability workflow."
        )


def init_db(path: str | Path) -> None:
    """Create parent dir, enable WAL for file DBs, and apply idempotent DDL."""
    memory = _is_memory(path)
    if not memory:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = connect(path)
    try:
        if not memory:
            conn.execute("PRAGMA journal_mode = WAL")
        existing_tables = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        if existing_tables & {"users", "issues", "issue_history"}:
            _verify_schema(conn, path)
        conn.executescript(SCHEMA_SQL)
        _verify_schema(conn, path)
    finally:
        conn.close()


@contextmanager
def tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Run a write transaction with BEGIN IMMEDIATE; commit or roll back."""
    if conn.in_transaction:
        raise RuntimeError("nested transaction is not supported")
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    else:
        if conn.in_transaction:
            conn.execute("COMMIT")
