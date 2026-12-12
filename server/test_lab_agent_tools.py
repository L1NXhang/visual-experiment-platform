"""Autonomous tool calling: model chooses tools, validators stay authoritative."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import agent  # noqa: E402
import lab_agent_tools  # noqa: E402
import lab_runs  # noqa: E402
from db import Database  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CART = "physics.student-07-acceleration-force-mass"


def tool_call(name: str, arguments: dict, call_id: str = "call_1") -> dict:
    return {"id": call_id, "type": "function",
            "function": {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)}}


class AutonomousToolTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.temp.name) / "autonomous.db")
        with self.db.connect() as connection:
            connection.execute(
                "INSERT INTO users(id,username,password_hash,salt,created_at)"
                " VALUES(1,'a','x','00','now')")
            connection.execute(
                "INSERT INTO users(id,username,password_hash,salt,created_at)"
                " VALUES(2,'b','x','00','now')")
        self.original = agent.chat_completion_message

    def tearDown(self):
        agent.chat_completion_message = self.original
        self.temp.cleanup()

    def script(self, replies):
        queue = list(replies)

        def fake(messages, *, tools=None, max_tokens=2048):
            self.assertTrue(tools)
            if not queue:
                raise AssertionError("模型调用次数超出脚本")
            return queue.pop(0)

        agent.chat_completion_message = fake

    def start(self, message="请直接演示这个实验", **extra):
        return lab_agent_tools.start_autonomous(
            self.db, 1, {"message": message, "experiment_id": CART, **extra}, ROOT)

    def test_model_drives_tools_until_browser_action(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("get_experiment_capability", {})]},
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05}, "call_2")]},
        ])
        result = self.start()
        self.assertEqual(result["status"], "waiting_browser")
        self.assertTrue(result["auto_demo"])
        self.assertEqual([item["tool"] for item in result["trace"]],
                         ["get_experiment_capability", "propose_setup"])
        self.assertEqual(result["action"]["state"], "confirmed")
        self.assertTrue(result["action"]["auto_execute"])
        self.assertEqual(result["action"]["params"]["cartMass"], 0.2)

    def test_out_of_range_is_rejected_then_corrected(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("propose_setup", {"cartMass": 0.8})]},
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05}, "call_2")]},
        ])
        result = self.start()
        self.assertFalse(result["trace"][0]["result"]["ok"])
        self.assertEqual(result["trace"][0]["result"]["code"], "INVALID_PARAMS")
        self.assertTrue(result["trace"][1]["result"]["ok"])
        self.assertEqual(result["status"], "waiting_browser")

    def test_undeclared_field_is_rejected(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("propose_setup", {"notAField": 1})]},
            {"content": "这个字段不存在。"},
        ])
        result = self.start()
        self.assertEqual(result["trace"][0]["result"]["code"], "UNKNOWN_PARAMETER")
        self.assertIsNone(result["action"])
        self.assertEqual(result["status"], "completed")

    def test_unknown_tool_and_one_action_at_a_time(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("delete_experiment", {})]},
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05}, "c2"),
                tool_call("propose_setup", {"cartMass": 0.25, "hangerMass": 0.05}, "c3"),
            ]},
        ])
        result = self.start()
        self.assertEqual(result["trace"][0]["result"]["code"], "UNKNOWN_TOOL")
        self.assertEqual(result["trace"][2]["result"]["code"], "WAIT_FOR_BROWSER")
        self.assertEqual(result["status"], "waiting_browser")

    def test_semantic_action_uses_declared_definition(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("run_semantic_action", {"action": "reset"})]},
        ])
        result = self.start()
        self.assertTrue(result["trace"][0]["result"]["ok"])
        self.assertEqual(result["action"]["semantic_action"], "reset")
        self.assertEqual(result["action"]["state"], "confirmed")

    def test_unknown_semantic_action_is_rejected(self):
        self.script([
            {"content": "", "tool_calls": [
                tool_call("run_semantic_action", {"action": "explode"})]},
            {"content": "没有这个动作。"},
        ])
        result = self.start()
        self.assertEqual(result["trace"][0]["result"]["code"], "UNKNOWN_SEMANTIC_ACTION")

    def test_read_measurements_without_run(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("read_measurements", {})]},
            {"content": "当前还没有运行记录。"},
        ])
        result = self.start()
        self.assertIsNone(result["trace"][0]["result"]["run"])

    def test_read_measurements_returns_run_bound_to_current_receipt(self):
        self.script([
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05})]},
            {"content": "", "tool_calls": [tool_call("read_measurements", {}, "r2")]},
            {"content": "模型加速度 1.96 m/s²。"},
        ])
        started = self.start()
        lab_runs.record_run(self.db, 1, {
            "experiment_id": CART, "run_id": "run-1", "revision": 1,
            "params": started["action"]["params"], "action_id": started["action"]["id"],
            "result": {}, "measurements": {"accelerationModel": {"value": 1.96, "unit": "m/s²"}},
        }, ROOT)
        result = lab_agent_tools.resume_autonomous(
            self.db, 1, started["session_id"], {
                "action_id": started["action"]["id"], "session_revision": started["revision"], "success": True,
                "run_id": "run-1", "saved": True,
            }, ROOT)
        run = next(item["result"]["run"] for item in result["trace"]
                   if item["tool"] == "read_measurements")
        self.assertEqual(run["run_id"], "run-1")
        self.assertEqual(run["measurements"]["accelerationModel"]["value"], 1.96)

    def test_step_limit_stops_the_loop(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("get_experiment_capability", {}, f"c{i}")]}
            for i in range(lab_agent_tools.MAX_STEPS)
        ])
        result = self.start()
        self.assertEqual(result["steps"], lab_agent_tools.MAX_STEPS)
        self.assertEqual(result["status"], "stopped")
        self.assertIn("上限", result["answer"])

    def test_manual_mode_keeps_proposal_unconfirmed(self):
        self.script([
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05})]},
            {"content": "方案已生成，等待确认。"},
        ])
        result = self.start("把小车质量设为 0.2 kg")
        self.assertFalse(result["auto_demo"])
        self.assertEqual(result["action"]["state"], "proposed")
        self.assertFalse(result["action"]["auto_execute"])

    def test_negative_auto_intent_stays_manual(self):
        self.assertFalse(lab_agent_tools.demo_requested("不要自动运行，我要手动确认"))
        self.assertFalse(lab_agent_tools.demo_requested("别自动，我自己点确认"))
        self.assertFalse(lab_agent_tools.demo_requested("别直接跑，我想手动确认"))
        self.assertTrue(lab_agent_tools.demo_requested("请直接演示，跑完不要出题"))
        self.script([
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05})]},
            {"content": "方案已生成。"},
        ])
        result = self.start("不要自动运行，我要手动确认")
        self.assertEqual(result["status"], "waiting_student")
        self.assertEqual(result["action"]["state"], "proposed")

    def test_receipt_requires_saved_matching_run_for_practice(self):
        self.script([
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05})]},
            {"content": "", "tool_calls": [tool_call("generate_practice", {}, "p2")]},
            {"content": "没有已保存运行，不能出题。"},
        ])
        started = self.start()
        result = lab_agent_tools.resume_autonomous(
            self.db, 1, started["session_id"], {
                "action_id": started["action"]["id"], "session_revision": started["revision"], "success": True,
                "run_id": "never-saved-run", "saved": True,
                "measurements": {"a": {"value": 999}},
            }, ROOT, generate_paper=lambda **kwargs: self.fail("不得调用出题模型"))
        self.assertEqual(result["trace"][1]["result"]["code"], "RUN_NOT_FOUND")
        self.assertEqual(result["status"], "completed")

    def test_stale_or_concurrent_second_receipt_is_rejected(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("run_semantic_action", {"action": "reset"})]},
        ])
        started = self.start()
        receipt = {"action_id": started["action"]["id"], "session_revision": started["revision"], "success": True, "saved": True}
        with unittest.mock.patch.object(lab_agent_tools, "_advance", return_value={"status": "running"}):
            first = lab_agent_tools.resume_autonomous(
                self.db, 1, started["session_id"], receipt, ROOT)
        self.assertEqual(first["status"], "running")
        with self.assertRaises(lab_runs.LabError) as caught:
            lab_agent_tools.resume_autonomous(
                self.db, 1, started["session_id"], receipt, ROOT)
        self.assertEqual(caught.exception.code, "AGENT_SESSION_NOT_WAITING")

    def test_expected_revision_is_persisted_in_action(self):
        self.script([
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05})]},
        ])
        result = self.start(expected_revision=7)
        self.assertEqual(result["action"]["expected_revision"], 7)

    def test_tool_schema_exposes_declared_parameters_only(self):
        capability = lab_runs.get_capability(ROOT, CART)
        tools = {item["function"]["name"]: item["function"] for item in
                 lab_agent_tools.tool_schemas(capability)}
        parameters = tools["propose_setup"]["parameters"]
        self.assertFalse(parameters["additionalProperties"])
        self.assertEqual(parameters["properties"]["cartMass"]["minimum"], 0.15)
        self.assertEqual(parameters["properties"]["cartMass"]["maximum"], 0.45)
        self.assertIn("reset", tools["run_semantic_action"]["parameters"]["properties"]["action"]["enum"])
        self.assertIn("generate_practice", tools)
        self.assertNotIn("search_experiments", tools)

    def test_receipt_resumes_loop_and_practice_uses_run(self):
        self.script([
            {"content": "", "tool_calls": [
                tool_call("propose_setup", {"cartMass": 0.2, "hangerMass": 0.05})]},
            {"content": "", "tool_calls": [tool_call("read_measurements", {}, "r2")]},
            {"content": "", "tool_calls": [tool_call("generate_practice", {"question_count": 2}, "r3")]},
            {"content": "本次加速度为 1.96 m/s²，已生成两道 AI 练习。"},
        ])
        started = self.start()
        lab_runs.record_run(self.db, 1, {
            "experiment_id": CART, "run_id": "run-browser-1", "revision": 2,
            "params": started["action"]["params"], "action_id": started["action"]["id"],
            "result": {},
            "measurements": {"accelerationModel": {"value": 1.96, "unit": "m/s²"}},
        }, ROOT)
        paper = {"title": "本次实验练习", "questions": [{"stem": "a?"}, {"stem": "b?"}]}

        def generate(**kwargs):
            self.assertIn("run-browser-1", kwargs["experiment_context"])
            self.assertIn("1.96", kwargs["experiment_context"])
            return paper

        result = lab_agent_tools.resume_autonomous(
            self.db, 1, started["session_id"], {
                "action_id": started["action"]["id"], "session_revision": started["revision"], "success": True,
                "run_id": "run-browser-1", "revision": 2, "saved": True,
                "measurements": {"accelerationModel": {"value": 1.96}},
            }, ROOT, generate_paper=generate)
        self.assertEqual(result["status"], "completed")
        practice_result = next(item["result"] for item in result["trace"]
                               if item["tool"] == "generate_practice")
        self.assertTrue(practice_result.get("ok"), practice_result)
        practice = practice_result["paper"]
        self.assertTrue(practice["ai_generated"])
        self.assertEqual(practice["run_id"], "run-browser-1")

    def test_failed_receipt_stops_and_cannot_be_replayed(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("run_semantic_action", {"action": "reset"})]},
        ])
        started = self.start()
        failed = lab_agent_tools.resume_autonomous(
            self.db, 1, started["session_id"], {
                "action_id": started["action"]["id"], "session_revision": started["revision"],
                "success": False,
                "error_code": "BRIDGE_TIMEOUT", "error": "超时",
            }, ROOT)
        self.assertEqual(failed["status"], "stopped")
        with self.assertRaises(lab_runs.LabError) as caught:
            lab_agent_tools.resume_autonomous(
                self.db, 1, started["session_id"], {
                    "action_id": started["action"]["id"], "session_revision": started["revision"], "success": True,
                }, ROOT)
        self.assertEqual(caught.exception.code, "AGENT_SESSION_NOT_WAITING")

    def test_session_is_user_scoped_and_stop_is_terminal(self):
        self.script([
            {"content": "", "tool_calls": [tool_call("run_semantic_action", {"action": "reset"})]},
        ])
        started = self.start()
        with self.assertRaises(lab_runs.LabError) as caught:
            lab_agent_tools.get_autonomous(self.db, 2, started["session_id"])
        self.assertEqual(caught.exception.code, "AGENT_SESSION_NOT_FOUND")
        stopped = lab_agent_tools.stop_autonomous(self.db, 1, started["session_id"])
        self.assertEqual(stopped["status"], "cancelled")


if __name__ == "__main__":
    unittest.main()
