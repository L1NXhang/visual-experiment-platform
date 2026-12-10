"""Append-only Agent turns with idempotent submission.

The HTTP layer owns authentication.  Every function receives the authenticated
user id and verifies conversation ownership inside the same database operation
where practical.  Model calls happen outside write transactions.
"""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Callable

try:
    import agent
except ImportError:  # pragma: no cover - package execution
    from . import agent


class TurnError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fingerprint(message: str, experiment_id: str, variant_id: str,
                expected_revision: int | None = None) -> str:
    return hashlib.sha256(canonical({
        "message": message,
        "experiment_id": experiment_id,
        "variant_id": variant_id,
        "expected_revision": expected_revision,
    }).encode("utf-8")).hexdigest()


def clean_id(value: Any, field: str, maximum: int = 160) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise TurnError(400, "INVALID_CONTEXT", f"{field} 必须是字符串")
    value = value.strip()
    if len(value) > maximum or any(ord(char) < 32 for char in value):
        raise TurnError(400, "INVALID_CONTEXT", f"{field} 长度或控制字符无效")
    return value


def validate_submission(data: dict[str, Any]) -> dict[str, str]:
    message = agent.validate_message(data.get("message"))
    request_id = clean_id(data.get("client_request_id"), "client_request_id", 100)
    if not re.fullmatch(r"[A-Za-z0-9_.:-]{8,100}", request_id):
        raise TurnError(400, "INVALID_REQUEST_ID", "client_request_id 需为 8-100 位安全字符")
    experiment_id = agent.validate_experiment_id(data.get("experiment_id") or "")
    variant_id = clean_id(data.get("variant_id"), "variant_id", 80)
    expected_revision = data.get("expected_revision")
    if expected_revision is not None and (
        not isinstance(expected_revision, int) or isinstance(expected_revision, bool)
        or expected_revision < 0
    ):
        raise TurnError(400, "INVALID_REVISION", "expected_revision 必须是非负整数")
    return {
        "message": message,
        "client_request_id": request_id,
        "experiment_id": experiment_id,
        "variant_id": variant_id,
        "expected_revision": expected_revision,
        "fingerprint": fingerprint(message, experiment_id, variant_id, expected_revision),
    }


@contextmanager
def conversation_locks():
    # The ThreadingHTTPServer can process duplicate POSTs concurrently.  A
    # process-local lock closes the race for this single-instance service; the
    # unique request id remains the final database-level guard.
    import threading
    guard = threading.Lock()
    locks: dict[int, threading.Lock] = {}

    def get(conversation_id: int) -> threading.Lock:
        with guard:
            return locks.setdefault(conversation_id, threading.Lock())

    yield get


_LOCK_GUARD = __import__("threading").Lock()
_LOCKS: dict[int, Any] = {}


def _lock(conversation_id: int):
    with _LOCK_GUARD:
        lock = _LOCKS.get(conversation_id)
        if lock is None:
            lock = __import__("threading").Lock()
            _LOCKS[conversation_id] = lock
        return lock


def _conversation(connection, conversation_id: int, user_id: int):
    row = connection.execute(
        "SELECT * FROM conversations WHERE id=? AND user_id=?",
        (conversation_id, user_id),
    ).fetchone()
    if row is None:
        raise TurnError(404, "CONVERSATION_NOT_FOUND", "对话不存在")
    return row


def _turn(connection, turn_id: str, user_id: int):
    row = connection.execute(
        """SELECT t.rowid AS turn_rowid,t.* FROM agent_turns t
           JOIN conversations c ON c.id=t.conversation_id
           WHERE t.id=? AND c.user_id=?""",
        (turn_id, user_id),
    ).fetchone()
    if row is None:
        raise TurnError(404, "TURN_NOT_FOUND", "轮次不存在")
    return row


def _message(connection, message_id: Any) -> dict[str, Any] | None:
    if message_id is None:
        return None
    row = connection.execute(
        "SELECT content_json FROM conversation_messages WHERE id=?", (message_id,)
    ).fetchone()
    if row is None:
        return None
    try:
        value = json.loads(row["content_json"])
        return value if isinstance(value, dict) else {"role": "assistant", "content": value}
    except json.JSONDecodeError:
        return None


