"""Versioned, licensed question bank and deterministic paper composition.

The module deliberately depends only on the Python standard library.  HTTP
authentication is handled by the caller: every paper read/write helper takes
the authenticated ``user_id`` and hides other users' records as 404.

``ensure_schema`` only adds new tables/indexes/triggers.  In particular it does
not add columns to the legacy ``papers`` table: bank metadata lives in the
existing ``payload_json`` column and immutable item snapshots live in
``paper_items``.
"""

from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import math
import re
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

try:  # Direct execution / unittest discovery with server/ on sys.path.
    from db import Database
except ImportError:  # python -m server.question_bank
    from .db import Database

SCHEMA_VERSION = 1
MAX_QUESTIONS = 100
MAX_TEXT = 20_000
BANK_MODES = {"question_bank", "bank", "questionBank"}
APPROVED_REVIEW = {"approved", "reviewed", "verified", "passed", "pass", "已审核", "审核通过"}
ALLOWED_LICENSE = {
    "licensed", "allowed", "cleared", "approved", "confirmed", "granted",
    "original_synthetic", "synthetic", "已授权", "许可", "授权明确",
}
UNPUBLISHED_REVIEW = {"pending", "draft", "unreviewed", "rejected", "待审核", "未审核"}
UNKNOWN_LICENSE = {"unknown", "pending", "unconfirmed", "rejected", "未确认", "未知"}

TYPE_ALIASES = {
    "single": "single_choice", "choice": "single_choice",
    "single_choice": "single_choice", "single-choice": "single_choice",
    "单选题": "single_choice", "单项选择": "single_choice",
    "multiple": "multiple_choice", "multi": "multiple_choice",
    "multiple_choice": "multiple_choice", "multiple-choice": "multiple_choice",
    "多选题": "multiple_choice", "多项选择": "multiple_choice",
    "true_false": "true_false", "boolean": "true_false", "judge": "true_false",
    "判断题": "true_false",
    "fill": "fill_blank", "blank": "fill_blank", "fill_blank": "fill_blank",
    "fill-blank": "fill_blank", "填空题": "fill_blank",
    "short": "short_answer", "essay": "short_answer", "short_answer": "short_answer",
    "short-answer": "short_answer", "问答题": "short_answer", "简答题": "short_answer",
    "解答题": "short_answer",
    "calculation": "calculation", "compute": "calculation", "计算题": "calculation",
    "experiment": "experiment", "experimental": "experiment", "实验题": "experiment",
    "experiment_reading": "experiment_reading", "experimental_reading": "experiment_reading",
    "reading": "experiment_reading", "实验读数题": "experiment_reading",
    "读数题": "experiment_reading",
}
DIFFICULTY_ALIASES = {
    "easy": "easy", "basic": "easy", "simple": "easy", "基础": "easy", "简单": "easy",
    "较易": "easy",
    "medium": "medium", "normal": "medium", "moderate": "medium", "中等": "medium",
    "中档": "medium",
    "hard": "hard", "difficult": "hard", "advanced": "hard", "困难": "hard", "提高": "hard",
    "较难": "hard",
}
TYPE_LABELS = {
    "single_choice": "单选题", "multiple_choice": "多选题", "true_false": "判断题",
    "fill_blank": "填空题", "short_answer": "简答题", "calculation": "计算题",
    "experiment": "实验题", "experiment_reading": "实验读数题",
}
DIFFICULTY_LABELS = {"easy": "基础", "medium": "中等", "hard": "困难"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS questions (
    question_id TEXT PRIMARY KEY,
    current_version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'published',
    review_status TEXT NOT NULL DEFAULT 'pending',
    license_status TEXT NOT NULL DEFAULT 'unknown',
    duplicate_group TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS question_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id TEXT NOT NULL REFERENCES questions(question_id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    subject TEXT NOT NULL,
    knowledge_ids TEXT NOT NULL DEFAULT '[]',
    experiment_refs TEXT NOT NULL DEFAULT '[]',
    type TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    stem TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    answer TEXT NOT NULL,
    answer_json TEXT NOT NULL,
    explanation TEXT NOT NULL DEFAULT '',
    score REAL NOT NULL DEFAULT 5,
    assets TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT '{}',
    review_status TEXT NOT NULL,
    license_status TEXT NOT NULL,
    duplicate_group TEXT NOT NULL DEFAULT '',
    content_hash TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    version_status TEXT NOT NULL DEFAULT 'published',
    published_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(question_id, version)
);
CREATE INDEX IF NOT EXISTS idx_question_versions_lookup
    ON question_versions(question_id, version);
CREATE INDEX IF NOT EXISTS idx_question_versions_facets
    ON question_versions(subject, type, difficulty, review_status, license_status);
CREATE TABLE IF NOT EXISTS paper_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    section_key TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL,
    question_version INTEGER NOT NULL,
    duplicate_group TEXT NOT NULL DEFAULT '',
    points REAL,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(paper_id, position)
);
CREATE INDEX IF NOT EXISTS idx_paper_items_paper ON paper_items(paper_id, position);
CREATE INDEX IF NOT EXISTS idx_paper_items_question ON paper_items(question_id, paper_id);
CREATE TABLE IF NOT EXISTS paper_compose_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    request_key TEXT NOT NULL,
    request_fingerprint TEXT NOT NULL,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    request_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, request_key)
);
CREATE INDEX IF NOT EXISTS idx_compose_fingerprint
    ON paper_compose_requests(user_id, request_fingerprint);
CREATE INDEX IF NOT EXISTS idx_compose_paper ON paper_compose_requests(paper_id);
CREATE TABLE IF NOT EXISTS question_bank_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

# Content columns are immutable once a version is published.  Review/license
# remain operational fields so rights can be revoked without rewriting content.
_FROZEN_COLUMNS = (
    "question_id,version,subject,knowledge_ids,experiment_refs,type,difficulty,"
    "stem,options,answer,answer_json,explanation,score,assets,source,"
    "duplicate_group,content_hash,payload_json,version_status,published_at"
)
FREEZE_TRIGGERS = f"""
CREATE TRIGGER IF NOT EXISTS question_versions_freeze_update
BEFORE UPDATE OF {_FROZEN_COLUMNS} ON question_versions
WHEN OLD.published_at IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'published question version is frozen');
END;
CREATE TRIGGER IF NOT EXISTS question_versions_freeze_delete
BEFORE DELETE ON question_versions
WHEN OLD.published_at IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'published question version cannot be deleted');
END;
"""

_COMPOSE_LOCK_GUARD = threading.Lock()
_COMPOSE_LOCKS: dict[int, threading.RLock] = {}


