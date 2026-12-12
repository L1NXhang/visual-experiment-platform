"""Validated experiment proposals and client-simulation run receipts.

The browser is the source of truth for the displayed simulation values.  This
module validates ownership, capability shape, finite measurements, action
state and idempotency; it does not turn a browser report into authoritative
physical measurement or a grade.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
MAX_PARAMS = 200
MAX_JSON = 120_000
MAX_JSON_DEPTH = 12
ACTION_TTL_MINUTES = 30
ALLOWED_ACTION_TYPES = {
    "configure_experiment", "run_experiment", "configure_and_run",
    "reset", "pause", "resume", "step", "select", "apply_document",
    "experiment_action", "previous", "next",
}
RUN_STATES = {"succeeded", "failed", "cancelled", "timeout"}


class LabError(ValueError):
    def __init__(self, status: int, code: str, message: str,
                 details: dict[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details or {}

    def as_dict(self) -> dict[str, Any]:
        return {"error": self.code, "code": self.code,
                "message": self.message, "details": self.details}


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fingerprint(value: Any) -> str:
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def _id(value: Any, field: str, *, maximum: int = 128, required: bool = True) -> str:
    if value in (None, "") and not required:
        return ""
    if not isinstance(value, str) or not ID_RE.fullmatch(value) or len(value) > maximum:
        raise LabError(400, "INVALID_IDENTIFIER", f"{field} 不是合法标识符", {"field": field})
    return value


def _json_depth(value: Any, depth: int = 0) -> int:
    if depth > MAX_JSON_DEPTH:
        return depth
    if isinstance(value, dict):
        return max((_json_depth(item, depth + 1) for item in value.values()), default=depth)
    if isinstance(value, list):
        return max((_json_depth(item, depth + 1) for item in value), default=depth)
    return depth


def _json_object(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise LabError(400, "INVALID_JSON", f"{field} 必须是对象")
    encoded = canonical(value)
    if len(encoded) > MAX_JSON or len(value) > MAX_PARAMS:
        raise LabError(413, "PAYLOAD_TOO_LARGE", f"{field} 过大")
    if _json_depth(value) > MAX_JSON_DEPTH:
        raise LabError(400, "JSON_DEPTH_EXCEEDED", f"{field} 嵌套超过 {MAX_JSON_DEPTH} 层")
    try:
        json.loads(encoded, parse_constant=lambda value: (_ for _ in ()).throw(ValueError()))
    except (ValueError, TypeError):
        raise LabError(400, "INVALID_JSON", f"{field} 含非有限数或非法 JSON") from None
    return value


SCHEMA = """
CREATE TABLE IF NOT EXISTS lab_actions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
    turn_id TEXT,
    experiment_id TEXT NOT NULL,
    variant_id TEXT NOT NULL DEFAULT '',
    action_type TEXT NOT NULL,
    params_json TEXT NOT NULL,
    expected_revision INTEGER,
    client_request_id TEXT,
    request_fingerprint TEXT NOT NULL,
    state TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    confirmed_at TEXT,
    used_at TEXT,
    run_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lab_actions_user ON lab_actions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_actions_turn ON lab_actions(turn_id);
