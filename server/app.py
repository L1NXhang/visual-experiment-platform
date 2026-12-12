#!/usr/bin/env python3
"""VEP same-origin JSON API (Python standard library + SQLite).

Run directly: python3 server/app.py
Environment: see vep-agent.env.example.  Only loopback is exposed by default;
nginx should terminate TLS and proxy /api/ to this process.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.parse
from collections import defaultdict, deque
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional

try:  # Direct execution: python3 server/app.py
    import agent
    import lab_agent
    import lab_agent_tools
    import lab_runs
    import learning_progress
    import paper_export
    import question_bank
    import turns
    from db import Database
    from knowledge import KnowledgeBase
except ImportError:  # Package execution: python3 -m server.app
    from . import agent, lab_agent, lab_agent_tools, lab_runs, learning_progress, paper_export, question_bank, turns
    from .db import Database
    from .knowledge import KnowledgeBase

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB = Path(__file__).resolve().parent / "data" / "vep.db"
MAX_BODY = 1024 * 1024
PBKDF2_ITERATIONS = 210_000
SESSION_SECONDS = 7 * 24 * 3600
USERNAME_RE = re.compile(r"^[A-Za-z0-9_\u4e00-\u9fff]{3,32}$")
STATUSES = {"not_started", "in_progress", "completed", "visited"}
STATUS_ALIASES = {
    "not-started": "not_started", "unstarted": "not_started", "new": "not_started",
    "in-progress": "in_progress", "studying": "in_progress", "started": "in_progress",
    "done": "completed", "complete": "completed", "finished": "completed",
    "viewed": "visited",
}
COOKIE_NAME = "vep_session"


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _question_bank_allowed(user: Optional[sqlite3.Row]) -> bool:
    if user is None:
        return False
    if _env_flag("VEP_QUESTION_BANK_ENABLED"):
        return True
    allowed = {
        item.strip() for item in os.environ.get("VEP_QUESTION_BANK_USERS", "").split(",")
        if item.strip()
    }
    return user["username"] in allowed


def _public_features(user: Optional[sqlite3.Row] = None) -> dict[str, bool]:
    return {
        "questionBank": _question_bank_allowed(user),
        "labControl": _env_flag("VEP_LAB_CONTROL_ENABLED", True),
    }


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def hash_password(password: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), PBKDF2_ITERATIONS
    ).hex()


def public_user(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    return {"id": row["id"], "username": row["username"]}


class APIError(Exception):
    def __init__(self, status: int, code: str, message: str, headers: Optional[dict[str, str]] = None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers or {}


class RateLimiter:
    """Process-local sliding window, keyed by peer IP and route template."""

    def __init__(self, enabled: bool = True):
        self.enabled = enabled
        self._events: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._last_cleanup = time.monotonic()

    def check(self, ip: str, route: str, limit: int, window: int = 60) -> None:
        if not self.enabled:
            return
        now = time.monotonic()
        key = (ip, route)
        with self._lock:
            if now - self._last_cleanup > 300:
                cutoff = now - 3600
                for old_key in list(self._events):
                    queue = self._events[old_key]
                    while queue and queue[0] < cutoff:
                        queue.popleft()
                    if not queue:
                        del self._events[old_key]
                self._last_cleanup = now
            queue = self._events[key]
            cutoff = now - window
            while queue and queue[0] <= cutoff:
                queue.popleft()
            if len(queue) >= limit:
                retry_after = max(1, int(window - (now - queue[0])) + 1)
                raise APIError(
                    429, "RATE_LIMITED", "请求过于频繁，请稍后再试",
                    {"Retry-After": str(retry_after)},
                )
            queue.append(now)


class VEPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        address: tuple[str, int],
        database: Database,
        knowledge: KnowledgeBase,
        *,
        public_origins: Optional[set[str]] = None,
        rate_limit: bool = True,
        trust_proxy: bool = False,
        quiet: bool = False,
    ):
        self.database = database
        self.knowledge = knowledge
        self.public_origins = public_origins or set()
        self.limiter = RateLimiter(rate_limit)
        self.trust_proxy = trust_proxy
        self.quiet = quiet
        super().__init__(address, APIHandler)


def _canonical_origin(value: str) -> str:
    parsed = urllib.parse.urlsplit(value.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("PUBLIC_ORIGIN must be an http(s) origin")
    if parsed.username or parsed.password or parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("PUBLIC_ORIGIN must contain only scheme and host")
    host = parsed.hostname.lower()
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    port_number = parsed.port
    default_port = (parsed.scheme.lower() == "http" and port_number == 80) or (
        parsed.scheme.lower() == "https" and port_number == 443
    )
    port = f":{port_number}" if port_number and not default_port else ""
    return f"{parsed.scheme.lower()}://{host}{port}"


def _load_public_origins() -> set[str]:
    raw = os.environ.get("PUBLIC_ORIGIN", "")
    origins = set()
    for item in re.split(r"[,\n]", raw):
        if item.strip():
            origins.add(_canonical_origin(item))
    return origins


class APIHandler(BaseHTTPRequestHandler):
    server_version = "VEPAPI"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    server: VEPServer

    # ---------- low-level HTTP helpers ----------

    def log_message(self, format: str, *args: Any) -> None:
        if self.server.quiet:
            return
        # Do not include query strings (they can contain user questions).
        path = urllib.parse.urlsplit(self.path).path
        super().log_message("%s %s", self.command, path)

    def _security_headers(self, overrides: Optional[dict[str, str]] = None) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        headers = {"Cache-Control": "no-store", "Pragma": "no-cache", **(overrides or {})}
        for key, value in headers.items():
            self.send_header(key, value)

    def _send_json(
        self,
        status: int,
        payload: Any,
        headers: Optional[dict[str, str]] = None,
    ) -> None:
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self._security_headers()
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def _send_bytes(self, status: int, raw: bytes, content_type: str,
                    headers: Optional[dict[str, str]] = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        overrides = {}
        if headers and "Cache-Control" in headers:
            overrides["Cache-Control"] = headers["Cache-Control"]
        self._security_headers(overrides)
        for key, value in (headers or {}).items():
            if key.lower() in {"content-type", "content-length", "cache-control"}:
                continue
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def _error(self, error: APIError | agent.AgentError | turns.TurnError |
               learning_progress.ProgressError | question_bank.QuestionBankError |
               paper_export.PaperExportError) -> None:
        headers = getattr(error, "headers", None)
        payload = {"error": error.code, "code": error.code, "message": error.message}
        details = getattr(error, "details", None)
        if details:
            payload["details"] = details
        self._send_json(error.status, payload, headers)

    def _client_ip(self) -> str:
        peer = self.client_address[0]
        if self.server.trust_proxy and peer in {"127.0.0.1", "::1"}:
            # nginx should overwrite X-Real-IP and append to X-Forwarded-For.
            # Prefer the single overwritten value; only fall back to the first
            # XFF hop when X-Real-IP is absent.
            real_ip = self.headers.get("X-Real-IP", "").strip()
            forwarded = self.headers.get("X-Forwarded-For", "")
            candidate = real_ip or forwarded.split(",")[0].strip()
            try:
                if candidate:
                    return str(ipaddress.ip_address(candidate))
            except ValueError:
                pass
        return peer

    def _same_origin(self) -> None:
        if self.headers.get("Sec-Fetch-Site", "").strip().lower() == "cross-site":
            raise APIError(403, "ORIGIN_FORBIDDEN", "跨站请求被拒绝")
        origin = self.headers.get("Origin", "").strip()
        referer = self.headers.get("Referer", "").strip()
        supplied = origin
        if not supplied and referer:
            parsed = urllib.parse.urlsplit(referer)
            if parsed.scheme and parsed.netloc:
                supplied = f"{parsed.scheme}://{parsed.netloc}"
        if not supplied:
            # Non-browser clients (curl/tests) may omit Origin.  Browser
            # cross-site POSTs normally send Origin; SameSite=Lax also applies.
            return
        try:
            canonical = _canonical_origin(supplied)
        except ValueError:
            raise APIError(403, "ORIGIN_FORBIDDEN", "请求来源无效") from None

        if self.server.public_origins:
            allowed = canonical in self.server.public_origins
        else:
            # Without explicit configuration, compare against the Host header.
            # The default loopback HTTP port is normalized for local dev;
            # production HTTPS must set PUBLIC_ORIGIN explicitly.
            parsed = urllib.parse.urlsplit(canonical)
            host = self.headers.get("Host", "").strip().lower()
            origin_host = parsed.netloc.lower()
            default_port = 443 if parsed.scheme.lower() == "https" else 80
            if parsed.port == default_port:
                origin_host = parsed.hostname.lower()
            allowed = bool(host) and origin_host == host
        if not allowed:
            raise APIError(403, "ORIGIN_FORBIDDEN", "请求来源不被允许")

    def _read_json(self) -> dict[str, Any]:
        transfer_encoding = self.headers.get("Transfer-Encoding", "")
        if transfer_encoding and transfer_encoding.lower() != "identity":
            self.close_connection = True
            raise APIError(400, "UNSUPPORTED_ENCODING", "不支持分块请求体")
        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            length = 0
        else:
            try:
                length = int(raw_length)
            except ValueError:
                raise APIError(400, "INVALID_LENGTH", "Content-Length 无效") from None
            if length < 0:
                raise APIError(400, "INVALID_LENGTH", "Content-Length 无效")
        if length > MAX_BODY:
            # Drain modest overruns so the error response remains readable;
            # never drain an attacker-sized or ongoing request indefinitely.
            if length <= MAX_BODY + 65536:
                remaining = length
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, 65536))
                    if not chunk:
                        break
                    remaining -= len(chunk)
            else:
                self.close_connection = True
            raise APIError(413, "BODY_TOO_LARGE", "JSON 请求体不能超过 1MB")
        raw = self.rfile.read(length) if length else b""
        if len(raw) != length:
            raise APIError(400, "INCOMPLETE_BODY", "请求体不完整")
        if not raw:
            return {}
        content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        if content_type and content_type != "application/json" and not content_type.endswith("+json"):
            raise APIError(415, "UNSUPPORTED_MEDIA_TYPE", "请使用 application/json")
        try:
            data = json.loads(
                raw.decode("utf-8"),
                parse_constant=lambda value: (_ for _ in ()).throw(ValueError(value)),
            )
        except (UnicodeDecodeError, ValueError, RecursionError):
            raise APIError(400, "INVALID_JSON", "请求体必须是有效且嵌套合理的 UTF-8 JSON") from None
        if not isinstance(data, dict):
            raise APIError(400, "INVALID_JSON", "JSON 顶层必须是对象")
        return data

    def _query(self) -> dict[str, list[str]]:
        try:
            return urllib.parse.parse_qs(
                urllib.parse.urlsplit(self.path).query,
                keep_blank_values=True,
                max_num_fields=30,
            )
        except ValueError:
            raise APIError(400, "INVALID_QUERY", "查询参数过多或格式无效") from None

    def _rate(self, route: str, limit: int, window: int = 60) -> None:
        self.server.limiter.check(self._client_ip(), f"{self.command} {route}", limit, window)

    # ---------- sessions ----------

    def _session_token(self) -> str:
        cookie_header = self.headers.get("Cookie", "")
        if not cookie_header:
            return ""
        cookies = SimpleCookie()
        try:
            cookies.load(cookie_header)
        except Exception:
            return ""
        morsel = cookies.get(COOKIE_NAME)
        return morsel.value if morsel else ""

    def _current_user(self) -> Optional[sqlite3.Row]:
        token = self._session_token()
        if not token or len(token) > 256:
            return None
        token_hash = hash_token(token)
        now = int(time.time())
        with self.server.database.connect() as connection:
            row = connection.execute(
                """SELECT u.id, u.username, s.token_hash, s.expires_at
                   FROM sessions s JOIN users u ON u.id = s.user_id
                   WHERE s.token_hash = ?""",
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            if row["expires_at"] <= now:
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
                return None
            return row

    def _require_user(self) -> sqlite3.Row:
        user = self._current_user()
        if user is None:
            raise APIError(401, "AUTH_REQUIRED", "请先登录")
        return user

    def _set_session_cookie(self, token: str) -> str:
        parts = [
            f"{COOKIE_NAME}={token}", "Path=/", "HttpOnly", "SameSite=Lax",
            f"Max-Age={SESSION_SECONDS}",
        ]
        if agent.secure_cookie():
            parts.append("Secure")
        return "; ".join(parts)

    def _clear_cookie(self) -> str:
        secure = "; Secure" if agent.secure_cookie() else ""
        return f"{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"

    def _create_session(self, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with self.server.database.connect() as connection:
            connection.execute(
                "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)",
                (hash_token(token), user_id, now + SESSION_SECONDS, utc_now()),
            )
            connection.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
        return token

    # ---------- validation and serialization ----------

    @staticmethod
    def _username(data: dict[str, Any]) -> str:
        value = data.get("username")
        if not isinstance(value, str):
            raise APIError(400, "INVALID_USERNAME", "用户名需为 3-32 位字母、数字、下划线或中文")
        username = value
        if not USERNAME_RE.fullmatch(username):
            raise APIError(400, "INVALID_USERNAME", "用户名需为 3-32 位字母、数字、下划线或中文")
        return username

    @staticmethod
    def _password(data: dict[str, Any]) -> str:
        value = data.get("password")
        if not isinstance(value, str) or not 8 <= len(value) <= 128:
            raise APIError(400, "INVALID_PASSWORD", "密码长度需为 8-128 个字符")
        return value

    @staticmethod
    def _string(value: Any, field: str, minimum: int, maximum: int) -> str:
        if not isinstance(value, str):
            raise APIError(400, f"INVALID_{field.upper()}", f"{field} 必须是字符串")
        value = value.strip()
        if not minimum <= len(value) <= maximum:
            raise APIError(400, f"INVALID_{field.upper()}", f"{field} 长度需为 {minimum}-{maximum}")
        return value

    @staticmethod
    def _messages(value: Any) -> list[dict[str, Any]]:
        if not isinstance(value, list) or len(value) > 200:
            raise APIError(400, "INVALID_MESSAGES", "messages 必须是最多 200 条消息的数组")
        for message in value:
            if not isinstance(message, dict):
                raise APIError(400, "INVALID_MESSAGES", "每条消息必须是对象")
            role = message.get("role")
            if role is not None and role not in {"user", "assistant", "system"}:
                raise APIError(400, "INVALID_MESSAGES", "消息 role 无效")
            content = message.get("content", "")
            if not isinstance(content, str) or len(content) > 50_000:
                raise APIError(400, "INVALID_MESSAGES", "消息 content 必须是最多 50000 字的字符串")
        return value

    def _conversation_row(self, row: sqlite3.Row) -> dict[str, Any]:
        messages = turns.conversation_messages(self.server.database, row)
        return {
            "id": row["id"],
            "user_id": row["user_id"],
            "title": row["title"],
            "messages": messages,
            "turn_mode": bool(row["turn_mode"]) if "turn_mode" in row.keys() else False,
            "created_at": row["created_at"] if "created_at" in row.keys() else row["updated_at"],
            "updated_at": row["updated_at"],
        }

    def _conversation_summary(self, row: sqlite3.Row) -> dict[str, Any]:
        record = self._conversation_row(row)
        last_user = next((m for m in reversed(record["messages"]) if m.get("role") == "user"), None)
        experiment_id = ""
        for message in reversed(record["messages"]):
            if message.get("experiment_id"):
                experiment_id = str(message["experiment_id"])
                break
        return {
            "id": record["id"],
            "title": record["title"],
            "updated_at": record["updated_at"],
            "created_at": record["created_at"],
            "last_question": (last_user or {}).get("content", ""),
            "experiment_id": experiment_id,
            "message_count": len(record["messages"]),
            "turn_mode": record["turn_mode"],
        }

    def _paper_row(self, row: sqlite3.Row) -> dict[str, Any]:
        try:
            payload = json.loads(row["payload_json"])
        except json.JSONDecodeError:
            payload = {"questions": []}
        if not isinstance(payload, dict):
            payload = {"questions": []}
        result: dict[str, Any] = {
            "id": row["id"],
            "user_id": row["user_id"],
            "title": row["title"],
            "created_at": row["created_at"],
            "payload": payload,
        }
        # Convenient flat fields for simple frontends and API consumers.
        for key in ("questions", "sources"):
            if key in payload:
                result[key] = payload[key]
        return result

    def _owned_conversation(self, conversation_id: int, user_id: int) -> sqlite3.Row:
        with self.server.database.connect() as connection:
            row = connection.execute(
                "SELECT * FROM conversations WHERE id=? AND user_id=?",
                (conversation_id, user_id),
            ).fetchone()
        if row is None:
            raise APIError(404, "CONVERSATION_NOT_FOUND", "对话不存在")
        return row

    def _owned_paper(self, paper_id: int, user_id: int) -> sqlite3.Row:
        with self.server.database.connect() as connection:
            row = connection.execute(
                "SELECT * FROM papers WHERE id=? AND user_id=?", (paper_id, user_id)
            ).fetchone()
        if row is None:
            raise APIError(404, "PAPER_NOT_FOUND", "试卷不存在")
        return row

    @staticmethod
    def _record_id(value: str) -> int:
        if not re.fullmatch(r"[1-9]\d{0,18}", value or ""):
            raise APIError(404, "NOT_FOUND", "记录不存在")
        return int(value)

    # ---------- route handlers ----------

    def _handle_health(self) -> None:
        self._rate("/api/health", 240)
        self._send_json(200, {
            "status": "ok",
            "service": "vep-api",
            "knowledge_entries": len(self.server.knowledge),
            "ai_configured": agent.configured(),
            "features": _public_features(),
            "capabilities": len(lab_runs.capabilities(PROJECT_ROOT)),
        })

    def _handle_register(self, data: dict[str, Any]) -> None:
        self._rate("/api/auth/register", 30)
        username = self._username(data)
        password = self._password(data)
        salt = secrets.token_hex(16)
        password_hash = hash_password(password, salt)
        try:
            with self.server.database.connect() as connection:
                cursor = connection.execute(
                    "INSERT INTO users(username,password_hash,salt,created_at) VALUES(?,?,?,?)",
                    (username, password_hash, salt, utc_now()),
                )
                user_id = cursor.lastrowid
        except sqlite3.IntegrityError:
            raise APIError(409, "USERNAME_EXISTS", "用户名已存在") from None
        token = self._create_session(user_id)
        user = {"id": user_id, "username": username}
        self._send_json(
            201, {"user": user, **user, "features": _public_features(user)},
            {"Set-Cookie": self._set_session_cookie(token)},
        )

    def _handle_login(self, data: dict[str, Any]) -> None:
        self._rate("/api/auth/login", 30)
        username = self._username(data)
        password = self._password(data)
        with self.server.database.connect() as connection:
            row = connection.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        valid = False
        if row is not None:
            candidate = hash_password(password, row["salt"])
            valid = hmac.compare_digest(candidate, row["password_hash"])
        else:
            # Comparable PBKDF2 work for unknown users.
            hash_password(password, "00" * 16)
        if not valid:
            raise APIError(401, "INVALID_CREDENTIALS", "用户名或密码错误")
        token = self._create_session(row["id"])
        user = public_user(row)
        self._send_json(
            200, {"user": user, **user, "features": _public_features(user)},
            {"Set-Cookie": self._set_session_cookie(token)},
        )

    def _handle_logout(self) -> None:
        self._rate("/api/auth/logout", 60)
        token = self._session_token()
        if token:
            with self.server.database.connect() as connection:
                connection.execute("DELETE FROM sessions WHERE token_hash=?", (hash_token(token),))
        self._send_json(200, {"ok": True}, {"Set-Cookie": self._clear_cookie()})

    def _handle_me(self) -> None:
        self._rate("/api/auth/me", 240)
        user = self._require_user()
        self._send_json(200, {"user": public_user(user)})

    def _handle_session(self) -> None:
        """Guest-friendly probe: always 200 so page loads stay console-clean."""
        self._rate("/api/auth/session", 240)
        user = self._current_user()
        self._send_json(200, {
            "user": public_user(user) if user is not None else None,
            "authenticated": user is not None,
            "features": _public_features(user),
        })

    def _handle_progress_get(self) -> None:
        self._rate("/api/progress", 240)
        user = self._require_user()
        items = learning_progress.list_states(self.server.database, user["id"])
        self._send_json(200, {"progress": items, "items": items})

    def _handle_progress_events(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/progress/events", 240)
        if isinstance(data.get("events"), list):
            result = learning_progress.merge_events(self.server.database, user["id"], data["events"])
            self._send_json(200, result)
            return
        item, replayed = learning_progress.record_event(self.server.database, user["id"], data)
        self._send_json(200 if replayed else 201, {
            "item": item, "replayed": replayed,
            "progress": learning_progress.list_states(self.server.database, user["id"]),
        })

    def _handle_progress_put(self, data: dict[str, Any]) -> None:
        self._rate("/api/progress", 180)
        user = self._require_user()
        experiment_id = data.get("experiment_id")
        if not isinstance(experiment_id, str) or not 1 <= len(experiment_id) <= 160:
            raise APIError(400, "INVALID_EXPERIMENT_ID", "experiment_id 需为 1-160 位字符串")
        experiment_id = experiment_id.strip()
        if not experiment_id or any(ord(char) < 32 for char in experiment_id):
            raise APIError(400, "INVALID_EXPERIMENT_ID", "experiment_id 为空或包含控制字符")
        status = data.get("status")
        if isinstance(status, str):
            normalized_status = status.strip().lower().replace(" ", "_")
            status = STATUS_ALIASES.get(normalized_status, normalized_status)
        if not isinstance(status, str) or status not in STATUSES:
            raise APIError(
                400, "INVALID_STATUS",
                "status 仅支持 not_started/in_progress/completed/visited",
            )
        progress = data.get("progress")
        if isinstance(progress, bool) or not isinstance(progress, (int, float)):
            raise APIError(400, "INVALID_PROGRESS", "progress 必须是 0-100 的数字")
        numeric_progress = float(progress)
        if not math.isfinite(numeric_progress) or not 0 <= numeric_progress <= 100:
            raise APIError(400, "INVALID_PROGRESS", "progress 必须是 0-100 的数字")
        updated_at = utc_now()
        with self.server.database.connect() as connection:
            connection.execute(
                """INSERT INTO progress(user_id,experiment_id,status,progress,updated_at)
                   VALUES(?,?,?,?,?)
                   ON CONFLICT(user_id,experiment_id) DO UPDATE SET
                     status=CASE WHEN progress.status='completed' AND excluded.status!='completed'
                                 THEN 'completed' ELSE excluded.status END,
                     progress=CASE WHEN progress.status='completed' AND excluded.status!='completed'
                                   THEN 100.0 ELSE excluded.progress END,
                     updated_at=excluded.updated_at""",
                (user["id"], experiment_id, status, float(progress), updated_at),
            )
        item = {
            "experiment_id": experiment_id, "status": status,
            "progress": float(progress), "updated_at": updated_at,
        }
        self._send_json(200, {"item": item, **item})

    def _handle_conversations_get(self) -> None:
        self._rate("/api/conversations", 240)
        user = self._require_user()
        query = self._query()
        try:
            limit = max(1, min(50, int(query.get("limit", ["20"])[0])))
        except ValueError:
            raise APIError(400, "INVALID_LIMIT", "limit 必须是 1-50 的整数") from None
        search = query.get("q", [""])[0].strip()[:100]
        cursor = query.get("cursor", [""])[0].strip()
        cursor_time, cursor_id = "", 0
        if cursor:
            try:
                raw = __import__("base64").urlsafe_b64decode(cursor.encode("ascii")).decode("utf-8")
                cursor_time, raw_id = raw.rsplit("|", 1)
                cursor_id = int(raw_id)
            except (ValueError, UnicodeError):
                raise APIError(400, "INVALID_CURSOR", "分页游标无效") from None
        where = "user_id=?"
        values: list[Any] = [user["id"]]
        if search:
            where += " AND (title LIKE ? OR messages_json LIKE ?)"
            pattern = f"%{search}%"
            values.extend([pattern, pattern])
        if cursor_time and cursor_id:
            where += " AND (updated_at < ? OR (updated_at = ? AND id < ?))"
            values.extend([cursor_time, cursor_time, cursor_id])
        values.append(limit + 1)
        with self.server.database.connect() as connection:
            rows = connection.execute(
                f"SELECT * FROM conversations WHERE {where} ORDER BY updated_at DESC, id DESC LIMIT ?",
                values,
            ).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]
        items = [self._conversation_summary(row) for row in rows]
        next_cursor = None
        if has_more and rows:
            last = rows[-1]
            raw = f"{last['updated_at']}|{last['id']}".encode("utf-8")
            next_cursor = __import__("base64").urlsafe_b64encode(raw).decode("ascii")
        self._send_json(200, {
            "conversations": items, "items": items,
            "next_cursor": next_cursor, "has_more": has_more,
        })

    def _handle_conversations_post(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/conversations", 120)
        title = self._string(data.get("title", "新对话"), "title", 1, 200)
        messages = self._messages(data.get("messages", []))
        encoded = json.dumps(messages, ensure_ascii=False, separators=(",", ":"))
        updated_at = utc_now()
        with self.server.database.connect() as connection:
            cursor = connection.execute(
                """INSERT INTO conversations(user_id,title,messages_json,created_at,updated_at)
                   VALUES(?,?,?,?,?)""",
                (user["id"], title, encoded, updated_at, updated_at),
            )
            row = connection.execute(
                "SELECT * FROM conversations WHERE id=? AND user_id=?",
                (cursor.lastrowid, user["id"]),
            ).fetchone()
        record = self._conversation_row(row)
        self._send_json(201, {"conversation": record, **record})

    def _handle_conversation_get(self, record_id: int) -> None:
        user = self._require_user()
        self._rate("/api/conversations/<id>", 240)
        row = self._owned_conversation(record_id, user["id"])
        record = self._conversation_row(row)
        with self.server.database.connect() as connection:
            turn_rows = connection.execute(
                "SELECT * FROM agent_turns WHERE conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT 20",
                (record["id"],),
            ).fetchall()
            record["turns"] = [turns.serialize_turn(connection, turn) for turn in reversed(turn_rows)]
        self._send_json(200, {"conversation": record, "turns": record["turns"], **record})

    def _handle_conversation_put(self, record_id: int, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/conversations/<id>", 120)
        current = self._owned_conversation(record_id, user["id"])
        fields = []
        values: list[Any] = []
        if "title" in data:
            fields.append("title=?")
            values.append(self._string(data["title"], "title", 1, 200))
        if "messages" in data:
            if current["turn_mode"]:
                raise APIError(409, "TURN_MODE_IMMUTABLE", "逐轮对话请使用 turns 接口追加消息")
            messages = self._messages(data["messages"])
            fields.append("messages_json=?")
            values.append(json.dumps(messages, ensure_ascii=False, separators=(",", ":")))
        if not fields:
            raise APIError(400, "NOTHING_TO_UPDATE", "请提供 title 或 messages")
        fields.append("updated_at=?")
        updated_at = utc_now()
        values.extend([updated_at, record_id, user["id"]])
        with self.server.database.connect() as connection:
            connection.execute(
                f"UPDATE conversations SET {','.join(fields)} WHERE id=? AND user_id=?", values
            )
            row = connection.execute(
                "SELECT * FROM conversations WHERE id=? AND user_id=?", (record_id, user["id"])
            ).fetchone()
        record = self._conversation_row(row)
        self._send_json(200, {"conversation": record, **record})

    def _handle_conversation_delete(self, record_id: int) -> None:
        user = self._require_user()
        self._rate("/api/conversations/<id>", 120)
        self._owned_conversation(record_id, user["id"])
        with self.server.database.connect() as connection:
            connection.execute(
                "DELETE FROM conversations WHERE id=? AND user_id=?", (record_id, user["id"])
            )
        self._send_json(200, {"ok": True, "deleted": record_id})

    def _answer_for_turn(self, message: str, history: list[dict[str, str]],
                         experiment_id: str, context: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        context = context or {}
        # Deterministic controlled-intent workflow is available even when the
        # model is not configured and can only create a proposed action.
        controlled_experiment = False
        theory_question = bool(
            lab_agent.QUESTION_INTENT.search(message)
            and not lab_agent.ASSIGNMENT_INTENT.search(message)
            and not lab_agent.CONTROL_INTENT.search(message)
        )
        if experiment_id and not theory_question:
            try:
                lab_runs.get_capability(PROJECT_ROOT, experiment_id, context.get("variant_id", ""))
                controlled_experiment = True
            except lab_runs.LabError:
                controlled_experiment = False
        if not theory_question and (controlled_experiment or experiment_id in {lab_agent.CART, lab_agent.BINARY} or any(
            word in message for word in ("小车", "双星", "槽码", "纸带")
        )):
            plan = lab_agent.plan(
                self.server.database, context.get("user_id", 0),
                {
                    "message": message, "experiment_id": experiment_id,
                    "variant_id": context.get("variant_id", ""),
                    "conversation_id": context.get("conversation_id"),
                    "turn_id": context.get("turn_id"),
                    "expected_revision": context.get("expected_revision"),
                    "client_request_id": context.get("client_request_id"),
                },
                PROJECT_ROOT,
            )
            if plan.get("kind") == "action_proposal":
                return {"answer": plan["message"], "sources": [], "action": plan["action"]}
            if plan.get("kind") == "clarification":
                return {"answer": plan["message"], "sources": []}
        if not agent.configured():
            raise agent.AgentError(503, "AGENT_NOT_CONFIGURED", "通用 AI 问答尚未启用，可继续使用实验库和受控实验")
        sources = agent.retrieve_sources(
            self.server.knowledge, message, experiment_id=experiment_id, limit=6
        )
        answer = agent.answer_question(message, history, sources, experiment_id)
        return {"answer": answer, "sources": sources}

    def _handle_turn_submit(self, conversation_id: int, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/agent/chat", 24)
        self._owned_conversation(conversation_id, user["id"])
        turn, replayed = turns.submit_turn(
            self.server.database, user["id"], conversation_id, data, self._answer_for_turn
        )
        status = 200 if replayed else 201
        self._send_json(status, {"turn": turn, **turn})

    def _handle_turn_get(self, turn_id: str) -> None:
        user = self._require_user()
        self._rate("/api/turns/<id>", 240)
        turn = turns.get_turn(self.server.database, user["id"], turn_id)
        self._send_json(200, {"turn": turn, **turn})

    def _handle_turn_retry(self, turn_id: str) -> None:
        user = self._require_user()
        self._rate("/api/agent/chat", 12)
        turn = turns.retry_turn(self.server.database, user["id"], turn_id, self._answer_for_turn)
        self._send_json(200, {"turn": turn, **turn})

    @staticmethod
    def _paper_payload(data: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        title_value = data.get("title")
        payload_value: Any = data.get("paper", data.get("payload"))
        if payload_value is None and isinstance(data.get("payload_json"), str):
            try:
                payload_value = json.loads(data["payload_json"])
            except json.JSONDecodeError:
                raise APIError(400, "INVALID_PAPER", "payload_json 不是有效 JSON") from None
        if payload_value is None and "questions" in data:
            payload_value = {
                key: data[key] for key in ("title", "questions", "sources") if key in data
            }
        if not isinstance(payload_value, dict):
            raise APIError(400, "INVALID_PAPER", "paper/payload 必须是对象，或直接提供 questions")
        if title_value is None:
            title_value = payload_value.get("title")
        title = APIHandler._string(title_value, "title", 1, 200)
        payload_value = dict(payload_value)
        payload_value["title"] = title
        if "questions" in payload_value and not isinstance(payload_value["questions"], list):
            raise APIError(400, "INVALID_PAPER", "questions 必须是数组")
        if len(payload_value.get("questions", [])) > 100:
            raise APIError(400, "INVALID_PAPER", "题目数量过多")
        return title, payload_value

    def _handle_papers_get(self) -> None:
        user = self._require_user()
        self._rate("/api/papers", 240)
        before_id = None
        raw_before = self._query().get("before_id", [""])[0]
        if raw_before:
            try:
                before_id = int(raw_before)
                if before_id <= 0:
                    raise ValueError
            except ValueError:
                raise APIError(400, "INVALID_CURSOR", "before_id 无效") from None
        items = question_bank.list_papers(self.server.database, user["id"], before_id=before_id)
        self._send_json(200, {"papers": items, "items": items})

    def _save_paper(self, user_id: int, title: str, payload: dict[str, Any]) -> dict[str, Any]:
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        created_at = utc_now()
        with self.server.database.connect() as connection:
            cursor = connection.execute(
                "INSERT INTO papers(user_id,title,payload_json,created_at) VALUES(?,?,?,?)",
                (user_id, title, encoded, created_at),
            )
            row = connection.execute(
                "SELECT * FROM papers WHERE id=? AND user_id=?", (cursor.lastrowid, user_id)
            ).fetchone()
        return self._paper_row(row)

    def _handle_papers_post(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/papers", 120)
        title, payload = self._paper_payload(data)
        record = self._save_paper(user["id"], title, payload)
        self._send_json(201, {"paper": record, **record})

    def _handle_paper_get(self, record_id: int) -> None:
        user = self._require_user()
        self._rate("/api/papers/<id>", 240)
        record = question_bank.get_owned_paper(self.server.database, user["id"], record_id)
        payload = record["payload"]
        result = {
            "id": record["id"], "user_id": record["user_id"],
            "title": record["title"], "created_at": record["created_at"],
            "payload": payload, "questions": record["questions"],
            "items": record["items"], "mode": record["mode"],
            "totalScore": record["totalScore"], "total_score": record["total_score"],
            "question_count": record["question_count"], "sections": record["sections"],
            "conversation_id": record["conversation_id"],
        }
        self._send_json(200, {"paper": result, **result})

    def _handle_question_bank_facets(self) -> None:
        user = self._require_user()
        if not _question_bank_allowed(user):
            raise APIError(403, "QUESTION_BANK_DISABLED", "题库组卷尚未对此账号开放")
        self._rate("/api/question-bank/facets", 240)
        subject = self._query().get("subject", [""])[0].strip()[:40] or None
        result = question_bank.get_facets(self.server.database, subject=subject)
        result["synthetic_only"] = _env_flag("VEP_QUESTION_BANK_SYNTHETIC_ONLY", True)
        self._send_json(200, result)

    def _handle_paper_compose(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        if not _question_bank_allowed(user):
            raise APIError(403, "QUESTION_BANK_DISABLED", "题库组卷尚未对此账号开放")
        self._rate("/api/papers/compose", 24)
        record, replayed = question_bank.compose_paper(
            self.server.database, user["id"], data, return_replayed=True
        )
        result = {
            "id": record["id"], "title": record["title"], "created_at": record["created_at"],
            "payload": record["payload"], "questions": record["questions"],
            "items": record["items"], "mode": record["mode"],
            "totalScore": record["totalScore"], "question_count": record["question_count"],
            "conversation_id": record["conversation_id"], "replayed": replayed,
        }
        self._send_json(200 if replayed else 201, {"paper": result, **result})

    def _handle_paper_export(self, record_id: int) -> None:
        user = self._require_user()
        if not _question_bank_allowed(user):
            # Legacy AI papers remain previewable, but bank/export is gated as
            # a whole until the licensed question source is enabled.
            row = self._owned_paper(record_id, user["id"])
            try:
                payload = json.loads(row["payload_json"])
            except json.JSONDecodeError:
                payload = {}
            if payload.get("mode") == "question_bank":
                raise APIError(403, "QUESTION_BANK_DISABLED", "题库下载尚未对此账号开放")
        self._rate("/api/papers/<id>/export", 30)
        query = self._query()
        variant = query.get("variant", ["student"])[0]
        raw, headers, _record = paper_export.export_owned_paper(
            self.server.database, user["id"], record_id, variant
        )
        self._send_bytes(200, raw, headers.pop("Content-Type"), headers)

    def _handle_paper_delete(self, record_id: int) -> None:
        user = self._require_user()
        self._rate("/api/papers/<id>", 120)
        self._owned_paper(record_id, user["id"])
        with self.server.database.connect() as connection:
            connection.execute("DELETE FROM papers WHERE id=? AND user_id=?", (record_id, user["id"]))
        self._send_json(200, {"ok": True, "deleted": record_id})

    def _handle_lab_capabilities(self) -> None:
        self._require_user()
        self._rate("/api/lab/capabilities", 240)
        experiment_id = self._query().get("experiment_id", [""])[0].strip()
        variant_id = self._query().get("variant_id", [""])[0].strip()
        if experiment_id:
            capability = lab_runs.get_capability(PROJECT_ROOT, experiment_id, variant_id)
            self._send_json(200, {"capability": capability, "capabilities": [capability]})
            return
        capabilities = list(lab_runs.capabilities(PROJECT_ROOT).values())
        self._send_json(200, {"capabilities": capabilities, "count": len(capabilities)})

    def _handle_lab_actions(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/lab/actions", 60)
        action = lab_runs.create_action(self.server.database, user["id"], data, PROJECT_ROOT)
        self._send_json(201, {"action": action, **action})

    def _handle_lab_action_get(self, action_id: str) -> None:
        user = self._require_user()
        action = lab_runs.get_action(self.server.database, user["id"], action_id)
        self._send_json(200, {"action": action, **action})

    def _handle_lab_action_confirm(self, action_id: str, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/lab/actions/confirm", 120)
        action = lab_runs.confirm_action(self.server.database, user["id"], action_id, data)
        self._send_json(200, {"action": action, **action})

    def _handle_lab_action_complete(self, action_id: str) -> None:
        user = self._require_user()
        self._rate("/api/lab/actions/complete", 120)
        action = lab_runs.complete_semantic_action(self.server.database, user["id"], action_id)
        self._send_json(200, {"action": action, **action})

    def _handle_lab_runs(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/lab/runs", 120)
        run, replayed = lab_runs.record_run(
            self.server.database, user["id"], data, PROJECT_ROOT
        )
        run["explanation"] = lab_agent.explain(run)
        self._send_json(200 if replayed else 201, {"run": run, **run, "replayed": replayed})

    def _handle_lab_run_get(self, run_id: str) -> None:
        user = self._require_user()
        run = lab_runs.get_run(self.server.database, user["id"], run_id)
        self._send_json(200, {"run": run, **run})

    def _handle_knowledge(self) -> None:
        self._rate("/api/knowledge/search", 180)
        query_values = self._query().get("q", [""])
        query = query_values[0].strip()
        if len(query) > 300:
            raise APIError(400, "INVALID_QUERY", "q 不能超过 300 个字符")
        raw_limit = self._query().get("limit", ["6"])[0]
        try:
            limit = int(raw_limit)
        except ValueError:
            raise APIError(400, "INVALID_LIMIT", "limit 必须是 1-20 的整数") from None
        if not 1 <= limit <= 20:
            raise APIError(400, "INVALID_LIMIT", "limit 必须是 1-20 的整数")
        results = self.server.knowledge.search(query, limit)
        self._send_json(200, {
            "query": query, "count": len(results),
            "results": results, "items": results,
        })

    def _handle_agent_chat(self, data: dict[str, Any]) -> None:
        # Authentication is evaluated first so the default private agent does
        # not reveal configuration or consume upstream resources anonymously.
        user = None
        if not agent.guest_allowed():
            user = self._require_user()
        else:
            user = self._current_user()
        self._rate("/api/agent/chat", 12)
        message = agent.validate_message(data.get("message"))
        history = agent.validate_history(data.get("history"))
        experiment_id = agent.validate_experiment_id(data.get("experiment_id"))
        variant_id = turns.clean_id(data.get("variant_id"), "variant_id", 80)
        controlled_experiment = False
        theory_question = bool(
            lab_agent.QUESTION_INTENT.search(message)
            and not lab_agent.ASSIGNMENT_INTENT.search(message)
            and not lab_agent.CONTROL_INTENT.search(message)
        )
        if experiment_id and not theory_question:
            try:
                lab_runs.get_capability(PROJECT_ROOT, experiment_id, variant_id)
                controlled_experiment = True
            except lab_runs.LabError:
                controlled_experiment = False
        if not theory_question and (controlled_experiment or experiment_id in {lab_agent.CART, lab_agent.BINARY} or any(
            word in message for word in ("小车", "双星", "槽码", "纸带")
        )):
            if user is None:
                self._require_user()
            try:
                expected_revision = int(data.get("expected_revision")) if data.get("expected_revision") is not None else None
            except (TypeError, ValueError):
                raise APIError(400, "INVALID_REVISION", "expected_revision 必须是非负整数") from None
            if expected_revision is not None and (
                isinstance(data.get("expected_revision"), bool) or expected_revision < 0
            ):
                raise APIError(400, "INVALID_REVISION", "expected_revision 必须是非负整数")
            if agent.configured():
                try:
                    autonomous = lab_agent_tools.start_autonomous(
                        self.server.database, user["id"],
                        {
                            "message": message, "experiment_id": experiment_id,
                            "variant_id": variant_id, "expected_revision": expected_revision,
                            "client_request_id": data.get("client_request_id"),
                            "conversation_id": data.get("conversation_id"),
                            "turn_id": data.get("turn_id"),
                        },
                        PROJECT_ROOT, knowledge=self.server.knowledge,
                        generate_paper=agent.generate_paper,
                    )
                except (agent.AgentError, lab_runs.LabError):
                    autonomous = None  # 模型不可用时退回确定性解析
                if autonomous is not None:
                    last_action = autonomous["actions"][-1] if autonomous["actions"] else None
                    self._send_json(200, {
                        "answer": autonomous["answer"], "sources": [],
                        "action": last_action, "lab_action": last_action,
                        "auto_demo": autonomous["auto_demo"], "trace": autonomous["trace"],
                        "session_id": autonomous["session_id"], "status": autonomous["status"],
                        "revision": autonomous.get("revision"),
                        "pending_action_id": autonomous.get("pending_action_id"),
                        "practice": (next((item["result"].get("paper")
                                           for item in reversed(autonomous["trace"])
                                           if item["tool"] == "generate_practice"
                                           and item["result"].get("ok")), None)),
                    })
                    return
            plan = lab_agent.plan(
                self.server.database, user["id"],
                {
                    "message": message, "experiment_id": experiment_id,
                    "variant_id": variant_id, "expected_revision": expected_revision,
                    "client_request_id": data.get("client_request_id"),
                },
                PROJECT_ROOT,
            )
            if plan.get("kind") == "action_proposal":
                self._send_json(200, {
                    "answer": plan["message"], "sources": [], "action": plan["action"],
                    "lab_action": plan["action"],
                })
                return
            if plan.get("kind") == "clarification":
                self._send_json(200, {"answer": plan["message"], "sources": []})
                return
        if not agent.configured():
            raise agent.AgentError(503, "AGENT_NOT_CONFIGURED", "通用 AI 问答尚未启用，可继续使用实验库和受控实验")
        sources = agent.retrieve_sources(
            self.server.knowledge, message, experiment_id=experiment_id, limit=6
        )
        answer = agent.answer_question(message, history, sources, experiment_id)
        self._send_json(200, {"answer": answer, "sources": sources})

    def _handle_agent_session_get(self, session_id: str) -> None:
        user = self._require_user()
        self._rate("/api/agent/sessions", 240)
        self._send_json(200, lab_agent_tools.get_autonomous(
            self.server.database, user["id"], session_id))

    def _handle_agent_session_receipt(self, session_id: str, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/agent/sessions/receipt", 120)
        result = lab_agent_tools.resume_autonomous(
            self.server.database, user["id"], session_id, data, PROJECT_ROOT,
            knowledge=self.server.knowledge, generate_paper=agent.generate_paper)
        self._send_json(200, result)

    def _handle_agent_session_stop(self, session_id: str) -> None:
        user = self._require_user()
        self._rate("/api/agent/sessions/stop", 120)
        result = lab_agent_tools.stop_autonomous(
            self.server.database, user["id"], session_id)
        self._send_json(200, result)

    def _handle_agent_paper(self, data: dict[str, Any]) -> None:
        user = self._require_user()
        self._rate("/api/agent/paper", 6)
        if not agent.configured():
            raise agent.AgentError(503, "AGENT_NOT_CONFIGURED", "通用 AI 问答尚未启用，可继续使用实验库和受控实验")
        topic = agent.validate_topic(data.get("topic"))
        experiment_id = agent.validate_experiment_id(data.get("experiment_id"))
        question_count = agent.validate_question_count(data.get("question_count"))
        difficulty = agent.validate_difficulty(data.get("difficulty"))
        sources = agent.retrieve_sources(
            self.server.knowledge, topic, experiment_id=experiment_id, limit=6
        )
        payload = agent.generate_paper(
            topic, experiment_id, question_count, difficulty, sources
        )
        record = self._save_paper(user["id"], payload["title"], payload)
        self._send_json(201, {"paper": record, **record})

    # ---------- dispatch ----------

    def _dispatch(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        method = self.command
        self._same_origin()

        if path == "/api/health" and method == "GET":
            self._handle_health()
            return
        if path == "/api/auth/register" and method == "POST":
            self._handle_register(self._read_json())
            return
        if path == "/api/auth/login" and method == "POST":
            self._handle_login(self._read_json())
            return
        if path == "/api/auth/logout" and method == "POST":
            self._read_json()
            self._handle_logout()
            return
        if path == "/api/auth/me" and method == "GET":
            self._handle_me()
            return
        if path == "/api/auth/session" and method == "GET":
            self._handle_session()
            return
        if path == "/api/progress/events" and method == "POST":
            self._handle_progress_events(self._read_json())
            return
        if path == "/api/progress":
            if method == "GET":
                self._handle_progress_get()
                return
            if method == "PUT":
                self._handle_progress_put(self._read_json())
                return
        if path == "/api/conversations":
            if method == "GET":
                self._handle_conversations_get()
                return
            if method == "POST":
                self._handle_conversations_post(self._read_json())
                return
        match = re.fullmatch(r"/api/conversations/([^/]+)", path)
        if match:
            if method in {"GET", "PUT", "DELETE"}:
                self._require_user()
            record_id = self._record_id(match.group(1))
            if method == "GET":
                self._handle_conversation_get(record_id)
                return
            if method == "PUT":
                self._handle_conversation_put(record_id, self._read_json())
                return
            if method == "DELETE":
                self._handle_conversation_delete(record_id)
                return
        match = re.fullmatch(r"/api/conversations/([^/]+)/turns", path)
        if match and method == "POST":
            record_id = self._record_id(match.group(1))
            self._handle_turn_submit(record_id, self._read_json())
            return
        match = re.fullmatch(r"/api/turns/([^/]+)(?:/(retry))?", path)
        if match:
            turn_id = match.group(1)
            if method == "GET" and not match.group(2):
                self._handle_turn_get(turn_id)
                return
            if method == "POST" and match.group(2) == "retry":
                self._read_json()
                self._handle_turn_retry(turn_id)
                return
        if path == "/api/question-bank/facets" and method == "GET":
            self._handle_question_bank_facets()
            return
        if path == "/api/papers":
            if method == "GET":
                self._handle_papers_get()
                return
            if method == "POST":
                self._handle_papers_post(self._read_json())
                return
        if path == "/api/papers/compose" and method == "POST":
            self._handle_paper_compose(self._read_json())
            return
        match = re.fullmatch(r"/api/papers/([^/]+)/export\.docx", path)
        if match and method in {"GET", "HEAD"}:
            self._require_user()
            self._handle_paper_export(self._record_id(match.group(1)))
            return
        match = re.fullmatch(r"/api/papers/([^/]+)", path)
        if match:
            if method in {"GET", "DELETE"}:
                self._require_user()
            record_id = self._record_id(match.group(1))
            if method == "GET":
                self._handle_paper_get(record_id)
                return
            if method == "DELETE":
                self._handle_paper_delete(record_id)
                return
        if path == "/api/lab/capabilities" and method == "GET":
            self._handle_lab_capabilities()
            return
        if path == "/api/lab/actions" and method == "POST":
            self._handle_lab_actions(self._read_json())
            return
        match = re.fullmatch(r"/api/lab/actions/([^/]+)/confirm", path)
        if match and method == "POST":
            self._require_user()
            self._handle_lab_action_confirm(match.group(1), self._read_json())
            return
        match = re.fullmatch(r"/api/lab/actions/([^/]+)/complete", path)
        if match and method == "POST":
            self._require_user()
            # Always consume and validate the request body.  Otherwise a
            # keep-alive connection parses a leftover JSON body as the next
            # request line (observed as a spurious 501 on the next POST).
            self._read_json()
            self._handle_lab_action_complete(match.group(1))
            return
        match = re.fullmatch(r"/api/lab/actions/([^/]+)", path)
        if match and method == "GET":
            self._require_user()
            self._handle_lab_action_get(match.group(1))
            return
        if path == "/api/lab/runs" and method == "POST":
            self._handle_lab_runs(self._read_json())
            return
        match = re.fullmatch(r"/api/lab/runs/([^/]+)", path)
        if match and method == "GET":
            self._require_user()
            self._handle_lab_run_get(match.group(1))
            return
        if path == "/api/knowledge/search" and method == "GET":
            self._handle_knowledge()
            return
        if path == "/api/agent/chat" and method == "POST":
            self._handle_agent_chat(self._read_json())
            return
        match = re.fullmatch(r"/api/agent/sessions/([^/]+)/receipt", path)
        if match and method == "POST":
            self._handle_agent_session_receipt(match.group(1), self._read_json())
            return
        match = re.fullmatch(r"/api/agent/sessions/([^/]+)/stop", path)
        if match and method == "POST":
            self._handle_agent_session_stop(match.group(1))
            return
        match = re.fullmatch(r"/api/agent/sessions/([^/]+)", path)
        if match and method == "GET":
            self._handle_agent_session_get(match.group(1))
            return
        if path == "/api/agent/paper" and method == "POST":
            self._handle_agent_paper(self._read_json())
            return
        if path.startswith("/api/"):
            raise APIError(404, "API_NOT_FOUND", "API 路径不存在")
        raise APIError(404, "NOT_FOUND", "未找到资源；本服务仅提供 /api/")

    def _safe_handle(self) -> None:
        try:
            self._dispatch()
        except (APIError, agent.AgentError, turns.TurnError,
                learning_progress.ProgressError, question_bank.QuestionBankError,
                paper_export.PaperExportError, lab_runs.LabError) as error:
            self._error(error)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception:
            # Log a short server-side traceback without request headers/body.
            import traceback
            traceback.print_exc()
            try:
                raise APIError(500, "INTERNAL_ERROR", "服务器内部错误")
            except APIError as error:
                self._error(error)

    do_GET = _safe_handle
    do_POST = _safe_handle
    do_PUT = _safe_handle
    do_DELETE = _safe_handle

    def do_OPTIONS(self) -> None:
        self._send_json(405, {"error": "METHOD_NOT_ALLOWED", "message": "不支持 OPTIONS"})


def create_server(
    host: str = "127.0.0.1",
    port: int = 8765,
    db_path: str | Path = DEFAULT_DB,
    *,
    project_root: str | Path = PROJECT_ROOT,
    public_origins: Optional[set[str]] = None,
    rate_limit: bool = True,
    trust_proxy: Optional[bool] = None,
    quiet: bool = False,
) -> VEPServer:
    database = Database(db_path)
    # No request worker exists yet in this process.  Any active row therefore
    # belongs to a previous process and must not block its conversation forever.
    interrupted_turns = turns.recover_interrupted_turns(database)
    if interrupted_turns and not quiet:
        print(f"Recovered {interrupted_turns} interrupted agent turn(s)", flush=True)
    knowledge = KnowledgeBase(Path(project_root))
    if public_origins is None:
        public_origins = _load_public_origins()
    if trust_proxy is None:
        trust_proxy = os.environ.get("TRUST_PROXY_HEADERS", "1").strip().lower() in {
            "1", "true", "yes", "on"
        }
    return VEPServer(
        (host, port), database, knowledge,
        public_origins=public_origins,
        rate_limit=rate_limit,
        trust_proxy=trust_proxy,
        quiet=quiet,
    )


def main() -> None:
    host = os.environ.get("VEP_HOST", "127.0.0.1").strip() or "127.0.0.1"
    try:
        port = int(os.environ.get("VEP_PORT", "8765"))
    except ValueError:
        raise SystemExit("VEP_PORT must be an integer") from None
    db_path = os.environ.get("VEP_DB_PATH", str(DEFAULT_DB)).strip() or str(DEFAULT_DB)
    if not 0 <= port <= 65535:
        raise SystemExit("VEP_PORT must be between 0 and 65535")
    server = create_server(host, port, db_path)
    actual_host, actual_port = server.server_address[:2]
    print(f"VEP API listening on http://{actual_host}:{actual_port}", flush=True)
    print(f"Knowledge entries: {len(server.knowledge)}; DeepSeek configured: {agent.configured()}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
