"""Additive, repeatable SQLite migrations for the learning workbench."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _legacy_messages(raw: str) -> list[dict[str, Any]]:
    try:
        value = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return []
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _migration_1_legacy_messages(connection) -> None:
    """Import existing whole-array conversations without deleting the source.

    New conversations remain in legacy mode until their first append-only turn.
    The unique (conversation_id, seq) constraint plus INSERT OR IGNORE makes
    this backfill safe to rerun.  A later first turn re-synchronises the legacy
    array once before activating append mode.
    """
    rows = connection.execute("SELECT id,messages_json,created_at FROM conversations").fetchall() \
        if _has_column(connection, "conversations", "created_at") \
        else connection.execute("SELECT id,messages_json,updated_at AS created_at FROM conversations").fetchall()
    for row in rows:
        created_at = row["created_at"] or _now()
        for seq, message in enumerate(_legacy_messages(row["messages_json"])):
            role = message.get("role") if message.get("role") in {"user", "assistant", "system"} else "assistant"
            content = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
            connection.execute(
                """INSERT OR IGNORE INTO conversation_messages(
                       conversation_id,seq,role,content_json,turn_id,created_at)
                   VALUES(?,?,?,?,?,?)""",
                (row["id"], seq, role, content, "legacy", created_at),
            )


def _has_column(connection, table: str, column: str) -> bool:
    return any(row["name"] == column for row in connection.execute(f"PRAGMA table_info({table})"))


MIGRATIONS = {1: _migration_1_legacy_messages}


def migrate(connection) -> None:
    applied = {
        row["version"]
        for row in connection.execute("SELECT version FROM schema_migrations")
    }
    for version in sorted(MIGRATIONS):
        if version in applied:
            continue
        MIGRATIONS[version](connection)
        connection.execute(
            "INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES(?,?)",
            (version, _now()),
        )