class QuestionBankError(ValueError):
    """A safe, API-mappable error with optional structured details."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        details: Mapping[str, Any] | None = None,
    ):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = dict(details or {})

    def as_dict(self) -> dict[str, Any]:
        return {
            "error": self.code,
            "code": self.code,
            "message": self.message,
            "details": self.details,
        }


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fingerprint(value: Any) -> str:
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


def _as_text(value: Any, field: str, *, required: bool = False, maximum: int = 500) -> str:
    if value is None:
        value = ""
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        raise QuestionBankError(422, "INVALID_QUESTION", f"{field} 必须是文本")
    text = str(value).strip()
    if required and not text:
        raise QuestionBankError(422, "MISSING_FIELD", f"缺少必填字段 {field}", {"field": field})
    if len(text) > maximum or any(ord(char) < 32 and char not in "\n\r\t" for char in text):
        raise QuestionBankError(422, "INVALID_FIELD", f"{field} 长度或控制字符无效", {"field": field})
    return text


def _string_list(value: Any, field: str = "values") -> list[str]:
    if value is None or value == "":
        return []
    if isinstance(value, str):
        raw: Sequence[Any] = re.split(r"[,，、;；]", value)
    elif isinstance(value, Mapping):
        raw = [value]
    elif isinstance(value, (list, tuple, set)):
        raw = value
    else:
        raise QuestionBankError(422, "INVALID_FIELD", f"{field} 必须是字符串或数组")
    result: list[str] = []
    for entry in raw:
        if isinstance(entry, Mapping):
            entry = entry.get("id", entry.get("value", entry.get("name", "")))
        text = _as_text(entry, field, maximum=160)
        if text and text not in result:
            result.append(text)
    return result


def _number(value: Any, field: str, *, default: float | None = None,
            minimum: float = 0, maximum: float = 1000) -> float | None:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        raise QuestionBankError(422, "INVALID_FIELD", f"{field} 必须是数字")
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise QuestionBankError(422, "INVALID_FIELD", f"{field} 必须是数字") from None
    if not math.isfinite(number) or not minimum <= number <= maximum:
        raise QuestionBankError(
            422, "INVALID_FIELD", f"{field} 超出允许范围", {"field": field, "min": minimum, "max": maximum}
        )
    return number


def _score(value: float | None) -> int | float | None:
    if value is None:
        return None
    return int(value) if abs(value - round(value)) < 1e-9 else round(value, 3)


def _normalize_review(value: Any) -> str:
    if value is True:
        return "approved"
    if value is False or value is None or value == "":
        return "pending"
    text = str(value).strip().lower()
    if text in APPROVED_REVIEW:
        return "approved"
    if text in UNPUBLISHED_REVIEW:
        return text if text in {"pending", "draft", "rejected"} else "pending"
    return text


def _normalize_license(value: Any) -> str:
    if value is True:
        return "licensed"
    if value is False or value is None or value == "":
        return "unknown"
    text = str(value).strip().lower()
    if text in ALLOWED_LICENSE:
        return "licensed" if text not in {"original_synthetic", "synthetic"} else text
    if text in UNKNOWN_LICENSE:
        return "unknown"
    return text


def _authorized(review_status: str, license_status: str) -> bool:
    return review_status == "approved" and (
        license_status in ALLOWED_LICENSE or license_status in {"original_synthetic", "synthetic"}
    )


def _normalize_assets(value: Any) -> list[dict[str, Any]]:
    if value in (None, ""):
        return []
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        raise QuestionBankError(422, "INVALID_ASSETS", "assets 必须是数组")
    assets = []
    for entry in value[:20]:
        if isinstance(entry, str):
            entry = {"asset_id": entry}
        if not isinstance(entry, Mapping):
            raise QuestionBankError(422, "INVALID_ASSETS", "图片资产描述无效")
        asset_id = entry.get("asset_id", entry.get("id", ""))
        if not isinstance(asset_id, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,159}", asset_id):
            raise QuestionBankError(
                422, "INVALID_ASSET_ID", "仅允许受控资产 ID，不允许 URL、绝对路径或目录穿越"
            )
        if ".." in asset_id or "/" in asset_id or "\\" in asset_id:
            raise QuestionBankError(422, "INVALID_ASSET_ID", "非法资产 ID")
        safe = {"asset_id": asset_id}
        for key in ("alt", "caption"):
            if key in entry:
                safe[key] = _as_text(entry[key], f"assets.{key}", maximum=300)
        assets.append(safe)
    return assets


def _normalize_options(qtype: str, value: Any) -> list[str]:
    if value in (None, ""):
        value = []
    elif isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            parsed = [line for line in value.splitlines() if line.strip()]
        value = parsed
    if not isinstance(value, list):
        raise QuestionBankError(422, "INVALID_OPTIONS", "options 必须是数组")
    options = [_as_text(option, "options", required=True, maximum=1000) for option in value]
    if qtype in {"single_choice", "multiple_choice"} and len(options) < 2:
        raise QuestionBankError(422, "INVALID_OPTIONS", "选择题至少需要两个选项")
    return options


def _normalize_answer(value: Any) -> tuple[Any, str]:
    if value is None:
        raise QuestionBankError(422, "MISSING_ANSWER", "缺少答案", {"field": "answer"})
    if isinstance(value, str):
        answer = value.strip()
        if not answer:
            raise QuestionBankError(422, "MISSING_ANSWER", "答案不能为空", {"field": "answer"})
        return answer, answer
    if isinstance(value, (list, dict)):
        if not value:
            raise QuestionBankError(422, "MISSING_ANSWER", "答案不能为空", {"field": "answer"})
        encoded = canonical_json(value)
        return value, encoded
    if isinstance(value, (int, float, bool)):
        return value, str(value)
    raise QuestionBankError(422, "INVALID_ANSWER", "答案结构不受支持")


def normalize_question(record: Mapping[str, Any]) -> dict[str, Any]:
    """Validate and normalize one source record; raise on the first bad field."""

    if not isinstance(record, Mapping):
        raise QuestionBankError(422, "INVALID_RECORD", "每一行必须是 JSON 对象")
    question_id = _as_text(
        record.get("question_id", record.get("id")), "question_id", required=True, maximum=128
    )
    subject = _as_text(record.get("subject"), "subject", required=True, maximum=80)
    raw_type = _as_text(record.get("type", record.get("question_type", "")), "type", maximum=80)
    qtype = TYPE_ALIASES.get(raw_type.strip().lower().replace(" ", "_").replace("-", "_"))
    if qtype is None:
        qtype = TYPE_ALIASES.get(raw_type)
    if qtype is None:
        raise QuestionBankError(422, "INVALID_TYPE", f"不支持的题型: {raw_type}", {"field": "type"})
    raw_difficulty = _as_text(record.get("difficulty"), "difficulty", required=True, maximum=40)
    difficulty = DIFFICULTY_ALIASES.get(raw_difficulty.strip().lower())
    if difficulty is None:
        raise QuestionBankError(
            422, "INVALID_DIFFICULTY", f"非法难度: {raw_difficulty}", {"field": "difficulty"}
        )
    stem = _as_text(record.get("stem", record.get("question")), "stem", required=True, maximum=MAX_TEXT)
    answer, answer_text = _normalize_answer(record.get("answer"))
    explanation = _as_text(record.get("explanation", record.get("analysis", "")), "explanation", maximum=MAX_TEXT)
    knowledge_ids = _string_list(
        record.get("knowledge_ids", record.get("knowledge_points", record.get("knowledge", []))),
        "knowledge_ids",
    )
    experiment_refs = _string_list(
        record.get("experiment_refs", record.get("experiment_id", record.get("experiments", []))),
        "experiment_refs",
    )
    score = _number(
        record.get("score", record.get("points", record.get("default_points"))),
        "score", default=5, minimum=0,
    )
    if "score" in record and "points" in record:
        other = _number(record.get("points"), "points", default=5, minimum=0)
        if other is not None and score is not None and abs(other - score) > 1e-6:
            raise QuestionBankError(422, "SCORE_CONFLICT", "score 与 points 不一致")
    assets = _normalize_assets(record.get("assets"))
    source_value = record.get("source", record.get("provenance", {}))
    if isinstance(source_value, str):
        source: dict[str, Any] = {"reference": source_value.strip()[:1000]}
    elif isinstance(source_value, Mapping):
        # Only JSON-safe scalar/list metadata is retained.  This field is never
        # included in public facets or DOCX output.
        source = json.loads(canonical_json(dict(source_value)))
    elif source_value in (None, ""):
        source = {}
    else:
        raise QuestionBankError(422, "INVALID_SOURCE", "source 必须是对象或字符串")
    review_status = _normalize_review(
        record.get("review_status", record.get("reviewed", record.get("review_state")))
    )
    license_status = _normalize_license(
        record.get("license_status", record.get("usage_status", record.get("rights_status",
                    record.get("licensed", record.get("license")))))
    )
    duplicate_group = _as_text(
        record.get("duplicate_group", record.get("near_duplicate_key", "")),
        "duplicate_group", maximum=160,
    )
    options = _normalize_options(qtype, record.get("options", record.get("choices")))
    return {
        "question_id": question_id,
        "subject": subject,
        "knowledge_ids": knowledge_ids,
        "experiment_refs": experiment_refs,
        "type": qtype,
        "difficulty": difficulty,
        "stem": stem,
        "options": options,
        "answer": answer,
        "answer_text": answer_text,
        "explanation": explanation,
        "score": score,
        "assets": assets,
        "source": source,
        "review_status": review_status,
        "license_status": license_status,
        "duplicate_group": duplicate_group,
    }


def _content_hash(q: Mapping[str, Any]) -> str:
    return fingerprint({
        key: q[key] for key in (
            "subject", "knowledge_ids", "experiment_refs", "type", "difficulty", "stem",
            "options", "answer", "explanation", "score", "assets", "source", "duplicate_group",
        )
    })


def ensure_schema(connection: sqlite3.Connection | Any) -> None:
    """Create all P2 tables and freeze triggers; safe to call repeatedly."""

    if hasattr(connection, "connect"):
        with connection.connect() as managed_connection:
            ensure_schema(managed_connection)
        return
    connection.row_factory = sqlite3.Row
    required_objects = {
        "papers", "questions", "question_versions", "paper_items",
        "paper_compose_requests", "question_bank_meta",
        "question_versions_freeze_update", "question_versions_freeze_delete",
    }
    existing_objects = {
        row[0] for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type IN ('table','trigger')"
        ).fetchall()
    }
    if required_objects.issubset(existing_objects):
        if connection.execute(
            "SELECT 1 FROM question_bank_meta WHERE key='generation'"
        ).fetchone() is None:
            connection.execute(
                "INSERT INTO question_bank_meta(key,value) VALUES('generation','0')"
            )
        return
    # Standalone callers may only have created a bare connection.  CREATE IF NOT
    # EXISTS does not alter an existing legacy papers table.
    connection.execute("""
        CREATE TABLE IF NOT EXISTS papers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    connection.executescript(SCHEMA)
    connection.executescript(FREEZE_TRIGGERS)
    connection.execute(
        "INSERT OR IGNORE INTO question_bank_meta(key,value) VALUES('schema_version',?)",
        (str(SCHEMA_VERSION),),
    )
    connection.execute(
        "INSERT OR IGNORE INTO question_bank_meta(key,value) VALUES('generation','0')"
    )
    # Commit schema/bootstrap work before callers open their composition
    # transaction.  Selection itself must not call this function mid-write.
    connection.commit()


def bank_generation(connection: sqlite3.Connection) -> int:
    row = connection.execute(
        "SELECT value FROM question_bank_meta WHERE key='generation'"
    ).fetchone()
    try:
        return int(row["value"]) if row is not None else 0
    except (TypeError, ValueError):
        return 0


def question_bank_version(connection: sqlite3.Connection) -> int:
    return bank_generation(connection)


def _bump_generation(connection: sqlite3.Connection) -> int:
    generation = bank_generation(connection) + 1
    connection.execute(
        "INSERT INTO question_bank_meta(key,value) VALUES('generation',?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (str(generation),),
    )
    return generation


