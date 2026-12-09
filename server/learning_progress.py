"""Event-sourced experiment progress with monotonic completion semantics."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

KINDS = {"visited", "run_succeeded", "completion_confirmed", "completion_reset"}
ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{8,100}$")


class ProgressError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _id(value: Any, field: str, maximum: int = 160) -> str:
    if not isinstance(value, str):
        raise ProgressError(400, "INVALID_PROGRESS", f"{field} 必须是字符串")
    value = value.strip()
    if not value or len(value) > maximum or any(ord(ch) < 32 for ch in value):
        raise ProgressError(400, "INVALID_PROGRESS", f"{field} 为空、过长或含控制字符")
    return value


def validate_event(data: dict[str, Any]) -> dict[str, Any]:
    kind = data.get("kind")
    if kind not in KINDS:
        raise ProgressError(400, "INVALID_EVENT_KIND", "不支持的进度事件类型")
    event_id = _id(data.get("client_event_id"), "client_event_id", 100)
    if not ID_RE.fullmatch(event_id):
        raise ProgressError(400, "INVALID_EVENT_ID", "client_event_id 需为 8-100 位安全字符")
    experiment_id = _id(data.get("experiment_id"), "experiment_id")
    variant_id = data.get("variant_id") or ""
    if not isinstance(variant_id, str) or len(variant_id) > 80:
        raise ProgressError(400, "INVALID_VARIANT", "variant_id 过长")
    evidence_id = data.get("evidence_id") or ""
    if not isinstance(evidence_id, str) or len(evidence_id) > 160:
        raise ProgressError(400, "INVALID_EVIDENCE", "evidence_id 过长")
    payload = data.get("payload") or {}
    if not isinstance(payload, dict):
        raise ProgressError(400, "INVALID_PAYLOAD", "payload 必须是对象")
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    if len(encoded) > 12000:
        raise ProgressError(413, "PAYLOAD_TOO_LARGE", "进度证据过大")
    return {
        "client_event_id": event_id,
        "experiment_id": experiment_id,
        "variant_id": variant_id.strip(),
        "kind": kind,
        "evidence_id": evidence_id,
        "payload_json": encoded,
    }


def _public(row) -> dict[str, Any]:
    return {
        "experiment_id": row["experiment_id"],
        "variant_id": row["variant_id"],
        "status": row["status"],
        "run_count": row["run_count"],
        "last_event_kind": row["last_event_kind"],
        "last_event_at": row["last_event_at"],
        "completion_source": row["completion_source"],
        "evidence_id": row["evidence_id"],
        "updated_at": row["updated_at"],
        "progress": 100.0 if row["status"] == "completed" else (10.0 if row["status"] == "visited" else 50.0),
    }


def record_event(database, user_id: int, data: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    event = validate_event(data)
    created_at = now()
    with database.connect() as c:
        replay = c.execute(
            "SELECT * FROM progress_events WHERE user_id=? AND client_event_id=?",
            (user_id, event["client_event_id"]),
        ).fetchone()
        if replay is not None:
            row = c.execute(
                "SELECT * FROM progress_states WHERE user_id=? AND experiment_id=? AND variant_id=?",
                (user_id, replay["experiment_id"], replay["variant_id"]),
            ).fetchone()
            return (_public(row) if row else {}), True

        c.execute(
            """INSERT INTO progress_events(
                   user_id,client_event_id,experiment_id,variant_id,kind,evidence_id,
                   payload_json,created_at)
               VALUES(?,?,?,?,?,?,?,?)""",
            (
                user_id, event["client_event_id"], event["experiment_id"],
                event["variant_id"], event["kind"], event["evidence_id"],
                event["payload_json"], created_at,
            ),
        )
        state = c.execute(
            "SELECT * FROM progress_states WHERE user_id=? AND experiment_id=? AND variant_id=?",
            (user_id, event["experiment_id"], event["variant_id"]),
        ).fetchone()
        run_count = state["run_count"] if state else 0
        completed = bool(state and state["status"] == "completed")
        completion_source = state["completion_source"] if state else ""
        if event["kind"] == "run_succeeded":
            run_count += 1
        elif event["kind"] == "completion_confirmed":
            completed = True
            completion_source = "manual"
        elif event["kind"] == "completion_reset":
            completed = False
            completion_source = ""
        if completed:
            status = "completed"
        elif run_count:
            status = "run_succeeded"
        else:
            status = "visited"
        evidence_id = event["evidence_id"] or (state["evidence_id"] if state else "")
        c.execute(
            """INSERT INTO progress_states(
                   user_id,experiment_id,variant_id,status,run_count,last_event_kind,
                   last_event_at,completion_source,evidence_id,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(user_id,experiment_id,variant_id) DO UPDATE SET
                   status=excluded.status,run_count=excluded.run_count,
                   last_event_kind=excluded.last_event_kind,last_event_at=excluded.last_event_at,
                   completion_source=excluded.completion_source,evidence_id=excluded.evidence_id,
                   updated_at=excluded.updated_at""",
            (
                user_id, event["experiment_id"], event["variant_id"], status, run_count,
                event["kind"], created_at, completion_source, evidence_id, created_at,
            ),
        )
        # Legacy aggregate remains readable by old clients.  Never downgrade a
        # completed row through the old visited/in_progress path.
        legacy_status = "completed" if status == "completed" else (
            "in_progress" if status == "run_succeeded" else "visited"
        )
        legacy_progress = 100.0 if status == "completed" else (50.0 if run_count else 10.0)
        c.execute(
            """INSERT INTO progress(user_id,experiment_id,status,progress,updated_at)
               VALUES(?,?,?,?,?)
               ON CONFLICT(user_id,experiment_id) DO UPDATE SET
                 status=CASE WHEN progress.status='completed' AND excluded.status!='completed'
                             THEN 'completed' ELSE excluded.status END,
                 progress=CASE WHEN progress.status='completed' AND excluded.status!='completed'
                               THEN 100.0 ELSE excluded.progress END,
                 updated_at=excluded.updated_at""",
            (user_id, event["experiment_id"], legacy_status, legacy_progress, created_at),
        )
        row = c.execute(
            "SELECT * FROM progress_states WHERE user_id=? AND experiment_id=? AND variant_id=?",
            (user_id, event["experiment_id"], event["variant_id"]),
        ).fetchone()
        return _public(row), False


def list_states(database, user_id: int) -> list[dict[str, Any]]:
    with database.connect() as c:
        rows = c.execute(
            """SELECT * FROM progress_states WHERE user_id=?
               ORDER BY updated_at DESC, experiment_id, variant_id""",
            (user_id,),
        ).fetchall()
    return [_public(row) for row in rows]


def merge_events(database, user_id: int, events: list[dict[str, Any]]) -> dict[str, Any]:
    if not isinstance(events, list) or len(events) > 500:
        raise ProgressError(400, "INVALID_EVENTS", "events 必须是最多 500 项的数组")
    accepted = replayed = 0
    for event in events:
        if not isinstance(event, dict):
            raise ProgressError(400, "INVALID_EVENT", "每个事件必须是对象")
        _, was_replay = record_event(database, user_id, event)
        if was_replay:
            replayed += 1
        else:
            accepted += 1
    return {"accepted": accepted, "replayed": replayed, "items": list_states(database, user_id)}
