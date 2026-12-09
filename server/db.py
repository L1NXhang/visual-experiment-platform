"""SQLite persistence; every request gets its own connection."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE BINARY,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    turn_mode INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_conversations_user
    ON conversations(user_id, updated_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_papers_user
    ON papers(user_id, created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS progress (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    experiment_id TEXT NOT NULL,
    status TEXT NOT NULL,
    progress REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, experiment_id)
);
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conversation_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    content_json TEXT NOT NULL,
    turn_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(conversation_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation
    ON conversation_messages(conversation_id, seq);
CREATE TABLE IF NOT EXISTS agent_turns (
    id TEXT PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    client_request_id TEXT NOT NULL,
    request_fingerprint TEXT NOT NULL,
    state TEXT NOT NULL,
    error_code TEXT,
    error_message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    experiment_id TEXT NOT NULL DEFAULT '',
    variant_id TEXT NOT NULL DEFAULT '',
    user_message_id INTEGER,
    assistant_message_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(conversation_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS idx_turns_conversation
    ON agent_turns(conversation_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_turns_state
    ON agent_turns(state, updated_at);
CREATE TABLE IF NOT EXISTS progress_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_event_id TEXT NOT NULL,
    experiment_id TEXT NOT NULL,
    variant_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    evidence_id TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE(user_id, client_event_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_events_user
    ON progress_events(user_id, id);
CREATE TABLE IF NOT EXISTS progress_states (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    experiment_id TEXT NOT NULL,
    variant_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    run_count INTEGER NOT NULL DEFAULT 0,
    last_event_kind TEXT NOT NULL,
    last_event_at TEXT NOT NULL,
    completion_source TEXT NOT NULL DEFAULT '',
    evidence_id TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, experiment_id, variant_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_states_user
    ON progress_states(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS experiment_runs (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id INTEGER,
    turn_id TEXT,
    experiment_id TEXT NOT NULL,
    variant_id TEXT NOT NULL DEFAULT '',
    contract_version INTEGER NOT NULL,
    params_json TEXT NOT NULL,
    result_json TEXT NOT NULL,
    provenance TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_user ON experiment_runs(user_id, created_at DESC);
"""


class Database:
    def __init__(self, path: str | Path):
        raw_path = str(path)
        self.uri = raw_path == ":memory:"
        if self.uri:
            # A named shared-memory database plus one keeper connection keeps
            # schema/data alive across the request-scoped connections.
            self.path = f"file:vep_mem_{id(self)}?mode=memory&cache=shared"
            self._keeper = sqlite3.connect(self.path, uri=True)
        else:
            self.path = str(Path(raw_path).expanduser())
            Path(self.path).resolve().parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.path, timeout=15, uri=self.uri)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 15000")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self) -> None:
        with self.connect() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript(SCHEMA)
            columns = {
                row["name"] for row in connection.execute("PRAGMA table_info(conversations)")
            }
            if "turn_mode" not in columns:
                connection.execute(
                    "ALTER TABLE conversations ADD COLUMN turn_mode INTEGER NOT NULL DEFAULT 0"
                )
            if "created_at" not in columns:
                connection.execute(
                    "ALTER TABLE conversations ADD COLUMN created_at TEXT NOT NULL DEFAULT ''"
                )
                connection.execute(
                    "UPDATE conversations SET created_at=updated_at WHERE created_at=''"
                )
            connection.executescript(SCHEMA)
            try:
                from migrations import migrate
            except ImportError:
                from .migrations import migrate
            migrate(connection)
            try:
                from question_bank import ensure_schema as ensure_question_bank
            except ImportError:
                from .question_bank import ensure_schema as ensure_question_bank
            ensure_question_bank(connection)
            try:
                from lab_runs import ensure_schema as ensure_lab_runs
            except ImportError:
                from .lab_runs import ensure_schema as ensure_lab_runs
            ensure_lab_runs(connection)