def _store_version(connection: sqlite3.Connection, q: Mapping[str, Any], version: int,
                   content_hash: str, timestamp: str, published: bool) -> None:
    payload = dict(q)
    payload["question_version"] = version
    payload["content_hash"] = content_hash
    connection.execute(
        """INSERT INTO question_versions(
               question_id,version,subject,knowledge_ids,experiment_refs,type,difficulty,
               stem,options,answer,answer_json,explanation,score,assets,source,
               review_status,license_status,duplicate_group,content_hash,payload_json,
               version_status,published_at,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            q["question_id"], version, q["subject"], canonical_json(q["knowledge_ids"]),
            canonical_json(q["experiment_refs"]), q["type"], q["difficulty"], q["stem"],
            canonical_json(q["options"]), q["answer_text"], canonical_json(q["answer"]),
            q["explanation"], q["score"], canonical_json(q["assets"]),
            canonical_json(q["source"]), q["review_status"], q["license_status"],
            q["duplicate_group"], content_hash, canonical_json(payload),
            "published" if published else "draft", timestamp if published else None, timestamp,
        ),
    )


def _upsert_one(connection: sqlite3.Connection, q: Mapping[str, Any], *,
                allow_unauthorized: bool) -> tuple[str, int]:
    authorized = _authorized(q["review_status"], q["license_status"])
    if not authorized and not allow_unauthorized:
        if q["review_status"] != "approved":
            raise QuestionBankError(
                422, "REVIEW_NOT_APPROVED", "题目未经审核通过",
                {"field": "review_status", "value": q["review_status"]},
            )
        raise QuestionBankError(
            422, "LICENSE_REQUIRED", "题目缺少明确使用许可",
            {"field": "license_status", "value": q["license_status"]},
        )
    timestamp = now()
    existing = connection.execute(
        "SELECT * FROM questions WHERE question_id=?", (q["question_id"],)
    ).fetchone()
    content_hash = _content_hash(q)
    if existing is None:
        connection.execute(
            """INSERT INTO questions(
                   question_id,current_version,status,review_status,license_status,
                   duplicate_group,created_at,updated_at)
               VALUES(?,1,?,?,?,?,?,?)""",
            (
                q["question_id"], "published" if authorized else "draft",
                q["review_status"], q["license_status"], q["duplicate_group"], timestamp, timestamp,
            ),
        )
        _store_version(connection, q, 1, content_hash, timestamp, authorized)
        return "added", 1

    current = connection.execute(
        """SELECT * FROM question_versions
           WHERE question_id=? AND version=?""",
        (q["question_id"], existing["current_version"]),
    ).fetchone()
    if current is not None and current["content_hash"] == content_hash:
        status_changed = (
            current["review_status"] != q["review_status"]
            or current["license_status"] != q["license_status"]
        )
        if status_changed:
            # Rights/review are operational and intentionally mutable; all
            # actual question content remains frozen by the trigger.  A draft
            # content hash being approved for the first time also becomes
            # published here.
            if authorized and current["published_at"] is None:
                connection.execute(
                    """UPDATE question_versions
                       SET review_status=?,license_status=?,version_status='published',
                           published_at=? WHERE id=?""",
                    (q["review_status"], q["license_status"], timestamp, current["id"]),
                )
            else:
                connection.execute(
                    "UPDATE question_versions SET review_status=?,license_status=? WHERE id=?",
                    (q["review_status"], q["license_status"], current["id"]),
                )
            connection.execute(
                """UPDATE questions SET review_status=?,license_status=?,status=?,
                       duplicate_group=?,updated_at=? WHERE question_id=?""",
                (
                    q["review_status"], q["license_status"],
                    "published" if authorized else "draft", q["duplicate_group"],
                    timestamp, q["question_id"],
                ),
            )
            return "updated", existing["current_version"]
        return "skipped", existing["current_version"]

    next_version = int(connection.execute(
        "SELECT COALESCE(MAX(version),0)+1 FROM question_versions WHERE question_id=?",
        (q["question_id"],),
    ).fetchone()[0])
    _store_version(connection, q, next_version, content_hash, timestamp, authorized)
    connection.execute(
        """UPDATE questions SET current_version=?,status=?,review_status=?,license_status=?,
               duplicate_group=?,updated_at=? WHERE question_id=?""",
        (
            next_version, "published" if authorized else "draft", q["review_status"],
            q["license_status"], q["duplicate_group"], timestamp, q["question_id"],
        ),
    )
    return "updated", next_version


def _import_lines(connection: sqlite3.Connection, lines: Iterable[str], *,
                  source_name: str, allow_unauthorized: bool) -> dict[str, Any]:
    ensure_schema(connection)
    counts = {"added": 0, "updated": 0, "skipped": 0, "failed": 0}
    rows: list[dict[str, Any]] = []
    seen: dict[str, int] = {}
    changed = False
    total = 0

    for line_number, raw_line in enumerate(lines, 1):
        if isinstance(raw_line, bytes):
            raw_line = raw_line.decode("utf-8-sig")
        text = str(raw_line).strip()
        if not text:
            continue
        total += 1
        result: dict[str, Any] = {"line": line_number, "action": "failed"}
        question_id = None
        savepoint = f"question_import_{line_number}"
        connection.execute(f"SAVEPOINT {savepoint}")
        try:
            try:
                record = json.loads(text)
            except json.JSONDecodeError as error:
                raise QuestionBankError(
                    422, "INVALID_JSON", f"第 {line_number} 行不是合法 JSON: {error.msg}",
                    {"line": line_number},
                ) from None
            if not isinstance(record, dict):
                raise QuestionBankError(422, "INVALID_RECORD", "每一行必须是 JSON 对象")
            raw_id = record.get("question_id", record.get("id"))
            if raw_id is not None:
                question_id = str(raw_id)[:128]
                result["question_id"] = question_id
            if question_id and question_id in seen:
                raise QuestionBankError(
                    422, "DUPLICATE_QUESTION_ID",
                    f"第 {line_number} 行题目 ID 与第 {seen[question_id]} 行重复",
                    {"line": line_number, "duplicate_of_line": seen[question_id]},
                )
            if question_id:
                # Reserve the ID even if this first row fails validation: a
                # later corrected row in the same file is still a duplicate.
                seen[question_id] = line_number
            q = normalize_question(record)
            question_id = q["question_id"]
            seen.setdefault(question_id, line_number)
            result["question_id"] = question_id
            action, version = _upsert_one(
                connection, q, allow_unauthorized=allow_unauthorized
            )
            if question_id:
                seen.setdefault(question_id, line_number)
            result.update({"action": action, "version": version})
            counts[action] += 1
            if action != "skipped":
                changed = True
            connection.execute(f"RELEASE SAVEPOINT {savepoint}")
        except QuestionBankError as error:
            connection.execute(f"ROLLBACK TO SAVEPOINT {savepoint}")
            connection.execute(f"RELEASE SAVEPOINT {savepoint}")
            counts["failed"] += 1
            result.update({
                "action": "failed", "code": error.code, "message": error.message,
                "errors": [{"code": error.code, "message": error.message, **error.details}],
            })
        except sqlite3.IntegrityError as error:
            connection.execute(f"ROLLBACK TO SAVEPOINT {savepoint}")
            connection.execute(f"RELEASE SAVEPOINT {savepoint}")
            counts["failed"] += 1
            result.update({
                "action": "failed", "code": "DATABASE_CONSTRAINT", "message": str(error),
                "errors": [{"code": "DATABASE_CONSTRAINT", "message": str(error)}],
            })
        rows.append(result)

    generation = _bump_generation(connection) if changed else bank_generation(connection)
    report = {
        "source": source_name,
        "total": total,
        **counts,
        "counts": dict(counts),
        "rows": rows,
        "results": rows,
        "errors": [row for row in rows if row["action"] == "failed"],
        "bank_version": generation,
        "questionBankVersion": generation,
    }
    return report


def import_jsonl(
    database: sqlite3.Connection | Any,
    source: str | Path | Iterable[str],
    *,
    source_name: str | None = None,
    allow_unauthorized: bool = False,
) -> dict[str, Any]:
    """Import JSONL from a path, JSONL text, or an iterable of lines.

    Invalid rows are isolated by savepoints and do not prevent other valid
    rows from being imported.  A caller-managed outer transaction is left for
    the caller to commit; an implicit transaction opened here is committed.
    Unauthorized rows fail unless
    ``allow_unauthorized=True``, in which case they are stored as unpublished
    drafts and never enter facets or selection.
    """

    managed = hasattr(database, "connect")
    if isinstance(source, Path):
        path = source
        lines = path.read_text(encoding="utf-8-sig").splitlines()
        name = source_name or path.name
    elif isinstance(source, str) and "\n" not in source and "\r" not in source:
        # A single non-JSON string is treated as a path by the CLI-facing API.
        try:
            path = Path(source)
            if path.exists():
                lines = path.read_text(encoding="utf-8-sig").splitlines()
                name = source_name or path.name
            else:
                lines = source.splitlines()
                name = source_name or "<memory>"
        except OSError:
            lines = source.splitlines()
            name = source_name or "<memory>"
    elif isinstance(source, str):
        lines = source.splitlines()
        name = source_name or "<memory>"
    else:
        lines = source
        name = source_name or "<iterable>"

    if managed:
        with database.connect() as connection:
            return _import_lines(
                connection, lines, source_name=name, allow_unauthorized=allow_unauthorized
            )
    started_transaction = not database.in_transaction
    try:
        report = _import_lines(
            database, lines, source_name=name, allow_unauthorized=allow_unauthorized
        )
        if started_transaction:
            database.commit()
        return report
    except Exception:
        if started_transaction:
            database.rollback()
        raise


def import_records(database: Any, records: Iterable[Mapping[str, Any]], *,
                   source_name: str = "<records>", allow_unauthorized: bool = False) -> dict[str, Any]:
    lines = [canonical_json(record) for record in records]
    return import_jsonl(
        database, lines, source_name=source_name, allow_unauthorized=allow_unauthorized
    )


def _facet_label(kind: str, value: str) -> str:
    if kind == "types":
        return TYPE_LABELS.get(value, value)
    if kind == "difficulties":
        return DIFFICULTY_LABELS.get(value, value)
    return value


def get_facets(database: Any, *, subject: str | None = None) -> dict[str, Any]:
    """Return counts derived only from current, published, licensed metadata."""

    managed = hasattr(database, "connect")
    if managed:
        with database.connect() as connection:
            ensure_schema(connection)
            return _facets_connection(connection, subject=subject)
    ensure_schema(database)
    return _facets_connection(database, subject=subject)


def _facets_connection(connection: sqlite3.Connection, *, subject: str | None = None) -> dict[str, Any]:
    where = """qv.version=(
                   SELECT MAX(published.version) FROM question_versions published
                   WHERE published.question_id=q.question_id
                     AND published.published_at IS NOT NULL
                     AND published.version_status='published'
               )
               AND qv.published_at IS NOT NULL
               AND qv.version_status='published'
               AND qv.review_status='approved'
               AND qv.license_status IN ('licensed','original_synthetic','synthetic')"""
    values: list[Any] = []
    if subject:
        where += " AND qv.subject=?"
        values.append(subject)
    rows = connection.execute(
        f"""SELECT qv.subject,qv.knowledge_ids,qv.type,qv.difficulty
            FROM questions q JOIN question_versions qv
              ON qv.question_id=q.question_id
            WHERE {where}""",
        values,
    ).fetchall()
    counters: dict[str, dict[str, int]] = {
        "subjects": {}, "knowledge_points": {}, "types": {}, "difficulties": {},
    }
    for row in rows:
        counters["subjects"][row["subject"]] = counters["subjects"].get(row["subject"], 0) + 1
        for field, column in (("knowledge_points", "knowledge_ids"),):
            try:
                knowledge = json.loads(row[column])
            except (TypeError, json.JSONDecodeError):
                knowledge = []
            for value in set(knowledge):
                if isinstance(value, str) and value:
                    counters[field][value] = counters[field].get(value, 0) + 1
        for field, column in (("types", "type"), ("difficulties", "difficulty")):
            value = row[column]
            counters[field][value] = counters[field].get(value, 0) + 1

    result: dict[str, Any] = {
        "total": len(rows),
        "questionBankVersion": bank_generation(connection),
        "question_bank_version": bank_generation(connection),
    }
    for field, counts in counters.items():
        entries = [
            {"value": value, "id": value, "label": _facet_label(field, value), "count": count}
            for value, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        ]
        result[field] = entries
        result[f"{field}_counts"] = {entry["value"]: entry["count"] for entry in entries}
    # Common singular aliases used by simple filter forms.
    result["knowledge"] = result["knowledge_points"]
    result["question_types"] = result["types"]
    return result


def facets(database: Any, **kwargs: Any) -> dict[str, Any]:
    return get_facets(database, **kwargs)


def _number_list(value: Any) -> list[float] | None:
    if value is None:
        return None
    if not isinstance(value, (list, tuple)):
        return None
    result = []
    for entry in value:
        number = _number(entry, "score_plan", minimum=0)
        if number is None:
            raise QuestionBankError(422, "INVALID_SCORE_PLAN", "score_plan 不能含空分值")
        result.append(number)
    return result


def _parse_count(value: Any, field: str, *, default: int | None = None) -> int:
    if value is None or value == "":
        if default is not None:
            return default
        raise QuestionBankError(422, "MISSING_FIELD", f"缺少 {field}")
    if isinstance(value, bool):
        raise QuestionBankError(422, "INVALID_COUNT", f"{field} 必须是整数")
    try:
        count = int(value)
    except (TypeError, ValueError):
        raise QuestionBankError(422, "INVALID_COUNT", f"{field} 必须是整数") from None
    if count != float(value) or not 1 <= count <= MAX_QUESTIONS:
        raise QuestionBankError(422, "INVALID_COUNT", f"{field} 必须是 1-{MAX_QUESTIONS} 的整数")
    return count


def _spec_count(spec: Any) -> int | None:
    if isinstance(spec, Mapping):
        value = spec.get("count", spec.get("quantity", spec.get("num")))
        return None if value is None else _parse_count(value, "count")
    if isinstance(spec, (int, float)) and not isinstance(spec, bool):
        return _parse_count(spec, "count")
    return None


def _quota_entries(value: Any, *, kind: str = "type") -> list[Mapping[str, Any]]:
    """Normalize type/difficulty mapping, scalar filter, or list quota forms."""

    if value is None or value == "":
        return []
    if isinstance(value, str):
        return [{kind: value}]
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        raise QuestionBankError(422, "INVALID_QUOTA", f"{kind} 筛选条件格式无效")
    if isinstance(value, Mapping):
        # A single explicit requirement object, e.g. {"type":"single","count":2}.
        if any(key in value for key in ("type", "question_type", "difficulty", "knowledge_point",
                                        "knowledge_id", "count", "quantity")) and not all(
            isinstance(v, (int, float, Mapping)) for v in value.values()
        ):
            return [value]
        entries = []
        for bucket, raw in value.items():
            if isinstance(raw, Mapping):
                entry = dict(raw)
            else:
                entry = {"count": raw}
            if bucket in DIFFICULTY_ALIASES or str(bucket).lower() in DIFFICULTY_ALIASES:
                entry.setdefault("difficulty", bucket)
            else:
                entry.setdefault("type", bucket)
            entries.append(entry)
        return entries
    if isinstance(value, list):
        entries = []
        for entry in value:
            if isinstance(entry, Mapping):
                entries.append(entry)
            elif isinstance(entry, str):
                entries.append({kind: entry})
        return entries
    return []


def _matrix_allocate(row_totals: dict[str, int], col_totals: dict[str, int]) -> list[tuple[str, str, int]]:
    """Allocate type × difficulty quotas deterministically without changing sums."""

    if sum(row_totals.values()) != sum(col_totals.values()):
        raise QuestionBankError(
            422, "QUOTA_TOTAL_MISMATCH", "题型配额与难度配额的总题量不一致",
            {"types": row_totals, "difficulties": col_totals},
        )
    rows = sorted(row_totals, key=lambda key: (row_totals[key], key))
    cols = sorted(col_totals, key=lambda key: (col_totals[key], key))
    remaining_rows = {key: row_totals[key] for key in rows}
    remaining_cols = {key: col_totals[key] for key in cols}
    allocation = []
    for row in rows:
        for col in cols:
            amount = min(remaining_rows[row], remaining_cols[col])
            if amount:
                allocation.append((row, col, amount))
                remaining_rows[row] -= amount
                remaining_cols[col] -= amount
    return allocation


def _normalize_selection(payload: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, Mapping):
        raise QuestionBankError(422, "INVALID_COMPOSE", "组卷条件必须是对象")
    subject_value = payload.get("subject", payload.get("subjects"))
    subjects = set(_string_list(subject_value, "subject"))
    knowledge = _string_list(
        payload.get("knowledge_points", payload.get("knowledge_ids", payload.get("knowledge", []))),
        "knowledge_points",
    )
    raw_types = payload.get("question_types", payload.get("types", payload.get("type")))
    type_entries = _quota_entries(raw_types, kind="type")
    type_counts: dict[str, int] = {}
    allowed_types: set[str] = set()
    for entry in type_entries:
        raw_type = entry.get("type", entry.get("question_type"))
        if raw_type is None and isinstance(raw_types, Mapping):
            # Mapping keys were injected by _quota_entries.
            raw_type = entry.get("type")
        qtype = TYPE_ALIASES.get(str(raw_type or "").strip().lower().replace(" ", "_"))
        if qtype is None:
            qtype = TYPE_ALIASES.get(str(raw_type or "").strip())
        if qtype is None:
            raise QuestionBankError(422, "INVALID_TYPE", f"不支持的题型: {raw_type}")
        allowed_types.add(qtype)
        if entry.get("count") is not None or entry.get("quantity") is not None:
            type_counts[qtype] = type_counts.get(qtype, 0) + _parse_count(
                entry.get("count", entry.get("quantity")), "question_types.count"
            )

    raw_difficulty = payload.get("difficulties", payload.get("difficulty"))
    difficulty_entries = _quota_entries(raw_difficulty, kind="difficulty")
    difficulty_counts: dict[str, int] = {}
    allowed_difficulties: set[str] = set()
    for entry in difficulty_entries:
        raw = entry.get("difficulty")
        difficulty = DIFFICULTY_ALIASES.get(str(raw or "").strip().lower())
        if difficulty is None:
            raise QuestionBankError(422, "INVALID_DIFFICULTY", f"非法难度: {raw}")
        allowed_difficulties.add(difficulty)
        if entry.get("count") is not None or entry.get("quantity") is not None:
            difficulty_counts[difficulty] = difficulty_counts.get(difficulty, 0) + _parse_count(
                entry.get("count", entry.get("quantity")), "difficulty.count"
            )

    global_points = _number(
        payload.get("points", payload.get("points_per_question", payload.get("score_per_question"))),
        "points", default=None, minimum=0,
    )
    total_score = _number(payload.get("total_score", payload.get("totalScore")), "total_score")
    count_value = payload.get("count", payload.get("question_count", payload.get("questionCount")))
    explicit_quotas = payload.get(
        "quotas", payload.get("buckets", payload.get("requirements", payload.get("sections")))
    )
    requirements: list[dict[str, Any]] = []
    raw_requirements = list(explicit_quotas) if isinstance(explicit_quotas, list) else []
    if raw_requirements:
        seen_requirement_keys: set[str] = set()
        for index, raw in enumerate(raw_requirements):
            if not isinstance(raw, Mapping):
                raise QuestionBankError(422, "INVALID_QUOTA", "每个配额必须是对象")
            req_subjects = set(_string_list(raw.get("subject", raw.get("subjects")), "quota.subject")) or subjects
            req_knowledge = _string_list(
                raw.get("knowledge_points", raw.get("knowledge_ids", raw.get("knowledge", []))),
                "quota.knowledge_points",
            ) or knowledge
            req_type_values = _string_list(raw.get("types", raw.get("type", [])), "quota.type")
            req_types: set[str] = set()
            for value in req_type_values:
                normalized = TYPE_ALIASES.get(value.lower().replace(" ", "_")) or TYPE_ALIASES.get(value)
                if normalized is None:
                    raise QuestionBankError(422, "INVALID_TYPE", f"不支持的题型: {value}")
                req_types.add(normalized)
            req_difficulty_values = _string_list(raw.get("difficulties", raw.get("difficulty", [])),
                                                  "quota.difficulty")
            req_difficulties: set[str] = set()
            for value in req_difficulty_values:
                normalized = DIFFICULTY_ALIASES.get(value.lower())
                if normalized is None:
                    raise QuestionBankError(422, "INVALID_DIFFICULTY", f"非法难度: {value}")
                req_difficulties.add(normalized)
            req_points = _number(
                raw.get("points", raw.get("points_per_question", raw.get("score"))),
                "quota.points", default=global_points, minimum=0,
            )
            req_count = _parse_count(raw.get("count", raw.get("quantity")), "quota.count")
            req_key = str(raw.get("key", raw.get("id", f"quota-{index + 1}")))[:100]
            req_label = str(raw.get("label", ""))[:200]
            if not req_label:
                raw_label_type = raw.get("type", raw.get("question_type"))
                normalized_label_type = TYPE_ALIASES.get(str(raw_label_type or "").strip().lower())
                if normalized_label_type:
                    req_label = TYPE_LABELS.get(normalized_label_type, normalized_label_type)
            if req_key in seen_requirement_keys:
                raise QuestionBankError(
                    422, "DUPLICATE_QUOTA_KEY", f"配额 key 重复: {req_key}",
                    {"field": "quotas", "key": req_key},
                )
            seen_requirement_keys.add(req_key)
            requirements.append({
                "key": req_key,
                "label": req_label,
                "count": req_count,
                "subjects": req_subjects,
                "knowledge": req_knowledge,
                "knowledge_mode": str(raw.get("knowledge_mode", "any")),
                "types": req_types or allowed_types,
                "difficulties": req_difficulties or allowed_difficulties,
                "points": req_points,
                "min_points": _number(raw.get("min_points"), "min_points"),
                "max_points": _number(raw.get("max_points"), "max_points"),
                "experiments": set(_string_list(raw.get("experiment_refs", raw.get("experiment_id", [])))),
            })
        total_quota = sum(req["count"] for req in requirements)
        if count_value not in (None, "") and _parse_count(count_value, "count") != total_quota:
            raise QuestionBankError(
                422, "QUOTA_TOTAL_MISMATCH", "count 与配额题量合计不一致",
                {"count": count_value, "quota_total": total_quota},
            )
    elif type_counts and difficulty_counts:
        matrix = _matrix_allocate(type_counts, difficulty_counts)
        for qtype, difficulty, amount in matrix:
            requirements.append({
                "key": f"{qtype}:{difficulty}", "label": "", "count": amount,
                "subjects": subjects, "knowledge": knowledge, "knowledge_mode": "any",
                "types": {qtype}, "difficulties": {difficulty}, "points": global_points,
                "min_points": None, "max_points": None, "experiments": set(),
            })
    elif type_counts:
        for qtype, amount in type_counts.items():
            requirements.append({
                "key": qtype, "label": TYPE_LABELS.get(qtype, qtype), "count": amount,
                "subjects": subjects, "knowledge": knowledge, "knowledge_mode": "any",
                "types": {qtype}, "difficulties": allowed_difficulties, "points": global_points,
                "min_points": None, "max_points": None, "experiments": set(),
            })
    elif difficulty_counts:
        for difficulty, amount in difficulty_counts.items():
            requirements.append({
                "key": difficulty, "label": DIFFICULTY_LABELS.get(difficulty, difficulty),
                "count": amount, "subjects": subjects, "knowledge": knowledge,
                "knowledge_mode": "any", "types": allowed_types,
                "difficulties": {difficulty}, "points": global_points,
                "min_points": None, "max_points": None, "experiments": set(),
            })
    else:
        count = _parse_count(
            count_value if count_value not in (None, "") else payload.get("total_questions"),
            "count",
        )
        requirements.append({
            "key": "all", "label": "", "count": count, "subjects": subjects,
            "knowledge": knowledge, "knowledge_mode": "any", "types": allowed_types,
            "difficulties": allowed_difficulties, "points": global_points,
            "min_points": None, "max_points": None, "experiments": set(),
        })

    total_count = sum(req["count"] for req in requirements)
    if count_value not in (None, "") and not raw_requirements:
        requested_total = _parse_count(count_value, "count")
        if requested_total != total_count:
            raise QuestionBankError(
                422, "QUOTA_TOTAL_MISMATCH", "count 与题型/难度配额合计不一致",
                {"count": requested_total, "quota_total": total_count},
            )
    if total_count > MAX_QUESTIONS:
        raise QuestionBankError(422, "INVALID_COUNT", f"总题量不能超过 {MAX_QUESTIONS}")

    raw_points_by_type = payload.get("points_by_type", payload.get("scores_by_type", {}))
    type_points: dict[str, float] = {}
    if raw_points_by_type not in (None, ""):
        if not isinstance(raw_points_by_type, Mapping):
            raise QuestionBankError(422, "INVALID_SCORE_PLAN", "points_by_type 必须是对象")
        for raw_type, raw_points in raw_points_by_type.items():
            qtype = TYPE_ALIASES.get(str(raw_type).strip().lower()) or TYPE_ALIASES.get(str(raw_type))
            if qtype is None:
                raise QuestionBankError(422, "INVALID_TYPE", f"分值映射含未知题型: {raw_type}")
            points = _number(raw_points, "points_by_type", minimum=0)
            if points is not None:
                type_points[qtype] = points
        for req in requirements:
            req["points_by_type"] = dict(type_points)
            if req["points"] is not None:
                continue
            mapped = [type_points[qtype] for qtype in req["types"] if qtype in type_points]
            if mapped and all(abs(value - mapped[0]) < 1e-9 for value in mapped):
                # A single quota containing several types may still share one
                # score; differing scores are applied per candidate type below.
                req["points"] = mapped[0]
    else:
        for req in requirements:
            req["points_by_type"] = {}
    score_plan = _number_list(payload.get("score_plan", payload.get("points_plan")))
    if score_plan is not None and len(score_plan) != total_count:
        raise QuestionBankError(
            422, "INVALID_SCORE_PLAN", "score_plan 长度必须等于总题量",
            {"expected": total_count, "actual": len(score_plan)},
        )
    if total_score is not None and global_points is None and score_plan is None:
        if total_count > 0 and abs(total_score / total_count - round(total_score / total_count)) < 1e-9:
            global_points = total_score / total_count
            for req in requirements:
                if req["points"] is None:
                    req["points"] = global_points
        elif not type_points:
            raise QuestionBankError(
                422, "SCORE_PLAN_REQUIRED",
                "total_score 无法按题量均分；请提供 points 或长度匹配的 score_plan",
                {"total_score": total_score, "count": total_count},
            )

    relax_raw = payload.get("relax", payload.get("relaxations", payload.get("relax_fields", [])))
    if relax_raw is True:
        relax = {"knowledge", "difficulty", "type", "points", "recent"}
    elif isinstance(relax_raw, str):
        relax = {relax_raw}
    elif isinstance(relax_raw, (list, tuple, set)):
        relax = set(str(item) for item in relax_raw)
    else:
        relax = set()
    aliases = {
        "knowledge_points": "knowledge", "knowledge_ids": "knowledge", "知识点": "knowledge",
        "question_type": "type", "types": "type", "题型": "type",
        "difficulties": "difficulty", "难度": "difficulty",
        "scores": "points", "score": "points", "分值": "points",
        "avoid_recent": "recent", "近期重复": "recent",
    }
    relax = {aliases.get(item, item) for item in relax}
    unknown_relax = relax - {"knowledge", "difficulty", "type", "points", "recent", "experiment"}
    if unknown_relax:
        raise QuestionBankError(422, "INVALID_RELAX_FIELD", "不支持的放宽字段", {"fields": sorted(unknown_relax)})

    recent_days = payload.get("recent_days", payload.get("avoid_recent_days"))
    if recent_days is None and payload.get("avoid_recent") not in (None, False, 0, "0", "", []):
        avoid = payload.get("avoid_recent")
        recent_days = 30 if avoid is True else avoid
    recent_days = _number(recent_days, "recent_days", default=None, minimum=0, maximum=3650)
    recent_paper_count = payload.get("recent_papers", payload.get("avoid_recent_papers"))
    if recent_paper_count is not None:
        recent_paper_count = _parse_count(recent_paper_count, "recent_papers")
    explicit_excluded = set(_string_list(
        payload.get("exclude_question_ids", payload.get("excluded_question_ids", [])),
        "exclude_question_ids",
    ))
    seed = str(payload.get("seed", payload.get("random_seed", "vep-deterministic")))[:200]
    title = _as_text(payload.get("title", "题库组卷"), "title", required=True, maximum=200)
    conversation_id = payload.get("conversation_id", payload.get("conversationId"))
    if conversation_id in (None, ""):
        conversation_id = None
    else:
        try:
            conversation_id = int(conversation_id)
        except (TypeError, ValueError):
            raise QuestionBankError(422, "INVALID_CONVERSATION", "conversation_id 无效") from None
        if conversation_id <= 0:
            conversation_id = None
    request_key = payload.get(
        "client_request_id", payload.get("request_id", payload.get("idempotency_key"))
    )
    if request_key in (None, ""):
        request_key = None
    else:
        request_key = _as_text(request_key, "client_request_id", required=True, maximum=160)
        if not re.fullmatch(r"[A-Za-z0-9_.:-]{1,160}", request_key):
            raise QuestionBankError(422, "INVALID_REQUEST_ID", "幂等键仅允许安全字符")

    normalized = {
        "title": title,
        "subjects": sorted(subjects),
        "knowledge": knowledge,
        "requirements": requirements,
        "total_count": total_count,
        "total_score": total_score,
        "score_plan": score_plan,
        "seed": seed,
        "recent_days": recent_days,
        "recent_paper_count": recent_paper_count,
        "exclude_question_ids": sorted(explicit_excluded),
        "relax": sorted(relax),
        "conversation_id": conversation_id,
        "request_key": request_key,
        "include_source": bool(payload.get("include_source", False)),
        "raw": {
            # Keep the confirmed criteria for audit/replay, but normalize the
            # common camelCase aliases into this canonical structure.
            "subject": sorted(subjects), "knowledge_points": knowledge,
            "count": total_count, "seed": seed, "quotas": [
                {
                    "key": req["key"], "count": req["count"],
                    "subject": sorted(req["subjects"]), "knowledge_points": req["knowledge"],
                    "type": sorted(req["types"]), "difficulty": sorted(req["difficulties"]),
                    "points": _score(req["points"]),
                    "points_by_type": {key: _score(value) for key, value in req["points_by_type"].items()},
                } for req in requirements
            ],
            "recent_days": recent_days, "recent_papers": recent_paper_count,
            "exclude_question_ids": sorted(explicit_excluded),
            "total_score": total_score, "score_plan": score_plan,
            "conversation_id": conversation_id, "title": title,
            "relax": sorted(relax),
        },
    }
    normalized["fingerprint"] = fingerprint({
        "title": title,
        "subjects": sorted(subjects),
        "knowledge": knowledge,
        "requirements": [
            {
                **{key: sorted(value) if isinstance(value, set) else value
                   for key, value in req.items()},
                "points": _score(req["points"]),
            } for req in requirements
        ],
        "total_count": total_count,
        "total_score": total_score,
        "score_plan": score_plan,
        "conversation_id": conversation_id,
        "seed": seed,
        "recent_days": recent_days,
        "recent_paper_count": recent_paper_count,
        "exclude_question_ids": sorted(explicit_excluded),
        "relax": sorted(relax),
    })
    return normalized


def _row_to_candidate(row: sqlite3.Row) -> dict[str, Any]:
    try:
        payload = json.loads(row["payload_json"])
    except (TypeError, json.JSONDecodeError):
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    candidate = dict(payload)
    candidate.update({
        "question_id": row["question_id"],
        "question_version": row["version"],
        "subject": row["subject"],
        "knowledge_ids": json.loads(row["knowledge_ids"] or "[]"),
        "experiment_refs": json.loads(row["experiment_refs"] or "[]"),
        "type": row["type"],
        "difficulty": row["difficulty"],
        "stem": row["stem"],
        "options": json.loads(row["options"] or "[]"),
        "answer": payload.get("answer", row["answer"]),
        "explanation": row["explanation"],
        "score": row["score"],
        "points": row["score"],
        "assets": json.loads(row["assets"] or "[]"),
        "source": json.loads(row["source"] or "{}"),
        "review_status": row["review_status"],
        "license_status": row["license_status"],
        "duplicate_group": row["duplicate_group"],
    })
    return candidate


def _load_candidates(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = connection.execute(
        """SELECT q.question_id,q.duplicate_group AS q_duplicate_group,
                  qv.*
           FROM questions q
           JOIN question_versions qv ON qv.question_id=q.question_id
           WHERE qv.version=(
                     SELECT MAX(published.version) FROM question_versions published
                     WHERE published.question_id=q.question_id
                       AND published.published_at IS NOT NULL
                       AND published.version_status='published'
                 )
             AND qv.published_at IS NOT NULL
             AND qv.version_status='published'
             AND qv.review_status='approved'
             AND qv.license_status IN ('licensed','original_synthetic','synthetic')
           ORDER BY q.question_id"""
    ).fetchall()
    return [_row_to_candidate(row) for row in rows]


def _recent_exclusions(connection: sqlite3.Connection, user_id: int,
                       selection: Mapping[str, Any]) -> tuple[set[str], set[str]]:
    question_ids = set(selection["exclude_question_ids"])
    groups: set[str] = set()
    days = selection["recent_days"]
    paper_count = selection["recent_paper_count"]
    if days is None and paper_count is None:
        return question_ids, groups
    where = "p.user_id=?"
    values: list[Any] = [user_id]
    if days is not None:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=float(days))).isoformat(timespec="seconds")
        where += " AND p.created_at>=?"
        values.append(cutoff)
    if paper_count is not None:
        paper_ids = [row[0] for row in connection.execute(
            f"SELECT id FROM papers p WHERE {where} ORDER BY p.created_at DESC,p.id DESC LIMIT ?",
            (*values, int(paper_count)),
        ).fetchall()]
        if not paper_ids:
            return question_ids, groups
        placeholders = ",".join("?" for _ in paper_ids)
        rows = connection.execute(
            f"""SELECT pi.question_id,pi.duplicate_group FROM paper_items pi
                WHERE pi.paper_id IN ({placeholders})""",
            paper_ids,
        ).fetchall()
    else:
        rows = connection.execute(
            f"""SELECT pi.question_id,pi.duplicate_group
                FROM paper_items pi JOIN papers p ON p.id=pi.paper_id
                WHERE {where}""",
            values,
        ).fetchall()
    for row in rows:
        question_ids.add(row["question_id"])
        if row["duplicate_group"]:
            groups.add(row["duplicate_group"])
    return question_ids, groups


def _matches(candidate: Mapping[str, Any], req: Mapping[str, Any], *,
             excluded_ids: set[str], excluded_groups: set[str], relax: set[str]) -> bool:
    qid = candidate["question_id"]
    group = candidate.get("duplicate_group", "")
    if qid in excluded_ids:
        return False
    if group and group in excluded_groups:
        return False
    if req["subjects"] and "subject" not in relax and candidate["subject"] not in req["subjects"]:
        return False
    if req["knowledge"] and "knowledge" not in relax:
        values = set(candidate.get("knowledge_ids", []))
        if req.get("knowledge_mode") == "all":
            if not set(req["knowledge"]).issubset(values):
                return False
        elif not values.intersection(req["knowledge"]):
            return False
    if req["types"] and "type" not in relax and candidate["type"] not in req["types"]:
        return False
    if req["difficulties"] and "difficulty" not in relax and candidate["difficulty"] not in req["difficulties"]:
        return False
    if req["experiments"] and "experiment" not in relax:
        if not set(candidate.get("experiment_refs", [])).intersection(req["experiments"]):
            return False
    points = candidate.get("score")
    if "points" not in relax:
        required_type_points = req.get("points_by_type", {}).get(candidate["type"])
        if required_type_points is not None:
            if points is None or abs(float(points) - float(required_type_points)) > 1e-6:
                return False
        elif req["points"] is not None and (
            points is None or abs(float(points) - float(req["points"])) > 1e-6
        ):
            return False
        if req["min_points"] is not None and (points is None or points < req["min_points"]):
            return False
        if req["max_points"] is not None and (points is None or points > req["max_points"]):
            return False
    return True


def _seed_rank(seed: str, req_key: str, question_id: str) -> str:
    return hashlib.sha256(f"{seed}\0{req_key}\0{question_id}".encode("utf-8")).hexdigest()


def _available(candidates: Sequence[Mapping[str, Any]], req: Mapping[str, Any], *,
               excluded_ids: set[str], excluded_groups: set[str], used_ids: set[str],
               used_groups: set[str], relax: set[str], seed: str) -> list[Mapping[str, Any]]:
    ids = excluded_ids | used_ids
    groups = excluded_groups | used_groups
    matched = [
        candidate for candidate in candidates
        if _matches(candidate, req, excluded_ids=ids, excluded_groups=groups,
                    relax=relax)
    ]
    return sorted(matched, key=lambda q: (
        _seed_rank(seed, req["key"], q["question_id"]), q["question_id"]
    ))


def _gap(req: Mapping[str, Any], requested: int, available: int, *,
         initial_available: int | None = None, reason: str = "NOT_ENOUGH_MATCHING_QUESTIONS") -> dict[str, Any]:
    missing = max(1, requested - available) if available < requested else requested
    return {
        "bucket": req["key"],
        "label": req.get("label") or req["key"],
        "count": requested,
        "requested": requested,
        "available": max(0, available),
        "remaining": max(0, available),
        "initial_available": initial_available if initial_available is not None else max(0, available),
        "missing": missing,
        "type": sorted(req["types"]),
        "difficulty": sorted(req["difficulties"]),
        "knowledge_points": req["knowledge"],
        "subject": sorted(req["subjects"]),
        "points": _score(req["points"]),
        "reason": reason,
    }


def _relaxation_suggestions(candidates: Sequence[Mapping[str, Any]], req: Mapping[str, Any], *,
                            excluded_ids: set[str], excluded_groups: set[str],
                            used_ids: set[str], used_groups: set[str], seed: str) -> list[dict[str, Any]]:
    suggestions = []
    for field in ("knowledge", "difficulty", "type", "points", "recent"):
        relax = {field}
        if field == "recent":
            ids, groups = set(used_ids), set(used_groups)
        else:
            ids = excluded_ids | used_ids
            groups = excluded_groups | used_groups
        available = len(_available(
            candidates, req, excluded_ids=ids, excluded_groups=groups,
            used_ids=set(), used_groups=set(), relax=relax, seed=seed,
        ))
        suggestions.append({"relax": field, "available": available, "enough": available >= req["count"]})
    return suggestions


def select_questions(connection: sqlite3.Connection, user_id: int | Mapping[str, Any] = 0,
                     payload: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Select immutable question dictionaries according to hard quotas.

    The caller owns the transaction/database connection.  Raises
    ``INSUFFICIENT_QUESTIONS`` with per-bucket gaps and never returns a partial
    paper when the complete plan cannot be satisfied.
    """

    if payload is None and isinstance(user_id, Mapping):
        payload = user_id
        user_id = 0
    if payload is None:
        raise QuestionBankError(422, "INVALID_COMPOSE", "缺少组卷条件")
    selection = _normalize_selection(payload)
    if connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='questions'"
    ).fetchone() is None:
        ensure_schema(connection)
    return _select_normalized(connection, user_id, selection)


