"""End-to-end stdlib HTTP tests.  No network or DeepSeek access is used."""

from __future__ import annotations

import contextlib
import http.client
import json
import os
import sqlite3
import tempfile
import threading
import unittest
import urllib.parse
import uuid
import zipfile
import io
from pathlib import Path
from unittest import mock

# Keep imports valid both for `python -m unittest discover -s server` and
# `python server/test_api.py`.
import sys
SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import agent  # noqa: E402
import app as vep_app  # noqa: E402
import question_bank  # noqa: E402
from knowledge import KnowledgeBase  # noqa: E402


class APIClient:
    def __init__(self, port: int):
        self.port = port
        self.cookie = ""

    def request(self, method: str, path: str, body=None, *, headers=None, raw=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        request_headers = {"Host": f"127.0.0.1:{self.port}"}
        if self.cookie:
            request_headers["Cookie"] = self.cookie
        if headers:
            request_headers.update(headers)
        payload = raw
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            request_headers.setdefault("Content-Type", "application/json")
        connection.request(method, path, body=payload, headers=request_headers)
        response = connection.getresponse()
        data = response.read()
        response_headers = {key.lower(): value for key, value in response.getheaders()}
        if "set-cookie" in response_headers:
            self.cookie = response_headers["set-cookie"].split(";", 1)[0]
        try:
            parsed = json.loads(data.decode("utf-8")) if data else None
        except (UnicodeDecodeError, json.JSONDecodeError):
            parsed = data
        status = response.status
        connection.close()
        return status, parsed, response_headers


class APITestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        test_data = SERVER_DIR / "data"
        test_data.mkdir(parents=True, exist_ok=True)
        cls.temp_dir = tempfile.TemporaryDirectory(prefix="test-", dir=test_data)
        cls.db_path = Path(cls.temp_dir.name) / "test.db"
        cls.server = vep_app.create_server(
            "127.0.0.1", 0, cls.db_path, rate_limit=False, quiet=True,
            public_origins=set(),
        )
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        cls.temp_dir.cleanup()

    def setUp(self):
        # Never let a developer's real shell configuration reach the network
        # or change cookie/guest behavior during tests.
        self.env_patcher = mock.patch.dict(os.environ, {
            "DEEPSEEK_API_KEY": "", "AGENT_ALLOW_GUESTS": "0", "COOKIE_SECURE": "0",
        }, clear=False)
        self.env_patcher.start()
        self.addCleanup(self.env_patcher.stop)
        self.client = APIClient(self.port)
        self._username = f"u{uuid.uuid4().hex[:12]}"

    def register(self, client=None, username=None, password="password123"):
        client = client or self.client
        username = username or self._username
        status, data, headers = client.request("POST", "/api/auth/register", {
            "username": username, "password": password,
        })
        self.assertEqual(status, 201, data)
        return data["user"], headers

    def login(self, client, username, password="password123"):
        status, data, _headers = client.request("POST", "/api/auth/login", {
            "username": username, "password": password,
        })
        self.assertEqual(status, 200, data)
        return data

    def test_health_and_security_headers(self):
        status, data, headers = self.client.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(data["status"], "ok")
        self.assertGreater(data["knowledge_entries"], 100)
        self.assertGreaterEqual(data["capabilities"], 4)
        self.assertNotIn("DEEPSEEK", json.dumps(data))
        self.assertEqual(headers["x-content-type-options"], "nosniff")
        self.assertEqual(headers["x-frame-options"], "DENY")
        self.assertIn("no-store", headers["cache-control"])

    def test_register_me_logout_and_password_storage(self):
        user, headers = self.register()
        self.assertNotIn("password", user)
        self.assertIn("HttpOnly", headers["set-cookie"])
        self.assertIn("SameSite=Lax", headers["set-cookie"])
        self.assertIn("Path=/", headers["set-cookie"])
        status, data, _ = self.client.request("GET", "/api/auth/me")
        self.assertEqual(status, 200)
        self.assertEqual(data["user"]["username"], user["username"])

        with contextlib.closing(sqlite3.connect(self.db_path)) as connection:
            row = connection.execute(
                "SELECT password_hash,salt FROM users WHERE id=?", (user["id"],)
            ).fetchone()
        self.assertNotEqual(row[0], "password123")
        self.assertEqual(len(row[1]), 32)
        self.assertEqual(len(row[0]), 64)

        status, data, _ = self.client.request("POST", "/api/auth/logout", {})
        self.assertEqual(status, 200)
        status, _data, _ = self.client.request("GET", "/api/auth/me")
        self.assertEqual(status, 401)

    def test_session_probe_is_guest_friendly(self):
        status, data, _ = self.client.request("GET", "/api/auth/session")
        self.assertEqual(status, 200, data)
        self.assertIsNone(data["user"])
        self.assertFalse(data["authenticated"])

        user, _ = self.register()
        status, data, _ = self.client.request("GET", "/api/auth/session")
        self.assertEqual(status, 200, data)
        self.assertEqual(data["user"]["username"], user["username"])
        self.assertTrue(data["authenticated"])

        self.client.request("POST", "/api/auth/logout", {})
        status, data, _ = self.client.request("GET", "/api/auth/session")
        self.assertEqual(status, 200, data)
        self.assertIsNone(data["user"])

    def test_duplicate_username_and_case_sensitive_account(self):
        user, _ = self.register()
        other = APIClient(self.port)
        status, data, _ = other.request("POST", "/api/auth/register", {
            "username": user["username"], "password": "password123",
        })
        self.assertEqual(status, 409)
        self.assertEqual(data["error"], "USERNAME_EXISTS")

    def test_wrong_password_and_invalid_login(self):
        user, _ = self.register()
        client = APIClient(self.port)
        status, data, _ = client.request("POST", "/api/auth/login", {
            "username": user["username"], "password": "wrong-password",
        })
        self.assertEqual(status, 401)
        self.assertEqual(data["error"], "INVALID_CREDENTIALS")
        status, _data, _ = client.request("GET", "/api/auth/me")
        self.assertEqual(status, 401)

    def test_input_validation(self):
        cases = [
            ("ab", "password123", 400, "INVALID_USERNAME"),
            ("bad name", "password123", 400, "INVALID_USERNAME"),
            ("valid_name", "short", 400, "INVALID_PASSWORD"),
            ("valid_name", "x" * 129, 400, "INVALID_PASSWORD"),
        ]
        for username, password, expected_status, code in cases:
            status, data, _ = self.client.request("POST", "/api/auth/register", {
                "username": username, "password": password,
            })
            self.assertEqual(status, expected_status, (username, data))
            self.assertEqual(data["error"], code)
        status, data, _ = self.client.request(
            "POST", "/api/auth/register", raw=b'{"username": "abc",'
        )
        self.assertEqual(status, 400)
        self.assertEqual(data["error"], "INVALID_JSON")

    def test_unauthorized_private_routes(self):
        for method, path in [
            ("GET", "/api/progress"), ("PUT", "/api/progress"),
            ("GET", "/api/conversations"), ("POST", "/api/conversations"),
            ("GET", "/api/conversations/1"), ("PUT", "/api/conversations/1"),
            ("DELETE", "/api/conversations/1"),
            ("GET", "/api/papers"), ("POST", "/api/papers"),
            ("GET", "/api/papers/1"), ("DELETE", "/api/papers/1"),
            ("GET", "/api/auth/me"),
        ]:
            status, data, _ = self.client.request(method, path, {})
            self.assertEqual(status, 401, (method, path, status, data))
            self.assertEqual(data["error"], "AUTH_REQUIRED")

    def test_progress_upsert_and_persistence(self):
        self.register()
        payload = {
            "experiment_id": "physics.student-01-projectile-motion",
            "status": "in_progress", "progress": 35.5,
        }
        status, data, _ = self.client.request("PUT", "/api/progress", payload)
        self.assertEqual(status, 200, data)
        self.assertEqual(data["item"]["progress"], 35.5)
        payload.update(status="completed", progress=100)
        status, _data, _ = self.client.request("PUT", "/api/progress", payload)
        self.assertEqual(status, 200)
        status, data, _ = self.client.request("GET", "/api/progress")
        self.assertEqual(status, 200)
        self.assertEqual(len(data["progress"]), 1)
        self.assertEqual(data["progress"][0]["status"], "completed")
        self.assertEqual(data["progress"][0]["progress"], 100)

        for bad in [
            {"experiment_id": "", "status": "completed", "progress": 1},
            {"experiment_id": "ok-id", "status": "bad", "progress": 1},
            {"experiment_id": "ok-id", "status": "completed", "progress": 101},
            {"experiment_id": "ok-id", "status": "completed", "progress": True},
            {"experiment_id": "ok-id", "status": "completed", "progress": "10"},
        ]:
            status, data, _ = self.client.request("PUT", "/api/progress", bad)
            self.assertEqual(status, 400, (bad, data))

    def test_conversation_crud_and_reload(self):
        self.register()
        messages = [{"role": "user", "content": "什么是平抛？"}, {"role": "assistant", "content": "分解研究。"}]
        status, data, _ = self.client.request("POST", "/api/conversations", {
            "title": "平抛问答", "messages": messages,
        })
        self.assertEqual(status, 201, data)
        conversation_id = data["conversation"]["id"]
        status, data, _ = self.client.request("GET", f"/api/conversations/{conversation_id}")
        self.assertEqual(status, 200)
        self.assertEqual(data["conversation"]["messages"], messages)

        new_messages = messages + [{"role": "user", "content": "继续"}]
        status, data, _ = self.client.request("PUT", f"/api/conversations/{conversation_id}", {
            "title": "修改后的标题", "messages": new_messages,
        })
        self.assertEqual(status, 200, data)
        self.assertEqual(data["conversation"]["title"], "修改后的标题")
        self.assertEqual(len(data["conversation"]["messages"]), 3)
        status, data, _ = self.client.request("GET", "/api/conversations")
        self.assertEqual(status, 200)
        self.assertEqual(len(data["conversations"]), 1)

        status, _data, _ = self.client.request("DELETE", f"/api/conversations/{conversation_id}")
        self.assertEqual(status, 200)
        status, _data, _ = self.client.request("GET", f"/api/conversations/{conversation_id}")
        self.assertEqual(status, 404)

    def test_paper_crud_and_payload_persistence(self):
        self.register()
        paper = {
            "title": "平抛练习",
            "questions": [{
                "type": "single_choice", "stem": "平抛水平方向是什么运动？",
                "options": ["匀速直线", "自由落体"], "answer": "A",
                "explanation": "水平方向不受力。",
            }],
        }
        status, data, _ = self.client.request("POST", "/api/papers", paper)
        self.assertEqual(status, 201, data)
        paper_id = data["paper"]["id"]
        self.assertEqual(data["paper"]["questions"][0]["answer"], "A")
        status, data, _ = self.client.request("GET", f"/api/papers/{paper_id}")
        self.assertEqual(status, 200)
        self.assertEqual(data["paper"]["payload"]["questions"][0]["stem"], paper["questions"][0]["stem"])
        status, data, _ = self.client.request("GET", "/api/papers")
        self.assertEqual(len(data["papers"]), 1)
        status, _data, _ = self.client.request("DELETE", f"/api/papers/{paper_id}")
        self.assertEqual(status, 200)
        status, _data, _ = self.client.request("GET", f"/api/papers/{paper_id}")
        self.assertEqual(status, 404)

    def test_question_bank_http_compose_export_and_isolation(self):
        user, _ = self.register()
        username = user["username"]
        with mock.patch.dict(os.environ, {"VEP_QUESTION_BANK_USERS": username}, clear=False):
            status, data, _ = self.client.request("GET", "/api/question-bank/facets")
            self.assertEqual(status, 200, data)
            self.assertEqual(data["total"], 0)

            with self.server.database.connect() as connection:
                report = question_bank.import_jsonl(
                    connection,
                    SERVER_DIR / "fixtures" / "synthetic_questions.jsonl",
                    source_name="http-test-fixture",
                )
            self.assertEqual(report["added"], 14, report)
            status, data, _ = self.client.request("GET", "/api/question-bank/facets")
            self.assertEqual(status, 200, data)
            self.assertEqual(data["total"], 14)
            self.assertTrue(data["synthetic_only"])
            facet_text = json.dumps(data)
            self.assertNotIn('"answer"', facet_text)
            self.assertNotIn('"explanation"', facet_text)
            self.assertNotIn('"source"', facet_text)

            criteria = {
                "subject": "物理", "count": 3, "seed": "http-seed",
                "client_request_id": "http-compose-1", "title": "HTTP 合成验证卷",
            }
            status, first, _ = self.client.request("POST", "/api/papers/compose", criteria)
            self.assertEqual(status, 201, first)
            paper_id = first["paper"]["id"]
            self.assertEqual(first["paper"]["mode"], "question_bank")
            self.assertEqual(first["paper"]["question_count"], 3)
            self.assertGreater(first["paper"]["totalScore"], 0)
            self.assertEqual(
                first["paper"]["totalScore"],
                sum(item["points"] for item in first["paper"]["items"]),
            )
            self.assertEqual(len(first["paper"]["items"]), 3)

            status, replay, _ = self.client.request("POST", "/api/papers/compose", criteria)
            self.assertEqual(status, 200, replay)
            self.assertEqual(replay["paper"]["id"], paper_id)
            status, conflict, _ = self.client.request(
                "POST", "/api/papers/compose", {**criteria, "count": 2}
            )
            # Fingerprint conflict takes precedence over feasibility.
            self.assertEqual(status, 409, conflict)
            self.assertEqual(conflict["code"], "REQUEST_ID_CONFLICT")

            status, insufficient, _ = self.client.request("POST", "/api/papers/compose", {
                "subject": "物理", "count": 99, "client_request_id": "http-gap",
            })
            self.assertEqual(status, 422, insufficient)
            self.assertEqual(insufficient["code"], "INSUFFICIENT_QUESTIONS")
            self.assertTrue(insufficient["details"]["gaps"])

            status, detail, _ = self.client.request("GET", f"/api/papers/{paper_id}")
            self.assertEqual(status, 200, detail)
            self.assertEqual(len(detail["paper"]["items"]), 3)
            self.assertEqual(detail["paper"]["payload"]["mode"], "question_bank")

            documents = {}
            for variant in ("student", "teacher"):
                status, raw, headers = self.client.request(
                    "GET", f"/api/papers/{paper_id}/export.docx?variant={variant}"
                )
                self.assertEqual(status, 200, raw[:200] if isinstance(raw, bytes) else raw)
                self.assertIn("wordprocessingml.document", headers["content-type"])
                self.assertIn("attachment", headers["content-disposition"])
                self.assertIn("filename*=UTF-8''", headers["content-disposition"])
                self.assertEqual(headers["cache-control"], "private, no-store")
                self.assertTrue(raw.startswith(b"PK"))
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    xml = archive.read("word/document.xml").decode("utf-8")
                    self.assertIn("HTTP 合成验证卷", xml)
                    if variant == "student":
                        self.assertNotIn("参考答案", xml)
                        self.assertNotIn("解析：", xml)
                    else:
                        self.assertIn("参考答案与解析", xml)
                documents[variant] = raw

            status, invalid, _ = self.client.request(
                "GET", f"/api/papers/{paper_id}/export.docx?variant=admin"
            )
            self.assertEqual(status, 400, invalid)
            self.assertEqual(invalid["code"], "INVALID_VARIANT")

            other = APIClient(self.port)
            other_name = f"b{uuid.uuid4().hex[:12]}"
            self.register(other, username=other_name)
            with mock.patch.dict(os.environ, {"VEP_QUESTION_BANK_USERS": f"{username},{other_name}"}, clear=False):
                for method, path, body in [
                    ("GET", f"/api/papers/{paper_id}", None),
                    ("GET", f"/api/papers/{paper_id}/export.docx?variant=student", None),
                    ("DELETE", f"/api/papers/{paper_id}", None),
                ]:
                    status, data, _ = other.request(method, path, body)
                    self.assertEqual(status, 404, (method, path, status, data))

        # Outside the allowlist, composition and bank export are disabled,
        # while the existing owned AI paper flow still works.
        status, data, _ = self.client.request("GET", "/api/question-bank/facets")
        self.assertEqual(status, 403, data)
        status, data, _ = self.client.request("POST", "/api/papers/compose", criteria)
        self.assertEqual(status, 403, data)
        status, data, _ = self.client.request(
            "GET", f"/api/papers/{paper_id}/export.docx?variant=student"
        )
        self.assertEqual(status, 403, data)

    def test_turn_without_model_creates_bound_lab_proposal(self):
        self.register()
        status, conversation, _ = self.client.request("POST", "/api/conversations", {
            "title": "小车实验", "messages": [],
        })
        conversation_id = conversation["conversation"]["id"]
        status, turn, _ = self.client.request(
            "POST", f"/api/conversations/{conversation_id}/turns",
            {"message": "用 200 g 小车和 50 g 槽码运行实验",
             "client_request_id": "lab-turn-request-1",
             "experiment_id": "physics.student-07-acceleration-force-mass"},
        )
        self.assertEqual(status, 201, turn)
        self.assertEqual(turn["turn"]["state"], "completed", turn)
        status, detail, _ = self.client.request("GET", f"/api/conversations/{conversation_id}")
        assistant = [m for m in detail["conversation"]["messages"] if m["role"] == "assistant"][-1]
        action = assistant["lab_action"]
        self.assertEqual(action["state"], "proposed")
        self.assertEqual(action["turn_id"], turn["turn"]["id"])
        self.assertEqual(action["conversation_id"], conversation_id)
        self.assertEqual(action["params"]["cartMass"], 0.2)
        self.assertEqual(action["params"]["hangerMass"], 0.05)

        status, blocked, _ = self.client.request(
            "POST", f"/api/conversations/{conversation_id}/turns",
            {"message": "把小车质量设为 0.8 kg 并运行",
             "client_request_id": "lab-turn-request-2",
             "experiment_id": "physics.student-07-acceleration-force-mass"},
        )
        self.assertEqual(status, 201, blocked)
        status, detail, _ = self.client.request("GET", f"/api/conversations/{conversation_id}")
        assistant = [m for m in detail["conversation"]["messages"] if m["role"] == "assistant"][-1]
        self.assertNotIn("lab_action", assistant)
        self.assertIn("还不能运行", assistant["content"])

    def test_lab_capabilities_actions_confirmation_runs_and_isolation(self):
        user, _ = self.register()
        status, data, _ = self.client.request("GET", "/api/lab/capabilities")
        self.assertEqual(status, 200, data)
        self.assertGreaterEqual(data["count"], 4)
        self.assertTrue(all(item["actions"] == ["configure", "run", "getMeasurements"]
                            for item in data["capabilities"]))
        params = {"stage": "force", "cartMass": 0.2, "hangerMass": 0.05}
        status, action, _ = self.client.request("POST", "/api/lab/actions", {
            "experiment_id": "physics.student-07-acceleration-force-mass",
            "params": params, "expected_revision": 0,
            "client_request_id": "http-lab-action-1",
        })
        self.assertEqual(status, 201, action)
        action_id = action["action"]["id"]
        status, unconfirmed, _ = self.client.request("POST", "/api/lab/runs", {
            "run_id": "http-run-1", "action_id": action_id,
            "experiment_id": "physics.student-07-acceleration-force-mass",
            "revision": 0, "params": params, "result": {"accelerationModel": 1.488},
        })
        self.assertEqual(status, 409, unconfirmed)
        self.assertEqual(unconfirmed["code"], "ACTION_NOT_CONFIRMED")
        status, confirmed, _ = self.client.request(
            "POST", f"/api/lab/actions/{action_id}/confirm", {"confirmed": True}
        )
        self.assertEqual(status, 200, confirmed)
        self.assertEqual(confirmed["action"]["state"], "confirmed")
        full_params = confirmed["action"]["params"]
        status, run, _ = self.client.request("POST", "/api/lab/runs", {
            "run_id": "http-run-1", "action_id": action_id,
            "experiment_id": "physics.student-07-acceleration-force-mass",
            "session_id": "http-session-1", "revision": 1, "params": full_params,
            "result": {"accelerationModel": 1.488},
            "measurements": {"accelerationModel": {"value": 1.488, "unit": "m/s^2"}},
        })
        self.assertEqual(status, 201, run)
        self.assertEqual(run["run"]["authority"], "client_simulation_report")
        status, replay, _ = self.client.request("POST", "/api/lab/runs", {
            "run_id": "http-run-1", "action_id": action_id,
            "experiment_id": "physics.student-07-acceleration-force-mass",
            "session_id": "http-session-1", "revision": 1,
            "params": full_params, "result": {},
        })
        self.assertEqual(status, 200, replay)
        self.assertTrue(replay["replayed"])
        status, fetched, _ = self.client.request("GET", "/api/lab/runs/http-run-1")
        self.assertEqual(status, 200, fetched)
        self.assertEqual(fetched["run"]["id"], "http-run-1")

        other = APIClient(self.port)
        self.register(other, username=f"labother{uuid.uuid4().hex[:8]}")
        for method, path, body in [
            ("GET", f"/api/lab/actions/{action_id}", None),
            ("POST", f"/api/lab/actions/{action_id}/confirm", {"confirmed": True}),
            ("GET", "/api/lab/runs/http-run-1", None),
        ]:
            status, data, _ = other.request(method, path, body)
            self.assertEqual(status, 404, (path, status, data))

        status, data, _ = self.client.request("POST", "/api/lab/actions", {
            "experiment_id": "physics.student-07-acceleration-force-mass",
            "params": {**params, "cartMass": 0.8},
        })
        self.assertEqual(status, 422, data)
        self.assertEqual(data["code"], "INVALID_PARAMS")
        self.assertFalse(data["details"]["errors"][0]["clamped"])

    def test_agent_session_routes_require_owner_and_matching_receipt(self):
        user, _ = self.register()
        with mock.patch("app.agent.configured", return_value=True), \
             mock.patch("app.lab_agent_tools.agent.chat_completion_message", return_value={
                 "content": "", "tool_calls": [{
                     "id": "call-http-1", "type": "function",
                     "function": {"name": "run_semantic_action",
                                  "arguments": json.dumps({"action": "reset"})},
                 }],
             }):
            status, data, _ = self.client.request("POST", "/api/agent/chat", {
                "message": "请直接演示并重置",
                "experiment_id": "physics.student-07-acceleration-force-mass",
                "client_request_id": "http-agent-session-1",
            })
        self.assertEqual(status, 200, data)
        session_id = data["session_id"]
        session_revision = data["revision"]
        action_id = data["lab_action"]["id"]
        self.assertEqual(data["status"], "waiting_browser")
        self.assertTrue(data["auto_demo"])
        self.assertEqual(data["lab_action"]["state"], "confirmed")

        other = APIClient(self.port)
        self.register(other, username=f"agentother{uuid.uuid4().hex[:8]}")
        status, data, _ = other.request("GET", f"/api/agent/sessions/{session_id}")
        self.assertEqual(status, 404, data)
        status, data, _ = other.request("POST", f"/api/agent/sessions/{session_id}/stop", {})
        self.assertEqual(status, 404, data)

        status, data, _ = self.client.request(
            "POST", f"/api/agent/sessions/{session_id}/receipt",
            {"action_id": "wrong-action", "session_revision": session_revision,
             "success": True})
        self.assertEqual(status, 409, data)
        self.assertEqual(data["code"], "ACTION_RECEIPT_MISMATCH")
        status, data, _ = self.client.request(
            "POST", f"/api/agent/sessions/{session_id}/stop", {})
        self.assertEqual(status, 200, data)
        self.assertEqual(data["status"], "cancelled")
        status, data, _ = self.client.request("GET", f"/api/agent/sessions/{session_id}")
        self.assertEqual(status, 200, data)
        self.assertEqual(data["status"], "cancelled")
        self.assertNotIn("messages", data)

    def test_semantic_action_complete_drains_body_on_keep_alive_connection(self):
        self.register()
        status, action, _ = self.client.request("POST", "/api/lab/actions", {
            "experiment_id": "physics.circuit-lab",
            "action_type": "experiment_action", "semantic_action": "load_sample",
            "args": {"kind": "series"}, "params": {}, "expected_revision": 0,
            "client_request_id": "keep-alive-sample-1",
        })
        self.assertEqual(status, 201, action)
        action_id = action["action"]["id"]
        status, confirmed, _ = self.client.request(
            "POST", f"/api/lab/actions/{action_id}/confirm", {"confirmed": True}
        )
        self.assertEqual(status, 200, confirmed)

        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Host": f"127.0.0.1:{self.port}", "Cookie": self.client.cookie,
                   "Content-Type": "application/json"}
        payload = json.dumps({"confirmed": True}).encode("utf-8")
        connection.request("POST", f"/api/lab/actions/{action_id}/complete",
                           body=payload, headers=headers)
        response = connection.getresponse()
        completed_raw = response.read()
        self.assertEqual(response.status, 200, completed_raw)
        # Reuse the *same* HTTPConnection.  An unread body poisons the next
        # request line and used to produce a BaseHTTPRequestHandler 501.
        second = json.dumps({
            "experiment_id": "physics.circuit-lab",
            "action_type": "experiment_action", "semantic_action": "load_sample",
            "args": {"kind": "parallel"}, "params": {}, "expected_revision": 0,
            "client_request_id": "keep-alive-sample-2",
        }).encode("utf-8")
        connection.request("POST", "/api/lab/actions", body=second, headers=headers)
        response = connection.getresponse()
        raw = response.read()
        self.assertEqual(response.status, 201, raw)
        created = json.loads(raw)
        self.assertEqual(created["action"]["args"]["kind"], "parallel")
        connection.close()

    def test_question_bank_disabled_for_guest_and_ai_paper_compatible(self):
        status, data, _ = self.client.request("GET", "/api/question-bank/facets")
        self.assertEqual(status, 401, data)
        paper = {"title": "旧 AI 卷", "questions": [{"stem": "旧题", "answer": "A"}]}
        self.register()
        status, created, _ = self.client.request("POST", "/api/papers", paper)
        self.assertEqual(status, 201, created)
        paper_id = created["paper"]["id"]
        status, detail, _ = self.client.request("GET", f"/api/papers/{paper_id}")
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["paper"]["mode"], "legacy")
        self.assertEqual(detail["paper"]["questions"][0]["answer"], "A")

    def test_user_isolation_for_all_resources(self):
        user_a, _ = self.register()
        progress = {
            "experiment_id": "shared-exp", "status": "completed", "progress": 88,
        }
        self.client.request("PUT", "/api/progress", progress)
        _status, conversation, _ = self.client.request("POST", "/api/conversations", {
            "title": "A 私有", "messages": [{"role": "user", "content": "secret-a"}],
        })
        _status, paper, _ = self.client.request("POST", "/api/papers", {
            "title": "A 试卷", "questions": [{"stem": "secret question", "answer": "A"}],
        })
        conversation_id = conversation["conversation"]["id"]
        paper_id = paper["paper"]["id"]

        client_b = APIClient(self.port)
        user_b, _ = self.register(client_b, username=f"b{uuid.uuid4().hex[:12]}")
        self.assertNotEqual(user_a["id"], user_b["id"])
        status, data, _ = client_b.request("GET", "/api/progress")
        self.assertEqual(status, 200)
        self.assertEqual(data["progress"], [])
        status, data, _ = client_b.request("GET", "/api/conversations")
        self.assertEqual(data["conversations"], [])
        status, data, _ = client_b.request("GET", "/api/papers")
        self.assertEqual(data["papers"], [])

        for method, path, body in [
            ("GET", f"/api/conversations/{conversation_id}", None),
            ("PUT", f"/api/conversations/{conversation_id}", {"title": "hijack"}),
            ("DELETE", f"/api/conversations/{conversation_id}", None),
            ("GET", f"/api/papers/{paper_id}", None),
            ("DELETE", f"/api/papers/{paper_id}", None),
        ]:
            status, data, _ = client_b.request(method, path, body)
            self.assertEqual(status, 404, (method, path, status, data))

        # A's records remain unchanged after B's attempts.
        status, data, _ = self.client.request("GET", f"/api/conversations/{conversation_id}")
        self.assertEqual(data["conversation"]["title"], "A 私有")
        status, data, _ = self.client.request("GET", f"/api/papers/{paper_id}")
        self.assertEqual(data["paper"]["title"], "A 试卷")

    def test_knowledge_search_real_sources(self):
        query = urllib.parse.urlencode({"q": "平抛运动", "limit": 5})
        status, data, _ = self.client.request("GET", f"/api/knowledge/search?{query}")
        self.assertEqual(status, 200, data)
        self.assertGreaterEqual(data["count"], 1)
        first = data["results"][0]
        self.assertIn("平抛", first["title"])
        self.assertEqual(first["source_type"], "experiment_json")
        self.assertTrue(first["summary"])
        self.assertTrue(first["source"].endswith("experiment.json"))
        for key in ("id", "title", "summary", "source"):
            self.assertIn(key, first)

        query = urllib.parse.urlencode({"q": "氨气喷泉", "limit": 3})
        status, data, _ = self.client.request("GET", f"/api/knowledge/search?{query}")
        self.assertEqual(status, 200)
        self.assertTrue(any("氨" in item["title"] for item in data["results"]))

        query = urllib.parse.urlencode({"q": "光电效应", "limit": 10})
        status, data, _ = self.client.request("GET", f"/api/knowledge/search?{query}")
        self.assertEqual(status, 200)
        self.assertTrue(any(item["id"].startswith("holo.") for item in data["results"]))

        status, _data, _ = self.client.request("GET", "/api/knowledge/search?limit=100")
        self.assertEqual(status, 400)

    def test_agent_not_configured_and_requires_login(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
                status, data, _ = self.client.request("POST", "/api/agent/chat", {"message": "你好"})
                self.assertEqual(status, 401)
                self.register()
                status, data, _ = self.client.request("POST", "/api/agent/chat", {"message": "你好"})
                self.assertEqual(status, 503)
                self.assertEqual(data["error"], "AGENT_NOT_CONFIGURED")
                status, data, _ = self.client.request("POST", "/api/agent/paper", {"topic": "平抛运动"})
                self.assertEqual(status, 503)
                self.assertEqual(data["error"], "AGENT_NOT_CONFIGURED")

    def test_agent_chat_with_mocked_upstream(self):
        self.register()
        answer = "平抛可分解为水平匀速与竖直自由落体 [S1]。\n资料来源：[S1]"
        with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": "test-not-a-real-key"}), \
             mock.patch.object(agent, "chat_completion", return_value=answer) as completion:
            status, data, _ = self.client.request("POST", "/api/agent/chat", {
                "message": "平抛运动有什么特点？",
                "experiment_id": "physics.student-01-projectile-motion",
                "history": [{"role": "user", "content": "先简单说"}],
            })
        self.assertEqual(status, 200, data)
        self.assertEqual(data["answer"], answer)
        self.assertTrue(data["sources"])
        self.assertEqual(data["sources"][0]["id"], "physics.student-01-projectile-motion")
        messages = completion.call_args.args[0]
        self.assertTrue(messages[-1]["content"].endswith("平抛运动有什么特点？"))
        self.assertIn("仅为数据", messages[-1]["content"])
        self.assertIn("只能把", messages[0]["content"])

    def test_agent_paper_mock_validates_and_saves(self):
        user, _ = self.register()
        model_output = json.dumps({
            "title": "平抛运动小测",
            "questions": [
                {
                    "type": "单选题", "stem": "水平方向的运动是？",
                    "options": ["匀速直线运动", "自由落体运动"],
                    "answer": "A", "explanation": "水平方向不受力。",
                    "source": "physics.student-01-projectile-motion",
                },
                {"type": "broken", "stem": "", "answer": ""},
            ],
        }, ensure_ascii=False)
        with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": "test-not-a-real-key"}), \
             mock.patch.object(agent, "chat_completion", return_value=model_output):
            status, data, _ = self.client.request("POST", "/api/agent/paper", {
                "topic": "平抛运动", "question_count": 3, "difficulty": "基础",
                "experiment_id": "physics.student-01-projectile-motion",
            })
        self.assertEqual(status, 201, data)
        record = data["paper"]
        self.assertEqual(record["title"], "平抛运动小测")
        self.assertEqual(len(record["questions"]), 1)
        question = record["questions"][0]
        self.assertEqual(question["type"], "single_choice")
        self.assertEqual(question["source"], "physics.student-01-projectile-motion")
        self.assertNotIn("broken", json.dumps(record, ensure_ascii=False))

        status, listing, _ = self.client.request("GET", "/api/papers")
        self.assertEqual(status, 200)
        self.assertEqual(listing["papers"][0]["id"], record["id"])
        with contextlib.closing(sqlite3.connect(self.db_path)) as connection:
            owner = connection.execute("SELECT user_id FROM papers WHERE id=?", (record["id"],)).fetchone()[0]
        self.assertEqual(owner, user["id"])

    def test_origin_and_body_limits(self):
        origin = f"https://evil.example"
        status, data, _ = self.client.request(
            "POST", "/api/auth/login",
            {"username": "abc", "password": "password123"},
            headers={"Origin": origin},
        )
        # In implicit mode Host comparison rejects a different origin.
        self.assertEqual(status, 403)
        self.assertEqual(data["error"], "ORIGIN_FORBIDDEN")
        status, _data, _ = self.client.request(
            "GET", "/api/health", headers={"Sec-Fetch-Site": "cross-site"}
        )
        self.assertEqual(status, 403)

        self.register()
        status, data, _ = self.client.request(
            "POST", "/api/conversations", raw=b" " * (1024 * 1024 + 1),
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(status, 413)
        self.assertEqual(data["error"], "BODY_TOO_LARGE")

    def test_unknown_api_route(self):
        status, data, _ = self.client.request("GET", "/api/does-not-exist")
        self.assertEqual(status, 404)
        self.assertEqual(data["error"], "API_NOT_FOUND")


class KnowledgeUnitTests(unittest.TestCase):
    def test_index_skips_template_and_has_catalog_types(self):
        base = KnowledgeBase(SERVER_DIR.parent)
        ids = {entry["id"] for entry in base.entries}
        self.assertNotIn("physics.topic.example-experiment", ids)
        self.assertIn("physics.student-01-projectile-motion", ids)
        self.assertTrue(any(item.startswith("holo.") for item in ids))
        self.assertTrue(any(item.startswith("chem39.") for item in ids))
        chem = next(entry for entry in base.entries if entry["id"].startswith("chem39."))
        self.assertFalse(chem["description"])
        self.assertIn("未提供原理", base._public(chem)["summary"])

    def test_tokenizer_chinese_and_english(self):
        tokens = agent.retrieve_sources(
            KnowledgeBase(SERVER_DIR.parent), "photoelectric 光电效应", limit=3
        )
        self.assertTrue(tokens)
        self.assertTrue(any("光电效应" in item["title"] for item in tokens))

    def test_paper_cleaner_rejects_empty_questions(self):
        with self.assertRaises(agent.AgentError) as context:
            agent.clean_paper({"title": "x", "questions": [{"stem": "", "answer": ""}]},
                              topic="x", sources=[], question_count=5)
        self.assertEqual(context.exception.status, 502)


if __name__ == "__main__":
    unittest.main(verbosity=2)
