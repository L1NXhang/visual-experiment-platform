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
    run_id = payload.get("run_id")
    if run_id is not None and (not isinstance(run_id, str) or len(run_id) > 128):
        raise ProgressError(400, "INVALID_RUN_EVIDENCE", "payload.run_id 无效")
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
        if event["kind"] == "run_succeeded" and event["payload_json"]:
            try:
                evidence = json.loads(event["payload_json"])
            except json.JSONDecodeError:
                evidence = {}
            run_id = evidence.get("run_id") if isinstance(evidence, dict) else None
            if run_id:
                owned = c.execute(
                    "SELECT 1 FROM experiment_runs WHERE id=? AND user_id=?",
                    (run_id, user_id),
                ).fetchone()
                if owned is None:
                    raise ProgressError(404, "RUN_NOT_FOUND", "运行证据不存在或不属于当前账号")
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
        latest_completion = c.execute(
            """SELECT kind FROM progress_events
               WHERE user_id=? AND experiment_id=? AND variant_id=?
                 AND kind IN ('completion_confirmed','completion_reset')
               ORDER BY id DESC LIMIT 1""",
            (user_id, event["experiment_id"], event["variant_id"]),
        ).fetchone()
        if (not event["variant_id"]
                and (latest_completion is None or latest_completion["kind"] != "completion_reset")
                and event["kind"] != "completion_reset"):
            # Legacy completion must survive the first parent-level event in
            # the new event-sourced table, including rows written by an older
            # build that failed to inherit it.  The latest explicit completion
            # decision remains authoritative across later visited events.
            legacy = c.execute(
                "SELECT status FROM progress WHERE user_id=? AND experiment_id=?",
                (user_id, event["experiment_id"]),
            ).fetchone()
            if legacy is not None and legacy["status"] == "completed":
                completed = True
                completion_source = completion_source or "legacy"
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
        # Keep the legacy parent aggregate for parent-level events only.
        # Variant events have their own row and must not create a duplicate
        # parent entry in the new learning center.  Existing legacy rows are
        # still merged separately by list_states.
        if not event["variant_id"]:
            legacy_status = "completed" if status == "completed" else (
                "in_progress" if status == "run_succeeded" else "visited"
            )
            legacy_progress = 100.0 if status == "completed" else (50.0 if run_count else 10.0)
            c.execute(
                """INSERT INTO progress(user_id,experiment_id,status,progress,updated_at)
                   VALUES(?,?,?,?,?)
                   ON CONFLICT(user_id,experiment_id) DO UPDATE SET
                     status=CASE WHEN ?=0 AND progress.status='completed' AND excluded.status!='completed'
                                 THEN 'completed' ELSE excluded.status END,
                     progress=CASE WHEN ?=0 AND progress.status='completed' AND excluded.status!='completed'
                                   THEN 100.0 ELSE excluded.progress END,
                     updated_at=excluded.updated_at""",
                (user_id, event["experiment_id"], legacy_status, legacy_progress, created_at,
                 1 if event["kind"] == "completion_reset" else 0,
                 1 if event["kind"] == "completion_reset" else 0),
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
        # Merge legacy rows per experiment/variant rather than an all-or-
        # nothing fallback.  A new M6 state must not hide another old experiment.
        legacy_rows = c.execute(
            """SELECT experiment_id,status,progress,updated_at FROM progress
               WHERE user_id=? ORDER BY updated_at DESC, experiment_id ASC""",
            (user_id,),
        ).fetchall()
        completion_decisions = {}
        for event in c.execute(
            """SELECT experiment_id,variant_id,kind FROM progress_events
               WHERE user_id=? AND kind IN ('completion_confirmed','completion_reset')
               ORDER BY id DESC""",
            (user_id,),
        ):
            completion_decisions.setdefault(
                (event["experiment_id"], event["variant_id"]), event["kind"]
            )
    items = [_public(row) for row in rows]
    seen = {(item["experiment_id"], item["variant_id"]) for item in items}
    for row in legacy_rows:
        key = (row["experiment_id"], "")
        if key in seen:
            existing = next((item for item in items if (item["experiment_id"], item["variant_id"]) == key), None)
            if (existing is not None and row["status"] == "completed"
                    and existing["status"] != "completed"
                    and completion_decisions.get(key) != "completion_reset"):
                existing["status"] = "completed"
                existing["progress"] = 100.0
                existing["completion_source"] = existing["completion_source"] or "legacy"
            continue
        status = row["status"]
        items.append({
            "experiment_id": row["experiment_id"], "variant_id": "",
            "status": status,
            "progress": row["progress"],
            "run_count": 0, "last_event_kind": "legacy_" + status,
            "last_event_at": row["updated_at"], "completion_source": "legacy",
            "evidence_id": "", "updated_at": row["updated_at"],
        })
        seen.add(key)
    items.sort(key=lambda item: (item["updated_at"] or "", item["experiment_id"], item["variant_id"]), reverse=True)
    return items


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