def _select_normalized(connection: sqlite3.Connection, user_id: int,
                       selection: dict[str, Any]) -> dict[str, Any]:
    candidates = _load_candidates(connection)
    if "recent" in set(selection["relax"]):
        excluded_ids, excluded_groups = set(selection["exclude_question_ids"]), set()
    else:
        excluded_ids, excluded_groups = _recent_exclusions(connection, user_id, selection)
    relax = set(selection["relax"])
    requirements = selection["requirements"]
    initial_counts = {
        req["key"]: len(_available(
            candidates, req, excluded_ids=excluded_ids, excluded_groups=excluded_groups,
            used_ids=set(), used_groups=set(), relax=relax, seed=selection["seed"],
        )) for req in requirements
    }
    # Rare/constrained buckets are allocated first.  Original order is restored
    # for section output after a complete assignment has been found.
    ordered = sorted(
        enumerate(requirements),
        key=lambda pair: (initial_counts[pair[1]["key"]], pair[0]),
    )
    assignments: dict[str, list[dict[str, Any]]] = {}
    search_nodes = 0
    best_failure: dict[str, Any] | None = None
    best_progress = -1

    def forward_check(next_index: int, used_ids: set[str], used_groups: set[str]) -> tuple[bool, Any]:
        nonlocal best_failure, best_progress
        for future_index, req in ordered[next_index:]:
            available = _available(
                candidates, req, excluded_ids=excluded_ids, excluded_groups=excluded_groups,
                used_ids=used_ids, used_groups=used_groups, relax=relax, seed=selection["seed"],
            )
            if len(available) < req["count"]:
                if future_index > best_progress:
                    best_progress = future_index
                    best_failure = _gap(
                        req, req["count"], len(available),
                        initial_available=initial_counts[req["key"]],
                        reason="QUOTAS_OVERLAP" if initial_counts[req["key"]] >= req["count"]
                        else "NOT_ENOUGH_MATCHING_QUESTIONS",
                    )
                return False, req
        return True, None

    def search(index: int, used_ids: set[str], used_groups: set[str]) -> bool:
        nonlocal search_nodes, best_failure, best_progress
        if index == len(ordered):
            return True
        original_index, req = ordered[index]
        available = _available(
            candidates, req, excluded_ids=excluded_ids, excluded_groups=excluded_groups,
            used_ids=used_ids, used_groups=used_groups, relax=relax, seed=selection["seed"],
        )
        if len(available) < req["count"]:
            if original_index > best_progress:
                best_progress = original_index
                best_failure = _gap(
                    req, req["count"], len(available),
                    initial_available=initial_counts[req["key"]],
                    reason="QUOTAS_OVERLAP" if initial_counts[req["key"]] >= req["count"]
                    else "NOT_ENOUGH_MATCHING_QUESTIONS",
                )
            return False
        for combo in itertools.combinations(available, req["count"]):
            search_nodes += 1
            if search_nodes > 50_000:
                break
            combo_groups = [q["duplicate_group"] for q in combo if q.get("duplicate_group")]
            if len(combo_groups) != len(set(combo_groups)):
                # Near-duplicate IDs are mutually exclusive inside one quota
                # as well as across quotas.
                continue
            next_ids = used_ids | {q["question_id"] for q in combo}
            next_groups = used_groups | set(combo_groups)
            ok, _failed_req = forward_check(index + 1, next_ids, next_groups)
            if not ok:
                continue
            if search(index + 1, next_ids, next_groups):
                assignments[req["key"]] = list(combo)
                return True
        return False

    ok = search(0, set(), set())
    if not ok:
        gaps: list[dict[str, Any]] = []
        reported: set[str] = set()

        def add_gap(gap: dict[str, Any], req: Mapping[str, Any]) -> None:
            if gap["bucket"] in reported:
                return
            gap["suggestions"] = _relaxation_suggestions(
                candidates, req, excluded_ids=excluded_ids, excluded_groups=excluded_groups,
                used_ids=set(), used_groups=set(), seed=selection["seed"],
            )
            gaps.append(gap)
            reported.add(gap["bucket"])

        # Report every independently impossible bucket, not just the last one
        # visited by the backtracking search.
        for req in requirements:
            available = initial_counts[req["key"]]
            if available < req["count"]:
                add_gap(_gap(req, req["count"], available), req)
        if best_failure is not None:
            failed_req = next(req for req in requirements if req["key"] == best_failure["bucket"])
            add_gap(best_failure, failed_req)
        if not gaps:
            req = requirements[0]
            add_gap(
                _gap(req, req["count"], 0, reason="NO_COMPLETE_ASSIGNMENT"), req
            )
        message_parts = []
        for gap in gaps:
            message_parts.append(
                f"{gap['label'] or gap['bucket']} 需要 {gap['requested']} 题，"
                f"当前可用 {gap['available']} 题，缺 {gap['missing']} 题"
            )
        raise QuestionBankError(
            422, "INSUFFICIENT_QUESTIONS", "；".join(message_parts),
            {
                "gaps": gaps,
                "missing": sum(gap["missing"] for gap in gaps),
                "requested": selection["total_count"],
                "bank_version": bank_generation(connection),
                "seed": selection["seed"],
                "search_nodes": search_nodes,
            },
        )

    output: list[dict[str, Any]] = []
    score_plan = selection["score_plan"]
    for req in requirements:
        chosen = assignments[req["key"]]
        for candidate in chosen:
            item = dict(candidate)
            type_points = req.get("points_by_type", {}).get(candidate["type"])
            if "points" in relax:
                # Explicit relaxation means accept other source scores and
                # preserve them; do not silently rewrite them to the old plan.
                item["points"] = _score(candidate.get("score"))
                item["score"] = _score(candidate.get("score"))
            elif type_points is not None:
                item["points"] = _score(type_points)
                item["score"] = _score(type_points)
            elif req["points"] is not None:
                item["points"] = _score(req["points"])
                item["score"] = _score(req["points"])
            else:
                item["points"] = _score(candidate.get("score"))
                item["score"] = _score(candidate.get("score"))
            item["section_key"] = req["key"]
            item["section_label"] = req["label"] or TYPE_LABELS.get(candidate["type"], candidate["type"])
            output.append(item)

    for position, item in enumerate(output):
        if score_plan is not None:
            item["points"] = _score(score_plan[position])
            item["score"] = _score(score_plan[position])
        item["position"] = position + 1
        item["number"] = position + 1

    total_score = sum(float(item.get("points") or 0) for item in output)
    expected_total = selection["total_score"]
    if expected_total is not None and abs(total_score - expected_total) > 1e-6 and "points" not in relax:
        raise QuestionBankError(
            422, "INSUFFICIENT_QUESTIONS", "题目分值合计不满足 total_score",
            {
                "gaps": [{
                    "bucket": "total_score", "requested": expected_total,
                    "available": _score(total_score), "missing": _score(expected_total - total_score),
                    "reason": "SCORE_TOTAL_MISMATCH",
                }],
                "total_score": _score(total_score),
                "expected_total_score": expected_total,
            },
        )
    selection["selected"] = output
    selection["actual_total_score"] = _score(total_score)
    selection["applied_relaxations"] = sorted(relax)
    return selection