def serialize_turn(connection, row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "turn_id": row["id"],
        "conversation_id": row["conversation_id"],
        "client_request_id": row["client_request_id"],
        "state": row["state"],
        "error_code": row["error_code"],
        "error_message": row["error_message"],
        "attempts": row["attempts"],
        "experiment_id": row["experiment_id"],
        "variant_id": row["variant_id"],
        "user_message": _message(connection, row["user_message_id"]),
        "assistant_message": _message(connection, row["assistant_message_id"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def get_turn(database, user_id: int, turn_id: str) -> dict[str, Any]:
    with database.connect() as connection:
        row = _turn(connection, turn_id, user_id)
        return serialize_turn(connection, row)


def _history(connection, conversation_id: int, limit: int = 12) -> list[dict[str, str]]:
    rows = connection.execute(
        """SELECT role,content_json FROM conversation_messages
           WHERE conversation_id=? AND role IN ('user','assistant')
           ORDER BY seq DESC LIMIT ?""",
        (conversation_id, limit),
    ).fetchall()
    history = []
    for row in reversed(rows):
        try:
            content = json.loads(row["content_json"]).get("content", "")
        except (json.JSONDecodeError, AttributeError):
            content = ""
        if isinstance(content, str) and content:
            history.append({"role": row["role"], "content": content[:4000]})
    return history[:-1] if history else []


def _sync_legacy_messages(connection, conversation) -> None:
    """Import any messages written before append mode was enabled."""
    if conversation["turn_mode"]:
        return
    try:
        legacy = json.loads(conversation["messages_json"])
    except json.JSONDecodeError:
        legacy = []
    if not isinstance(legacy, list):
        legacy = []
    created = conversation["created_at"] or conversation["updated_at"] or now()
    for seq, message in enumerate(legacy):
        if not isinstance(message, dict):
            continue
        role = message.get("role") if message.get("role") in {"user", "assistant", "system"} else "assistant"
        connection.execute(
            """INSERT OR IGNORE INTO conversation_messages(
                   conversation_id,seq,role,content_json,turn_id,created_at)
               VALUES(?,?,?,?,?,?)""",
            (
                conversation["id"], seq, role,
                json.dumps(message, ensure_ascii=False, separators=(",", ":")),
                "legacy", created,
            ),
        )


def _append_message(connection, conversation_id: int, role: str, content: dict[str, Any],
                    turn_id: str, created_at: str) -> int:
    seq = connection.execute(
        "SELECT COALESCE(MAX(seq),-1)+1 FROM conversation_messages WHERE conversation_id=?",
        (conversation_id,),
    ).fetchone()[0]
    cursor = connection.execute(
        """INSERT INTO conversation_messages(
               conversation_id,seq,role,content_json,turn_id,created_at)
           VALUES(?,?,?,?,?,?)""",
        (
            conversation_id, seq, role,
            json.dumps(content, ensure_ascii=False, separators=(",", ":")),
            turn_id, created_at,
        ),
    )
    return int(cursor.lastrowid)


def _answer(answer_fn, message: str, history: list[dict[str, str]],
            experiment_id: str) -> tuple[str, list[dict[str, Any]], dict[str, Any] | None]:
    result = answer_fn(message, history, experiment_id)
    if isinstance(result, str):
        return result, [], None
    answer = result.get("answer", "")
    sources = result.get("sources", [])
    action = result.get("action")
    if not isinstance(answer, str) or not answer.strip():
        raise TurnError(502, "AGENT_INVALID_RESPONSE", "AI 返回了空答案")
    if not isinstance(sources, list):
        sources = []
    return answer, sources[:10], action if isinstance(action, dict) else None


def _execute(database, row_id: str, answer_fn, context: dict[str, Any] | None = None) -> dict[str, Any]:
    with database.connect() as connection:
        row = connection.execute("SELECT * FROM agent_turns WHERE id=?", (row_id,)).fetchone()
        if row is None:
            raise TurnError(404, "TURN_NOT_FOUND", "轮次不存在")
        conversation_id = row["conversation_id"]
        active = connection.execute(
            """SELECT id FROM agent_turns
               WHERE conversation_id=? AND state IN ('pending','running') AND id<>?
               LIMIT 1""",
            (conversation_id, row_id),
        ).fetchone()
        if active is not None:
            # Defensive race fallback.  Do not raise before the execution
            # try/except: that would leave the just-claimed turn pending.
            connection.execute(
                """UPDATE agent_turns SET state='failed',error_code='TURN_IN_PROGRESS',
                       error_message='另一轮正在回答，请稍后重试本轮',updated_at=?
                   WHERE id=?""",
                (now(), row_id),
            )
            failed = connection.execute("SELECT * FROM agent_turns WHERE id=?", (row_id,)).fetchone()
            return serialize_turn(connection, failed)
        history = _history(connection, conversation_id)
        message = ""
        user_message = _message(connection, row["user_message_id"]) or {}
        message = str(user_message.get("content", ""))
        connection.execute(
            "UPDATE agent_turns SET state='running',error_code=NULL,error_message=NULL,updated_at=? WHERE id=?",
            (now(), row_id),
        )
    try:
        answer_call = answer_fn
        if context is not None:
            try:
                accepts_context = len(__import__("inspect").signature(answer_fn).parameters) >= 4
            except (TypeError, ValueError):
                accepts_context = False
            if accepts_context:
                answer_call = lambda text, messages, exp: answer_fn(text, messages, exp, context)
        answer, sources, action = _answer(answer_call, message, history, row["experiment_id"])
    except Exception as error:
        code = getattr(error, "code", "AGENT_UNAVAILABLE")
        safe_message = getattr(error, "message", "回答暂时失败，请重试")
        if not isinstance(safe_message, str) or len(safe_message) > 300:
            safe_message = "回答暂时失败，请重试"
        with database.connect() as connection:
            connection.execute(
                """UPDATE agent_turns SET state='failed',error_code=?,error_message=?,updated_at=?
                   WHERE id=?""",
                (code, safe_message, now(), row_id),
            )
            connection.execute(
                "UPDATE conversations SET updated_at=? WHERE id=?", (now(), conversation_id)
            )
            failed = connection.execute("SELECT * FROM agent_turns WHERE id=?", (row_id,)).fetchone()
            return serialize_turn(connection, failed)

    created_at = now()
    assistant = {"role": "assistant", "content": answer, "sources": sources}
    if action:
        assistant["lab_action"] = action
    with database.connect() as connection:
        assistant_id = _append_message(
            connection, conversation_id, "assistant", assistant, row_id, created_at
        )
        connection.execute(
            """UPDATE agent_turns SET state='completed',error_code=NULL,error_message=NULL,
                      assistant_message_id=?,updated_at=? WHERE id=?""",
            (assistant_id, created_at, row_id),
        )
        connection.execute(
            "UPDATE conversations SET messages_json=?,updated_at=? WHERE id=?",
            (canonical([
                *(m for m in []),  # kept empty; legacy column is a fallback snapshot only
            ]) if False else json.dumps(_snapshot_messages(connection, conversation_id), ensure_ascii=False),
             created_at, conversation_id),
        )
        completed = connection.execute("SELECT * FROM agent_turns WHERE id=?", (row_id,)).fetchone()
        return serialize_turn(connection, completed)


def _snapshot_messages(connection, conversation_id: int) -> list[dict[str, Any]]:
    rows = connection.execute(
        "SELECT content_json FROM conversation_messages WHERE conversation_id=? ORDER BY seq",
        (conversation_id,),
    ).fetchall()
    result = []
    for row in rows[-200:]:
        try:
            value = json.loads(row["content_json"])
            if isinstance(value, dict):
                result.append(value)
        except json.JSONDecodeError:
            continue
    return result


def submit_turn(database, user_id: int, conversation_id: int, data: dict[str, Any],
                answer_fn: Callable) -> tuple[dict[str, Any], bool]:
    submission = validate_submission(data)
    with _lock(conversation_id):
        turn_id = None
        replay = False
        with database.connect() as connection:
            conversation = _conversation(connection, conversation_id, user_id)
            existing = connection.execute(
                "SELECT * FROM agent_turns WHERE conversation_id=? AND client_request_id=?",
                (conversation_id, submission["client_request_id"]),
            ).fetchone()
            if existing is not None:
                if not __import__("hmac").compare_digest(
                    existing["request_fingerprint"], submission["fingerprint"]
                ):
                    raise TurnError(409, "REQUEST_ID_CONFLICT", "同一请求 ID 的内容不一致")
                turn_id = existing["id"]
                replay = True
                if existing["state"] in {"completed", "failed", "cancelled"}:
                    return serialize_turn(connection, existing), True
            else:
                active = connection.execute(
                    """SELECT id FROM agent_turns
                       WHERE conversation_id=? AND state IN ('pending','running') LIMIT 1""",
                    (conversation_id,),
                ).fetchone()
                if active is not None:
                    raise TurnError(409, "TURN_IN_PROGRESS", "当前对话还有一轮正在回答")
                _sync_legacy_messages(connection, conversation)
                created_at = now()
                turn_id = uuid.uuid4().hex
                user_content = {
                    "role": "user",
                    "content": submission["message"],
                    "experiment_id": submission["experiment_id"],
                    "variant_id": submission["variant_id"],
                }
                user_message_id = _append_message(
                    connection, conversation_id, "user", user_content, turn_id, created_at
                )
                title = conversation["title"]
                if title in {"", "新对话"}:
                    title = submission["message"][:60]
                connection.execute(
                    """INSERT INTO agent_turns(
                           id,conversation_id,client_request_id,request_fingerprint,state,
                           attempts,experiment_id,variant_id,user_message_id,created_at,updated_at)
                       VALUES(?,?,?,?, 'pending',1,?,?,?,?,?)""",
                    (
                        turn_id, conversation_id, submission["client_request_id"],
                        submission["fingerprint"], submission["experiment_id"],
                        submission["variant_id"], user_message_id, created_at, created_at,
                    ),
                )
                connection.execute(
                    "UPDATE conversations SET title=?,turn_mode=1,updated_at=? WHERE id=?",
                    (title, created_at, conversation_id),
                )
        if replay:
            return get_turn(database, user_id, turn_id), True
        return _execute(database, turn_id, answer_fn, {
            "user_id": user_id, "conversation_id": conversation_id, "turn_id": turn_id,
            "experiment_id": submission["experiment_id"],
            "variant_id": submission["variant_id"],
            "expected_revision": submission["expected_revision"],
            "client_request_id": submission["client_request_id"],
        }), False


def recover_interrupted_turns(database) -> int:
    """Recover turns left active by a previous process, never a live worker.

    Called once while the HTTP server is being constructed, before it starts
    accepting requests.  A process-local worker cannot still be running at
    that point.  These turns keep their original student message and become
    explicitly retryable instead of blocking the conversation forever.
    """
    with database.connect() as connection:
        cursor = connection.execute(
            """UPDATE agent_turns
               SET state='timeout',error_code='TURN_INTERRUPTED',
                   error_message='服务重启导致回答中断，请重试本轮',updated_at=?
               WHERE state IN ('pending','running')""",
            (now(),),
        )
        return int(cursor.rowcount)


def retry_turn(database, user_id: int, turn_id: str, answer_fn: Callable,
               context: dict[str, Any] | None = None) -> dict[str, Any]:
    with database.connect() as connection:
        row = _turn(connection, turn_id, user_id)
        conversation_id = row["conversation_id"]
    with _lock(conversation_id):
        with database.connect() as connection:
            # Re-read under the conversation lock and claim the retry
            # atomically.  Two tabs must not increment attempts or invoke the
            # model twice for the same failed turn.
            row = _turn(connection, turn_id, user_id)
            if row["state"] not in {"failed", "timeout"}:
                raise TurnError(409, "TURN_NOT_RETRYABLE", "只有失败或超时的轮次可以重试")
            if row["attempts"] >= 3:
                raise TurnError(409, "TURN_RETRY_LIMIT", "已达到最大重试次数，请新建对话")
            other_active = connection.execute(
                """SELECT id FROM agent_turns
                   WHERE conversation_id=? AND state IN ('pending','running') AND id<>?
                   LIMIT 1""",
                (conversation_id, turn_id),
            ).fetchone()
            if other_active is not None:
                raise TurnError(409, "TURN_IN_PROGRESS", "当前对话还有另一轮正在回答，请等待完成后再重试")
            later_turn = connection.execute(
                """SELECT id FROM agent_turns
                   WHERE conversation_id=? AND id<>? AND rowid>?
                   LIMIT 1""",
                (conversation_id, turn_id, row["turn_rowid"]),
            ).fetchone()
            if later_turn is not None:
                raise TurnError(
                    409, "TURN_SUPERSEDED",
                    "该轮之后已有新的对话，不能把旧回答追加到末尾；请在最新轮重试或新建对话",
                )
            claimed = connection.execute(
                """UPDATE agent_turns
                   SET attempts=attempts+1,state='pending',error_code=NULL,
                       error_message=NULL,updated_at=?
                   WHERE id=? AND state IN ('failed','timeout') AND attempts<3""",
                (now(), turn_id),
            )
            if claimed.rowcount != 1:
                raise TurnError(409, "TURN_NOT_RETRYABLE", "轮次状态已变化，请刷新后重试")
        retry_context = context or {
            "user_id": user_id, "conversation_id": conversation_id, "turn_id": turn_id,
            "experiment_id": row["experiment_id"], "variant_id": row["variant_id"],
            "expected_revision": None, "client_request_id": row["client_request_id"],
        }
        return _execute(database, turn_id, answer_fn, retry_context)


def conversation_messages(database, conversation) -> list[dict[str, Any]]:
    if not conversation["turn_mode"]:
        try:
            value = json.loads(conversation["messages_json"])
            return value if isinstance(value, list) else []
        except json.JSONDecodeError:
            return []
    with database.connect() as connection:
        return _snapshot_messages(connection, conversation["id"])