"""

ACTION_COLUMNS = {"client_request_id": "TEXT", "semantic_action": "TEXT", "action_args_json": "TEXT"}

RUN_COLUMNS = {
    "action_id": "TEXT",
    "session_id": "TEXT",
    "revision": "INTEGER",
    "request_id": "TEXT",
    "client_request_id": "TEXT",
    "updated_at": "TEXT",
}


def ensure_schema(connection) -> None:
    connection.row_factory = __import__("sqlite3").Row
    connection.executescript(SCHEMA)
    action_columns = {row["name"] for row in connection.execute("PRAGMA table_info(lab_actions)")}
    for name, declaration in ACTION_COLUMNS.items():
        if name not in action_columns:
            connection.execute(f"ALTER TABLE lab_actions ADD COLUMN {name} {declaration}")
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(experiment_runs)")}
    for name, declaration in RUN_COLUMNS.items():
        if name not in columns:
            connection.execute(f"ALTER TABLE experiment_runs ADD COLUMN {name} {declaration}")
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_runs_user_created ON experiment_runs(user_id, created_at DESC)"
    )
    # Older builds could record more than one run for the same action.  Keep
    # every run and its measurements; preserve the newest action binding and
    # detach only older duplicate pointers before enforcing one-run-once.
    duplicate_run_actions = connection.execute(
        """SELECT action_id FROM experiment_runs
           WHERE action_id IS NOT NULL
           GROUP BY action_id HAVING COUNT(*)>1"""
    ).fetchall()
    for duplicate in duplicate_run_actions:
        rows = connection.execute(
            """SELECT id FROM experiment_runs WHERE action_id=?
               ORDER BY created_at DESC,id DESC""",
            (duplicate["action_id"],),
        ).fetchall()
        for row in rows[1:]:
            connection.execute("UPDATE experiment_runs SET action_id=NULL WHERE id=?", (row["id"],))
    connection.execute(
        """CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_action_once
           ON experiment_runs(action_id) WHERE action_id IS NOT NULL"""
    )
    connection.execute(
        "UPDATE lab_actions SET client_request_id=NULL WHERE client_request_id=''"
    )
    # Older builds had no unique constraint.  Preserve every action/run row;
    # collapse only duplicate request keys by suffixing older duplicates.
    # Exact request-ID replay remains deterministic for the newest row.
    duplicate_requests = connection.execute(
        """SELECT user_id,client_request_id,MAX(created_at) AS latest,COUNT(*) AS total
           FROM lab_actions WHERE client_request_id IS NOT NULL
           GROUP BY user_id,client_request_id HAVING COUNT(*)>1"""
    ).fetchall()
    for duplicate in duplicate_requests:
        rows = connection.execute(
            """SELECT id FROM lab_actions
               WHERE user_id=? AND client_request_id=?
               ORDER BY created_at DESC,id DESC""",
            (duplicate["user_id"], duplicate["client_request_id"]),
        ).fetchall()
        for index, row in enumerate(rows[1:], start=1):
            base = duplicate["client_request_id"][:100 - len(row["id"]) - 2]
            replacement = f"{base}-{row['id']}"
            suffix = 0
            while connection.execute(
                "SELECT 1 FROM lab_actions WHERE user_id=? AND client_request_id=?",
                (duplicate["user_id"], replacement),
            ).fetchone() is not None:
                suffix += 1
                tail = f"-{row['id']}-{suffix}"
                replacement = f"{base[:100 - len(tail)]}{tail}"
            connection.execute(
                "UPDATE lab_actions SET client_request_id=? WHERE id=?",
                (replacement, row["id"]),
            )
    connection.execute(
        """CREATE UNIQUE INDEX IF NOT EXISTS idx_lab_actions_user_request
           ON lab_actions(user_id,client_request_id)
           WHERE client_request_id IS NOT NULL"""
    )
    connection.commit()


def capabilities(project_root: Path) -> dict[str, dict[str, Any]]:
    """Load only validated capability references from experiment manifests."""
    root = Path(project_root) / "experiments"
    result = {}
    for path in root.glob("**/experiment.json"):
        try:
            manifest = json.loads(path.read_text(encoding="utf-8"))
            references = manifest.get("capabilities")
            if not references:
                continue
            if isinstance(references, str):
                references = [references]
            if not isinstance(references, list):
                continue
            for reference in references:
                if not isinstance(reference, str) or not reference or "\\" in reference:
                    continue
                relative = Path(reference)
                if relative.is_absolute() or any(part == ".." for part in relative.parts):
                    continue
                capability_path = path.parent / relative
                capability = json.loads(capability_path.read_text(encoding="utf-8"))
                experiment_id = capability["experimentId"]
                variant_id = capability.get("variantId", "")
                key = f"{experiment_id}:{variant_id}"
                result[key] = capability
        except (OSError, ValueError, KeyError, TypeError):
            # Registry build rejects malformed capabilities.  The server fails
            # closed for an unreadable optional capability rather than guessing.
            continue
    return result


def get_capability(project_root: Path, experiment_id: str, variant_id: str = "") -> dict[str, Any]:
    experiment_id = _id(experiment_id, "experiment_id", maximum=160)
    variant_id = _id(variant_id, "variant_id", maximum=80, required=False)
    catalog = capabilities(project_root)
    capability = catalog.get(f"{experiment_id}:{variant_id}")
    if capability is None and not variant_id:
        candidates = [value for key, value in catalog.items()
                      if value["experimentId"] == experiment_id and not value.get("variantId")]
        capability = candidates[0] if candidates else None
    if capability is None:
        raise LabError(404, "CAPABILITY_NOT_FOUND", "该实验尚未开放受控运行")
    if capability.get("protocolVersion") != 1 or capability.get("contractVersion") != 1:
        raise LabError(409, "CAPABILITY_VERSION_MISMATCH", "实验能力版本暂不兼容")
    allowed = capability.get("allowedActionTypes")
    if allowed is not None and (not isinstance(allowed, list) or any(not isinstance(item, str) for item in allowed)):
        raise LabError(409, "INVALID_CAPABILITY", "allowedActionTypes 必须是字符串数组")
    return capability


def validate_params(capability: dict[str, Any], params: Any, *, apply_defaults: bool = False,
                    require_study_variables: bool = False) -> dict[str, Any]:
    params = _json_object(params, "params")
    definitions = capability.get("parameters", {})
    if not isinstance(definitions, dict):
        raise LabError(409, "INVALID_CAPABILITY", "能力参数表无效")
    alias_to_canonical = {}
    for name, definition in definitions.items():
        for alias in definition.get("aliases", []) if isinstance(definition.get("aliases"), list) else []:
            if alias in params and name in params and params[alias] != params[name]:
                raise LabError(422, "CONFLICTING_PARAMETER_ALIASES",
                               f"参数 {name} 的规范字段与别名 {alias} 不一致", {"field": name})
            alias_to_canonical[alias] = name
    for alias, name in alias_to_canonical.items():
        if alias in params and name not in params:
            params = {**params, name: params[alias]}
    unknown = sorted(set(params) - set(definitions) - set(alias_to_canonical))
    if unknown:
        raise LabError(422, "UNKNOWN_PARAMETER", "包含能力清单未声明的参数", {"fields": unknown})
    cleaned = {}
    errors = []
    for name, definition in definitions.items():
        if name not in params:
            if apply_defaults and "default" in definition:
                cleaned[name] = definition["default"]
            continue
        value = params[name]
        kind = definition.get("type")
        valid = True
        if kind == "number":
            valid = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        elif kind == "integer":
            valid = isinstance(value, int) and not isinstance(value, bool)
        elif kind == "string":
            valid = isinstance(value, str) and len(value) <= 500
        elif kind == "boolean":
            valid = isinstance(value, bool)
        elif kind == "object":
            valid = isinstance(value, dict)
        elif kind == "array":
            valid = isinstance(value, list)
        if not valid:
            errors.append({"field": name, "code": "INVALID_TYPE"})
            continue
        if kind in {"object", "array"}:
            encoded_value = canonical(value)
            if len(encoded_value) > int(definition.get("maxJsonLength", MAX_JSON)):
                errors.append({"field": name, "code": "DOCUMENT_TOO_LARGE"})
                continue
            if _json_depth(value) > int(definition.get("maxDepth", MAX_JSON_DEPTH)):
                errors.append({"field": name, "code": "JSON_DEPTH_EXCEEDED"})
                continue
        if kind == "array" and "maxItems" in definition and len(value) > int(definition["maxItems"]):
            errors.append({"field": name, "code": "TOO_MANY_ITEMS", "maxItems": definition["maxItems"]})
            continue
        if kind == "array" and "minItems" in definition and len(value) < int(definition["minItems"]):
            errors.append({"field": name, "code": "TOO_FEW_ITEMS", "minItems": definition["minItems"]})
            continue
        if kind == "object":
            if "maxProperties" in definition and len(value) > int(definition["maxProperties"]):
                errors.append({"field": name, "code": "TOO_MANY_PROPERTIES"})
                continue
            required_keys = definition.get("requiredKeys") or []
            missing = [key for key in required_keys if key not in value]
            if missing:
                errors.append({"field": name, "code": "MISSING_DOCUMENT_KEYS", "fields": missing})
                continue
            allowed = definition.get("properties")
            if definition.get("additionalProperties") is False and isinstance(allowed, dict):
                extra = sorted(set(value) - set(allowed))
                if extra:
                    errors.append({"field": name, "code": "UNKNOWN_DOCUMENT_KEYS", "fields": extra})
                    continue
        if kind in {"number", "integer"}:
            minimum, maximum = definition.get("min"), definition.get("max")
            if minimum is not None and value < minimum or maximum is not None and value > maximum:
                errors.append({"field": name, "code": "PARAM_OUT_OF_RANGE",
                              "min": minimum, "max": maximum, "clamped": False})
                continue
            step = definition.get("step")
            if step:
                base = definition.get("default", minimum or 0)
                quotient = (float(value) - float(base)) / float(step)
                if abs(quotient - round(quotient)) > 1e-7:
                    errors.append({"field": name, "code": "PARAM_STEP_MISMATCH"})
                    continue
        if "enum" in definition and value not in definition["enum"]:
            errors.append({"field": name, "code": "INVALID_ENUM"})
            continue
        if definition.get("fixedByDefault") and value != definition.get("default"):
            errors.append({"field": name, "code": definition.get("fixedErrorCode", "PARAMETER_LOCKED")})
            continue
        cleaned[name] = value
    stage = cleaned.get("stage")
    rules = capability.get("stageRules") or {}
    if stage and isinstance(rules, dict):
        stage_rule = rules.get(stage)
        if isinstance(stage_rule, dict):
            for name, rule in stage_rule.items():
                if not isinstance(rule, dict) or name not in cleaned:
                    continue
                allowed = rule.get("allowedValues")
                if rule.get("rejectOtherValues") and isinstance(allowed, list) and cleaned[name] not in allowed:
                    errors.append({"field": name, "code": rule.get("code", "STAGE_CONFLICT")})
        study = (rules.get("studyVariables") or {}).get(stage)
        if require_study_variables and study and study not in params:
            errors.append({"field": study, "code": "MISSING_STUDY_VARIABLE",
                           "message": f"{stage} 阶段必须显式提供 {study}"})
    if errors:
        raise LabError(422, "INVALID_PARAMS", "实验参数未通过能力校验", {"errors": errors})
    return cleaned


def _owned_conversation(connection, user_id: int, conversation_id: Any) -> int | None:
    if conversation_id in (None, ""):
        return None
    if not isinstance(conversation_id, int) or isinstance(conversation_id, bool):
        raise LabError(400, "INVALID_CONVERSATION", "conversation_id 无效")
    row = connection.execute(
        "SELECT id FROM conversations WHERE id=? AND user_id=?", (conversation_id, user_id)
    ).fetchone()
    if row is None:
        raise LabError(404, "CONVERSATION_NOT_FOUND", "对话不存在")
    return conversation_id


def create_action(database, user_id: int, data: dict[str, Any], project_root: Path) -> dict[str, Any]:
    experiment_id = _id(data.get("experiment_id"), "experiment_id", maximum=160)
    variant_id = _id(data.get("variant_id"), "variant_id", maximum=80, required=False)
    capability = get_capability(project_root, experiment_id, variant_id)
    action_type = data.get("action_type", "configure_and_run")
    if action_type not in ALLOWED_ACTION_TYPES:
        raise LabError(400, "INVALID_ACTION_TYPE", "不支持的实验动作")
    raw_params = data.get("params", {})
    if action_type not in {"configure_experiment", "run_experiment", "configure_and_run"} \
            and isinstance(raw_params, dict):
        # Semantic commands do not configure the experiment.  In particular,
        # an empty document editor must not block load_sample/select_model.
        raw_params = {
            name: value for name, value in raw_params.items()
            if not (isinstance(value, (dict, list)) and not value
                    and "default" not in (capability.get("parameters", {}).get(name) or {}))
        }
    params = validate_params(
        capability, raw_params, apply_defaults=True,
        require_study_variables=action_type in {
            "configure_experiment", "run_experiment", "configure_and_run",
        },
    )
    allowed_types = capability.get("allowedActionTypes")
    # Every capability with parameters and a run measurement supports the
    # three foundational proposal types; semantic action lists control the
    # additional reset/pause/step/document operations only.
    if action_type in {"configure_experiment", "run_experiment", "configure_and_run"}:
        allowed_types = None
    if allowed_types is not None and action_type not in allowed_types:
        raise LabError(403, "ACTION_NOT_ALLOWED", "该实验能力不支持此动作",
                       {"actionType": action_type})
    action_args: dict[str, Any] = {}
    if action_type not in {"configure_experiment", "run_experiment", "configure_and_run"}:
        semantic_name = data.get("semantic_action")
        semantic = capability.get("semanticActions") or {}
        if not isinstance(semantic, dict) or semantic_name not in semantic:
            raise LabError(403, "ACTION_NOT_ALLOWED", "该实验未声明此语义动作",
                           {"semanticAction": semantic_name})
        definition = semantic[semantic_name]
        declared_type = definition.get("actionType") if isinstance(definition, dict) else None
        if declared_type is None and semantic_name in ALLOWED_ACTION_TYPES:
            declared_type = semantic_name
        if not isinstance(definition, dict) or declared_type != action_type:
            raise LabError(403, "ACTION_TYPE_MISMATCH", "语义动作与 action_type 不一致",
                           {"semanticAction": semantic_name, "actionType": action_type})
        action_args = validate_action_args(definition, data.get("args", data.get("action_args", {})))
    expected_revision = data.get("expected_revision")
    if expected_revision is not None and (
        not isinstance(expected_revision, int) or isinstance(expected_revision, bool)
        or expected_revision < 0
    ):
        raise LabError(400, "INVALID_REVISION", "expected_revision 必须是非负整数")
    turn_id = _id(data.get("turn_id"), "turn_id", required=False) or None
    request_id = _id(data.get("client_request_id") or data.get("request_id"),
                     "client_request_id", required=False) or None
    action_id = uuid.uuid4().hex
    timestamp = now()
    expires = (datetime.now(timezone.utc) + timedelta(minutes=ACTION_TTL_MINUTES)).isoformat(timespec="seconds")
    request_fingerprint = fingerprint({
        "experiment_id": experiment_id, "variant_id": variant_id,
        "params": params, "expected_revision": expected_revision,
        "action_type": action_type, "semantic_action": data.get("semantic_action"),
        "args": action_args,
        "conversation_id": data.get("conversation_id"), "turn_id": turn_id,
    })
    with database.connect() as connection:
        ensure_schema(connection)
        # Serialize idempotency lookup + insert for this short write transaction.
        connection.execute("BEGIN IMMEDIATE")
        conversation_id = _owned_conversation(connection, user_id, data.get("conversation_id"))
        if turn_id:
            if conversation_id is None:
                raise LabError(400, "MISSING_CONVERSATION", "指定 turn_id 时必须提供 conversation_id")
            if connection.execute(
                "SELECT 1 FROM agent_turns WHERE id=? AND conversation_id=?",
                (turn_id, conversation_id),
            ).fetchone() is None:
                raise LabError(404, "TURN_NOT_FOUND", "轮次不属于当前对话")
        if request_id:
            existing = connection.execute(
                "SELECT * FROM lab_actions WHERE user_id=? AND client_request_id=?",
                (user_id, request_id),
            ).fetchone()
            if existing:
                if existing["request_fingerprint"] != request_fingerprint:
                    raise LabError(409, "REQUEST_ID_CONFLICT", "同一请求对应不同实验参数")
                return public_action(existing)
        same_body = connection.execute(
            """SELECT * FROM lab_actions
               WHERE user_id=? AND request_fingerprint=?
                 AND state='proposed' AND expires_at>?
               ORDER BY created_at DESC LIMIT 1""",
            (user_id, request_fingerprint, timestamp),
        ).fetchone()
        if same_body:
            return public_action(same_body)
        connection.execute(
            """INSERT INTO lab_actions(
                   id,user_id,conversation_id,turn_id,experiment_id,variant_id,action_type,
                   params_json,expected_revision,client_request_id,request_fingerprint,
                   state,expires_at,created_at,updated_at,semantic_action,action_args_json)
               VALUES(?,?,?,?,?,?,?,?,?,?,?, 'proposed',?,?,?,?,?)""",
            (action_id, user_id, conversation_id, turn_id, experiment_id, variant_id,
             action_type, canonical(params), expected_revision, request_id, request_fingerprint,
             expires, timestamp, timestamp, data.get("semantic_action"), canonical(action_args)),
        )
        row = connection.execute("SELECT * FROM lab_actions WHERE id=?", (action_id,)).fetchone()
    return public_action(row)


def public_action(row) -> dict[str, Any]:
    return {
        "id": row["id"], "action_id": row["id"], "conversation_id": row["conversation_id"],
        "turn_id": row["turn_id"], "experiment_id": row["experiment_id"],
        "variant_id": row["variant_id"], "action_type": row["action_type"],
        "semantic_action": row["semantic_action"] if "semantic_action" in row.keys() else None,
        "params": json.loads(row["params_json"]),
        "args": json.loads(row["action_args_json"])
        if "action_args_json" in row.keys() and row["action_args_json"] else {},
        "expected_revision": row["expected_revision"], "state": row["state"],
        "expires_at": row["expires_at"], "run_id": row["run_id"],
        "created_at": row["created_at"], "updated_at": row["updated_at"],
        "confirmation_required": row["state"] == "proposed",
    }


def get_action(database, user_id: int, action_id: str) -> dict[str, Any]:
    action_id = _id(action_id, "action_id")
    with database.connect() as connection:
        ensure_schema(connection)
        row = connection.execute(
            "SELECT * FROM lab_actions WHERE id=? AND user_id=?", (action_id, user_id)
        ).fetchone()
    if row is None:
        raise LabError(404, "ACTION_NOT_FOUND", "实验动作不存在")
    return public_action(row)


def confirm_action(database, user_id: int, action_id: str, data: dict[str, Any]) -> dict[str, Any]:
    action_id = _id(action_id, "action_id")
    with database.connect() as connection:
        ensure_schema(connection)
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            "SELECT * FROM lab_actions WHERE id=? AND user_id=?", (action_id, user_id)
        ).fetchone()
        if row is None:
            raise LabError(404, "ACTION_NOT_FOUND", "实验动作不存在")
        if row["state"] == "confirmed":
            return public_action(row)
        if row["state"] == "used":
            raise LabError(409, "ACTION_ALREADY_USED", "该动作已执行，不能重复确认")
        if row["state"] != "proposed":
            raise LabError(409, "ACTION_NOT_CONFIRMABLE", "当前动作状态不可确认")
        if row["expires_at"] <= now():
            connection.execute("UPDATE lab_actions SET state='expired',updated_at=? WHERE id=?", (now(), action_id))
            raise LabError(410, "ACTION_EXPIRED", "实验方案已过期，请重新生成")
        if data.get("confirmed") is not True:
            raise LabError(400, "CONFIRMATION_REQUIRED", "必须由学生明确确认后才能执行")
        revision = data.get("expected_revision", row["expected_revision"])
        if row["expected_revision"] is not None and revision != row["expected_revision"]:
            raise LabError(409, "STALE_STATE", "实验配置已变化，请重新确认方案")
        connection.execute(
            "UPDATE lab_actions SET state='confirmed',confirmed_at=?,expected_revision=?,updated_at=? WHERE id=?",
            (now(), revision, now(), action_id),
        )
        row = connection.execute("SELECT * FROM lab_actions WHERE id=?", (action_id,)).fetchone()
    return public_action(row)


def validate_action_args(definition: dict[str, Any], value: Any) -> dict[str, Any]:
    """Validate semantic-action arguments against their explicit JSON schema."""
    args = _json_object(value if value is not None else {}, "args")
    schema = definition.get("argsSchema") or {}
    if not isinstance(schema, dict):
        raise LabError(409, "INVALID_CAPABILITY", "语义动作 argsSchema 无效")
    properties = schema.get("properties") or {}
    if not isinstance(properties, dict):
        raise LabError(409, "INVALID_CAPABILITY", "语义动作 argsSchema.properties 无效")
    required = schema.get("requiredKeys") or schema.get("required") or []
    if not isinstance(required, list) or any(not isinstance(key, str) for key in required):
        raise LabError(409, "INVALID_CAPABILITY", "语义动作必填参数声明无效")
    missing = [key for key in required if key not in args]
    if missing:
        raise LabError(422, "MISSING_ACTION_ARGS", "动作缺少必填参数", {"fields": missing})
    if schema.get("additionalProperties") is False:
        extra = sorted(set(args) - set(properties))
        if extra:
            raise LabError(422, "UNKNOWN_ACTION_ARGS", "动作包含未声明参数", {"fields": extra})
    if len(canonical(args)) > int(schema.get("maxJsonLength", MAX_JSON)):
        raise LabError(413, "PAYLOAD_TOO_LARGE", "动作参数过大")
    if _json_depth(args) > int(schema.get("maxDepth", MAX_JSON_DEPTH)):
        raise LabError(422, "JSON_DEPTH_EXCEEDED", "动作参数嵌套过深")
    cleaned = {}
    for name, item in args.items():
        rule = properties.get(name)
        if not isinstance(rule, dict):
            raise LabError(422, "UNKNOWN_ACTION_ARGS", "动作包含未声明参数", {"fields": [name]})
        kind = rule.get("type")
        valid = True
        if kind == "number":
            valid = isinstance(item, (int, float)) and not isinstance(item, bool) and math.isfinite(item)
        elif kind == "integer":
            valid = isinstance(item, int) and not isinstance(item, bool)
        elif kind == "string":
            valid = isinstance(item, str) and len(item) <= int(rule.get("maxLength", 500))
        elif kind == "boolean":
            valid = isinstance(item, bool)
        elif kind == "object":
            valid = isinstance(item, dict)
        elif kind == "array":
            valid = isinstance(item, list)
        else:
            raise LabError(409, "INVALID_CAPABILITY", f"动作参数 {name} 类型不受支持")
        if not valid:
            raise LabError(422, "INVALID_ACTION_ARGS", f"动作参数 {name} 类型或长度无效", {"field": name})
        if "enum" in rule and item not in rule["enum"]:
            raise LabError(422, "INVALID_ACTION_ARGS", f"动作参数 {name} 不在允许集合内",
                           {"field": name, "allowed": rule["enum"]})
        if kind in {"number", "integer"}:
            if "min" in rule and item < rule["min"] or "max" in rule and item > rule["max"]:
                raise LabError(422, "INVALID_ACTION_ARGS", f"动作参数 {name} 超出范围",
                               {"field": name, "min": rule.get("min"), "max": rule.get("max")})
        if kind in {"object", "array"}:
            encoded = canonical(item)
            if len(encoded) > int(rule.get("maxJsonLength", MAX_JSON)):
                raise LabError(413, "PAYLOAD_TOO_LARGE", f"动作参数 {name} 过大")
            if _json_depth(item) > int(rule.get("maxDepth", MAX_JSON_DEPTH)):
                raise LabError(422, "JSON_DEPTH_EXCEEDED", f"动作参数 {name} 嵌套过深")
            if kind == "object":
                required_keys = rule.get("requiredKeys") or rule.get("required") or []
                missing_keys = [key for key in required_keys if key not in item]
                if missing_keys:
                    raise LabError(422, "INVALID_ACTION_ARGS", f"动作参数 {name} 缺少必需字段",
                                   {"field": name, "fields": missing_keys})
                allowed = rule.get("properties")
                if rule.get("additionalProperties") is False and isinstance(allowed, dict):
                    extra_keys = sorted(set(item) - set(allowed))
                    if extra_keys:
                        raise LabError(422, "INVALID_ACTION_ARGS", f"动作参数 {name} 含未声明字段",
                                       {"field": name, "fields": extra_keys})
        cleaned[name] = item
    return cleaned


def complete_semantic_action(database, user_id: int, action_id: str) -> dict[str, Any]:
    """Consume a confirmed one-shot command without inventing a run receipt."""
    action_id = _id(action_id, "action_id")
    with database.connect() as connection:
        ensure_schema(connection)
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute(
            "SELECT * FROM lab_actions WHERE id=? AND user_id=?", (action_id, user_id)
        ).fetchone()
        if row is None:
            raise LabError(404, "ACTION_NOT_FOUND", "实验动作不存在")
        if not row["semantic_action"]:
            raise LabError(409, "NOT_A_SEMANTIC_ACTION", "普通运行必须通过实验回执消费")
        if row["state"] == "used":
            return public_action(row)
        if row["state"] != "confirmed":
            raise LabError(409, "ACTION_NOT_CONFIRMED", "动作尚未确认")
        connection.execute(
            "UPDATE lab_actions SET state='used',used_at=?,updated_at=? WHERE id=?",
            (now(), now(), action_id),
        )
        row = connection.execute("SELECT * FROM lab_actions WHERE id=?", (action_id,)).fetchone()
    return public_action(row)


def _assert_finite_json_numbers(value: Any, field: str, depth: int = 0) -> None:
    if depth > MAX_JSON_DEPTH:
        raise LabError(422, "INVALID_MEASUREMENT", f"{field} 嵌套过深")
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return
    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            raise LabError(422, "INVALID_MEASUREMENT", f"{field} 不是有限数")
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _assert_finite_json_numbers(item, f"{field}[{index}]", depth + 1)
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise LabError(422, "INVALID_MEASUREMENT", f"{field} 的键必须是字符串")
            _assert_finite_json_numbers(item, f"{field}.{key}", depth + 1)
        return
    raise LabError(422, "INVALID_MEASUREMENT", f"{field} 只能包含 JSON 值")


def _finite_measurements(value: Any, field: str = "measurements") -> dict[str, Any]:
    measurements = _json_object(value, field)
    if len(canonical(measurements)) > MAX_JSON:
        raise LabError(413, "PAYLOAD_TOO_LARGE", "测量数据过大")
    # Measurement values may be strings, booleans and bounded JSON structures
    # (counting-point objects, segment arrays, topology summaries).  Protocol
    # validation and capability schemas remain responsible for their meaning.
    _assert_finite_json_numbers(measurements, field)
    return measurements


def record_run(database, user_id: int, data: dict[str, Any], project_root: Path) -> dict[str, Any]:
    experiment_id = _id(data.get("experiment_id"), "experiment_id", maximum=160)
    variant_id = _id(data.get("variant_id"), "variant_id", maximum=80, required=False)
    capability = get_capability(project_root, experiment_id, variant_id)
    run_id = _id(data.get("run_id"), "run_id")
    action_id = _id(data.get("action_id"), "action_id", required=False) or None
    session_id = _id(data.get("session_id"), "session_id", required=False) or None
    request_id = _id(data.get("request_id"), "request_id", required=False) or None
    revision = data.get("revision")
    if revision is not None and (not isinstance(revision, int) or isinstance(revision, bool) or revision < 0):
        raise LabError(400, "INVALID_REVISION", "revision 必须是非负整数")
    status = data.get("status", "succeeded")
    if status not in RUN_STATES:
        raise LabError(400, "INVALID_RUN_STATUS", "运行状态无效")
    params = validate_params(capability, data.get("params", {}), apply_defaults=True)
    if not action_id and revision is None:
        raise LabError(400, "MISSING_REVISION", "运行回执必须绑定当前实验 revision")
    result = _json_object(data.get("result", {}), "result")
    measurements = _finite_measurements(data.get("measurements", result), "measurements")
    if data.get("provenance") not in {None, "client_simulation", "client_report"}:
        raise LabError(422, "INVALID_PROVENANCE", "只接受客户端仿真来源")
    timestamp = now()
    with database.connect() as connection:
        ensure_schema(connection)
        # Serialize same runId replay and one-time action consumption across
        # request threads and tabs.  All checks happen in this transaction.
        connection.execute("BEGIN IMMEDIATE")
        existing = connection.execute(
            "SELECT * FROM experiment_runs WHERE id=? AND user_id=?", (run_id, user_id)
        ).fetchone()
        if existing:
            same_binding = (
                existing["experiment_id"] == experiment_id
                and existing["variant_id"] == variant_id
                and existing["params_json"] == canonical(params)
                and (existing["action_id"] if "action_id" in existing.keys() else None) == action_id
                and (existing["session_id"] if "session_id" in existing.keys() else None) == session_id
                and existing["revision"] == revision
            )
            if not same_binding:
                raise LabError(409, "RUN_ID_CONFLICT", "同一 runId 对应不同实验、参数或会话绑定")
            return serialize_run(existing), True
        foreign = connection.execute("SELECT user_id FROM experiment_runs WHERE id=?", (run_id,)).fetchone()
        if foreign:
            raise LabError(404, "RUN_NOT_FOUND", "运行记录不存在")
        action = None
        if action_id:
            action = connection.execute(
                "SELECT * FROM lab_actions WHERE id=? AND user_id=?", (action_id, user_id)
            ).fetchone()
            if action is None:
                raise LabError(404, "ACTION_NOT_FOUND", "实验动作不存在")
            if action["state"] != "confirmed":
                raise LabError(409, "ACTION_NOT_CONFIRMED", "动作尚未确认或已使用")
            if "semantic_action" in action.keys() and action["semantic_action"]:
                raise LabError(409, "SEMANTIC_ACTION_NOT_A_RUN",
                               "该记录是语义动作，不是实验运行；请通过动作完成接口消费")
            if action["experiment_id"] != experiment_id or action["variant_id"] != variant_id:
                raise LabError(409, "ACTION_EXPERIMENT_MISMATCH", "动作与实验不匹配")
            if action["expires_at"] <= timestamp:
                raise LabError(410, "ACTION_EXPIRED", "动作已过期")
            # A proposal may be confirmed against the pre-config revision.
            # CONFIGURE atomically advances it; the resulting run binds that
            # new revision.  A caller-supplied stale expected revision is still
            # rejected by confirm_action and the adapter rejects stale runs.
            if action["expected_revision"] is not None and revision is None:
                raise LabError(409, "STALE_STATE", "运行缺少配置 revision")
            if canonical(json.loads(action["params_json"])) != canonical(params):
                raise LabError(409, "ACTION_PARAMS_MISMATCH", "运行参数与确认方案不一致")
            supplied_conversation = data.get("conversation_id")
            if (action["conversation_id"] is not None and supplied_conversation not in {None, ""}
                    and supplied_conversation != action["conversation_id"]):
                raise LabError(409, "ACTION_CONTEXT_MISMATCH", "运行不能改绑到其他对话")
            supplied_turn = data.get("turn_id")
            if (action["turn_id"] and supplied_turn not in {None, ""}
                    and supplied_turn != action["turn_id"]):
                raise LabError(409, "ACTION_CONTEXT_MISMATCH", "运行不能改绑到其他轮次")
        conversation_id = (action["conversation_id"] if action else None) or data.get("conversation_id")
        turn_id = (action["turn_id"] if action else None) or data.get("turn_id")
        conversation_id = _owned_conversation(connection, user_id, conversation_id)
        if turn_id and connection.execute(
            "SELECT 1 FROM agent_turns WHERE id=? AND conversation_id=?", (turn_id, conversation_id)
        ).fetchone() is None:
            raise LabError(404, "TURN_NOT_FOUND", "轮次不属于当前对话")
        connection.execute(
            """INSERT INTO experiment_runs(
                   id,user_id,conversation_id,turn_id,experiment_id,variant_id,contract_version,
                   params_json,result_json,provenance,status,created_at,action_id,session_id,
                   revision,request_id,client_request_id,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (run_id, user_id, conversation_id, turn_id, experiment_id, variant_id,
             int(capability.get("contractVersion", 1)), canonical(params),
             canonical({"result": result, "measurements": measurements}),
             "client_simulation", status, timestamp, action_id, session_id, revision,
             request_id, request_id, timestamp),
        )
        if action:
            connection.execute(
                "UPDATE lab_actions SET state='used',used_at=?,run_id=?,updated_at=? WHERE id=?",
                (timestamp, run_id, timestamp, action_id),
            )
        row = connection.execute("SELECT * FROM experiment_runs WHERE id=?", (run_id,)).fetchone()
    return serialize_run(row), False


def serialize_run(row) -> dict[str, Any]:
    payload = json.loads(row["result_json"])
    return {
        "id": row["id"], "run_id": row["id"], "experiment_id": row["experiment_id"],
        "variant_id": row["variant_id"], "conversation_id": row["conversation_id"],
        "turn_id": row["turn_id"], "action_id": row["action_id"] if "action_id" in row.keys() else None,
        "session_id": row["session_id"] if "session_id" in row.keys() else None,
        "revision": row["revision"] if "revision" in row.keys() else None,
        "contract_version": row["contract_version"], "params": json.loads(row["params_json"]),
        "result": payload.get("result", {}), "measurements": payload.get("measurements", {}),
        "provenance": row["provenance"], "status": row["status"], "created_at": row["created_at"],
        "authority": "client_simulation_report",
    }


def get_run(database, user_id: int, run_id: str) -> dict[str, Any]:
    run_id = _id(run_id, "run_id")
    with database.connect() as connection:
        ensure_schema(connection)
        row = connection.execute(
            "SELECT * FROM experiment_runs WHERE id=? AND user_id=?", (run_id, user_id)
        ).fetchone()
    if row is None:
        raise LabError(404, "RUN_NOT_FOUND", "运行记录不存在")
    return serialize_run(row)