def _snapshot(item: Mapping[str, Any], bank_version: int) -> dict[str, Any]:
    keys = (
        "question_id", "question_version", "subject", "knowledge_ids", "experiment_refs",
        "type", "difficulty", "stem", "options", "answer", "explanation", "points", "score",
        "assets", "source", "review_status", "license_status", "duplicate_group",
        "section_key", "section_label", "position",
    )
    snapshot = {key: item.get(key) for key in keys if key in item}
    snapshot["id"] = item["question_id"]
    snapshot["questionBankVersion"] = bank_version
    snapshot["frozen_at"] = now()
    return snapshot


def _validate_conversation(connection: sqlite3.Connection, user_id: int,
                           conversation_id: int | None) -> None:
    if conversation_id is None:
        return
    row = connection.execute(
        "SELECT id FROM conversations WHERE id=? AND user_id=?", (conversation_id, user_id)
    ).fetchone()
    if row is None:
        raise QuestionBankError(404, "CONVERSATION_NOT_FOUND", "对话不存在")


def _paper_payload(record_title: str, selection: Mapping[str, Any], snapshots: list[dict[str, Any]],
                   bank_version: int, request_fingerprint: str) -> dict[str, Any]:
    total_score = _score(sum(float(item.get("points") or 0) for item in snapshots))
    sections = []
    for req in selection["requirements"]:
        items = [item for item in snapshots if item.get("section_key") == req["key"]]
        if not items:
            continue
        first_type = items[0]["type"]
        sections.append({
            "key": req["key"],
            "title": req.get("label") or TYPE_LABELS.get(first_type, first_type),
            "type": first_type,
            "positions": [item["position"] for item in items],
            "question_count": len(items),
            "points_per_question": _score(items[0].get("points")),
            "total_score": _score(sum(float(item.get("points") or 0) for item in items)),
        })
    return {
        "title": record_title,
        "mode": "question_bank",
        "paper_mode": "question_bank",
        "source": "question_bank",
        "status": "ready",
        "questionBankVersion": bank_version,
        "question_bank_version": bank_version,
        "totalScore": total_score,
        "total_score": total_score,
        "requestFingerprint": request_fingerprint,
        "request_fingerprint": request_fingerprint,
        "conversation_id": selection["conversation_id"],
        "conversationId": selection["conversation_id"],
        "seed": selection["seed"],
        "criteria": selection["raw"],
        "relaxations": selection["applied_relaxations"],
        "sections": sections,
        "questions": snapshots,
        "question_count": len(snapshots),
        "template_version": 1,
    }


def _row_payload(row: sqlite3.Row) -> dict[str, Any]:
    try:
        payload = json.loads(row["payload_json"])
    except (TypeError, json.JSONDecodeError):
        payload = {}
    return payload if isinstance(payload, dict) else {}


def _legacy_items(payload: Mapping[str, Any], paper_id: int) -> list[dict[str, Any]]:
    raw_questions = payload.get("questions", [])
    if not isinstance(raw_questions, list):
        return []
    items = []
    for position, raw in enumerate(raw_questions, 1):
        if not isinstance(raw, Mapping):
            continue
        item = dict(raw)
        item.update({
            "position": position,
            "number": position,
            "question_id": str(raw.get("question_id") or raw.get("id") or f"legacy-{paper_id}-{position}"),
            "question_version": int(raw.get("question_version") or 0),
            "points": raw.get("points", raw.get("score")),
            "snapshot": dict(raw),
            "legacy": True,
        })
        items.append(item)
    return items


def _load_paper(connection: sqlite3.Connection, user_id: int, paper_id: int) -> dict[str, Any]:
    row = connection.execute(
        "SELECT * FROM papers WHERE id=? AND user_id=?", (paper_id, user_id)
    ).fetchone()
    if row is None:
        raise QuestionBankError(404, "PAPER_NOT_FOUND", "试卷不存在")
    payload = _row_payload(row)
    item_rows = connection.execute(
        "SELECT * FROM paper_items WHERE paper_id=? ORDER BY position,id", (paper_id,)
    ).fetchall()
    items = []
    for item_row in item_rows:
        try:
            snapshot = json.loads(item_row["snapshot_json"])
        except (TypeError, json.JSONDecodeError):
            snapshot = {}
        if not isinstance(snapshot, dict):
            snapshot = {}
        item = dict(snapshot)
        item.update({
            "position": item_row["position"],
            "number": item_row["position"],
            "question_id": item_row["question_id"],
            "question_version": item_row["question_version"],
            "points": _score(item_row["points"]),
            "score": _score(item_row["points"]),
            "section_key": item_row["section_key"],
            "duplicate_group": item_row["duplicate_group"],
            "paper_item_id": item_row["id"],
            "snapshot": snapshot,
        })
        items.append(item)
    if not items:
        items = _legacy_items(payload, paper_id)
    mode = payload.get("mode") or payload.get("paper_mode") or "legacy"
    total_score = payload.get("totalScore", payload.get("total_score"))
    if total_score is None and any(item.get("points") is not None for item in items):
        total_score = _score(sum(float(item.get("points") or 0) for item in items))
    record = {
        "id": row["id"],
        "paper_id": row["id"],
        "user_id": row["user_id"],
        "title": row["title"],
        "created_at": row["created_at"],
        "payload": payload,
        "mode": mode,
        "questionBankVersion": payload.get("questionBankVersion", payload.get("question_bank_version")),
        "totalScore": total_score,
        "total_score": total_score,
        "requestFingerprint": payload.get("requestFingerprint", payload.get("request_fingerprint")),
        "conversation_id": payload.get("conversation_id", payload.get("conversationId")),
        "question_count": len(items),
        "items": items,
        "paper_items": items,
        "questions": payload.get("questions") if isinstance(payload.get("questions"), list) else items,
        "sections": payload.get("sections", []),
        "legacy": not bool(item_rows),
    }
    return record


def get_owned_paper(database: Any, user_id: int, paper_id: int) -> dict[str, Any]:
    """Get a paper only when owned by user; missing and foreign IDs are 404."""

    if hasattr(database, "connect"):
        with database.connect() as connection:
            if connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='questions'"
            ).fetchone() is None:
                ensure_schema(connection)
            return _load_paper(connection, user_id, paper_id)
    if database.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='questions'"
    ).fetchone() is None:
        ensure_schema(database)
    return _load_paper(database, user_id, paper_id)


def get_paper(database: Any, user_id: int, paper_id: int) -> dict[str, Any]:
    return get_owned_paper(database, user_id, paper_id)


def list_papers(database: Any, user_id: int, *, limit: int = 100,
                before_id: int | None = None) -> list[dict[str, Any]]:
    """List compact owned-paper summaries (no answers or full item snapshots)."""

    limit = max(1, min(100, int(limit)))
    if hasattr(database, "connect"):
        with database.connect() as connection:
            if connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='questions'"
            ).fetchone() is None:
                ensure_schema(connection)
            return _list_papers_connection(connection, user_id, limit, before_id)
    if database.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='questions'"
    ).fetchone() is None:
        ensure_schema(database)
    return _list_papers_connection(database, user_id, limit, before_id)


def _list_papers_connection(connection: sqlite3.Connection, user_id: int,
                            limit: int, before_id: int | None) -> list[dict[str, Any]]:
    where = "user_id=?"
    values: list[Any] = [user_id]
    if before_id is not None:
        where += " AND id<?"
        values.append(before_id)
    values.append(limit)
    rows = connection.execute(
        f"SELECT * FROM papers WHERE {where} ORDER BY created_at DESC,id DESC LIMIT ?", values
    ).fetchall()
    result = []
    for row in rows:
        payload = _row_payload(row)
        count = payload.get("question_count")
        if not isinstance(count, int):
            questions = payload.get("questions", [])
            count = len(questions) if isinstance(questions, list) else 0
        result.append({
            "id": row["id"], "paper_id": row["id"], "title": row["title"],
            "created_at": row["created_at"],
            "mode": payload.get("mode", payload.get("paper_mode", "legacy")),
            "question_count": count,
            "totalScore": payload.get("totalScore", payload.get("total_score")),
            "questionBankVersion": payload.get("questionBankVersion", payload.get("question_bank_version")),
            "conversation_id": payload.get("conversation_id", payload.get("conversationId")),
        })
    return result


def _compose_lock(key: int) -> threading.RLock:
    with _COMPOSE_LOCK_GUARD:
        return _COMPOSE_LOCKS.setdefault(key, threading.RLock())


def compose_paper(database: Any, user_id: int, payload: Mapping[str, Any], *,
                  return_replayed: bool = False):
    """Compose and persist one paper atomically with request idempotency.

    Returns the serialized paper by default.  With ``return_replayed=True`` it
    returns ``(paper, replayed)`` for handlers that need 201 vs 200.
    """

    selection = _normalize_selection(payload)
    request_fingerprint = selection["fingerprint"]
    request_key = selection["request_key"] or f"fp:{request_fingerprint}"
    lock_key = id(database)
    with _compose_lock(lock_key):
        managed = hasattr(database, "connect")
        if managed:
            with database.connect() as connection:
                paper, replayed = _compose_connection(
                    connection, user_id, selection, request_key, request_fingerprint
                )
        else:
            connection = database
            started_transaction = not connection.in_transaction
            if started_transaction:
                connection.execute("BEGIN IMMEDIATE")
            try:
                paper, replayed = _compose_connection(
                    connection, user_id, selection, request_key, request_fingerprint
                )
                if started_transaction:
                    connection.commit()
            except Exception:
                if started_transaction:
                    connection.rollback()
                raise
    paper["replayed"] = replayed
    if return_replayed:
        return paper, replayed
    return paper


def _compose_connection(connection: sqlite3.Connection, user_id: int,
                        selection: Mapping[str, Any], request_key: str,
                        request_fingerprint: str) -> tuple[dict[str, Any], bool]:
    if connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='questions'"
    ).fetchone() is None:
        ensure_schema(connection)
    if not connection.in_transaction:
        connection.execute("BEGIN IMMEDIATE")
    _validate_conversation(connection, user_id, selection["conversation_id"])

    existing = connection.execute(
        """SELECT * FROM paper_compose_requests
           WHERE user_id=? AND request_key=?""",
        (user_id, request_key),
    ).fetchone()
    if existing is not None:
        if existing["request_fingerprint"] != request_fingerprint:
            raise QuestionBankError(
                409, "REQUEST_ID_CONFLICT", "同一幂等键对应不同组卷条件",
                {"request_key": request_key},
            )
        return _load_paper(connection, user_id, existing["paper_id"]), True

    # The canonical fingerprint excludes the idempotency key.  Replaying the
    # same confirmed body under another client key returns the same paper.
    same_body = connection.execute(
        """SELECT paper_id FROM paper_compose_requests
           WHERE user_id=? AND request_fingerprint=?
           ORDER BY id LIMIT 1""",
        (user_id, request_fingerprint),
    ).fetchone()
    if same_body is not None:
        connection.execute(
            """INSERT INTO paper_compose_requests(
                   user_id,request_key,request_fingerprint,paper_id,request_json,created_at)
               VALUES(?,?,?,?,?,?)""",
            (user_id, request_key, request_fingerprint, same_body["paper_id"],
             canonical_json(selection["raw"]), now()),
        )
        return _load_paper(connection, user_id, same_body["paper_id"]), True

    # Throws before any paper row is inserted when the complete plan fails.
    # Reuse the already normalized plan so request fingerprints and score
    # plans retain their exact confirmed meaning.
    selected = _select_normalized(connection, user_id, dict(selection))
    bank_version = bank_generation(connection)
    timestamp = now()
    snapshots = [_snapshot(item, bank_version) for item in selected["selected"]]
    payload = _paper_payload(
        selection["title"], selected, snapshots, bank_version, request_fingerprint
    )
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    cursor = connection.execute(
        "INSERT INTO papers(user_id,title,payload_json,created_at) VALUES(?,?,?,?)",
        (user_id, selection["title"], encoded, timestamp),
    )
    paper_id = int(cursor.lastrowid)
    for snapshot in snapshots:
        connection.execute(
            """INSERT INTO paper_items(
                   paper_id,position,section_key,question_id,question_version,
                   duplicate_group,points,snapshot_json,created_at)
               VALUES(?,?,?,?,?,?,?,?,?)""",
            (
                paper_id, snapshot["position"], snapshot.get("section_key", ""),
                snapshot["question_id"], snapshot["question_version"],
                snapshot.get("duplicate_group", ""), snapshot.get("points"),
                canonical_json(snapshot), timestamp,
            ),
        )
    connection.execute(
        """INSERT INTO paper_compose_requests(
               user_id,request_key,request_fingerprint,paper_id,request_json,created_at)
           VALUES(?,?,?,?,?,?)""",
        (user_id, request_key, request_fingerprint, paper_id,
         canonical_json(selection["raw"]), timestamp),
    )
    return _load_paper(connection, user_id, paper_id), False


def _cli(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="VEP 私有题库导入与 facets 工具")
    parser.add_argument("--db", required=True, help="临时/备份 SQLite 路径；不要直接对生产库试导入")
    sub = parser.add_subparsers(dest="command", required=True)
    import_parser = sub.add_parser("import-jsonl", help="逐行校验并导入 JSONL")
    import_parser.add_argument("path")
    import_parser.add_argument("--allow-unauthorized", action="store_true")
    facets_parser = sub.add_parser("facets", help="查看已授权题目的筛选计数")
    facets_parser.add_argument("--subject", default=None)
    sub.add_parser("init-schema", help="只执行可重复的新增建表")
    args = parser.parse_args(argv)

    database = Database(args.db)
    if args.command == "import-jsonl":
        result = import_jsonl(database, args.path, allow_unauthorized=args.allow_unauthorized)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 1 if result["failed"] else 0
    if args.command == "facets":
        print(json.dumps(get_facets(database, subject=args.subject), ensure_ascii=False, indent=2))
        return 0
    with database.connect() as connection:
        ensure_schema(connection)
    print(json.dumps({"ok": True, "schema_version": SCHEMA_VERSION}, ensure_ascii=False))
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI
    raise SystemExit(_cli())
