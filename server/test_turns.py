"""Append-only turn, idempotency and migration tests with deterministic AI."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import turns
from db import Database
from migrations import migrate


class TurnStoreTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.temp.name) / "turns.db")
        with self.db.connect() as c:
            c.execute(
                "INSERT INTO users(id,username,password_hash,salt,created_at) VALUES(1,'a','x','00','now')"
            )
            c.execute(
                "INSERT INTO users(id,username,password_hash,salt,created_at) VALUES(2,'b','x','00','now')"
            )
            c.execute(
                "INSERT INTO conversations(id,user_id,title,messages_json,created_at,updated_at) "
                "VALUES(10,1,'新对话','[]','2026-12-09T00:00:00+00:00','2026-12-09T00:00:00+00:00')"
            )

    def tearDown(self):
        self.temp.cleanup()

    def submit(self, request_id="request-0001", message="为什么要控制变量？", user=1, cid=10):
        return turns.submit_turn(
            self.db, user, cid,
            {"message": message, "client_request_id": request_id,
             "experiment_id": "physics.student-07-acceleration-force-mass"},
            lambda text, history, exp: {"answer": "先保持小车质量不变。", "sources": [{"id": exp}]},
        )

    def test_submit_appends_one_pair_and_replay_is_idempotent(self):
        turn, replayed = self.submit()
        self.assertFalse(replayed)
        self.assertEqual(turn["state"], "completed")
        again, replayed = self.submit()
        self.assertTrue(replayed)
        self.assertEqual(again["id"], turn["id"])
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM conversation_messages").fetchone()[0], 2)
            row = c.execute("SELECT turn_mode,title FROM conversations WHERE id=10").fetchone()
            self.assertEqual(row["turn_mode"], 1)
            self.assertTrue(row["title"].startswith("为什么"))

    def test_same_request_id_different_body_conflicts(self):
        self.submit()
        with self.assertRaises(turns.TurnError) as ctx:
            self.submit(message="另一个问题")
        self.assertEqual(ctx.exception.status, 409)
        self.assertEqual(ctx.exception.code, "REQUEST_ID_CONFLICT")

    def test_experiment_variant_and_revision_reach_controlled_answer(self):
        captured = {}

        def answer(_text, _history, experiment_id, context):
            captured.update({"experiment_id": experiment_id, **context})
            return {"answer": "已生成方案", "sources": [], "action": None}

        data = {
            "message": "把半长轴设为 1.2", "client_request_id": "variant-context-0001",
            "experiment_id": "physics.solar-system", "variant_id": "M1",
            "expected_revision": 3,
        }
        turn, replayed = turns.submit_turn(self.db, 1, 10, data, answer)
        self.assertFalse(replayed)
        self.assertEqual(turn["variant_id"], "M1")
        self.assertEqual(captured["experiment_id"], "physics.solar-system")
        self.assertEqual(captured["variant_id"], "M1")
        self.assertEqual(captured["expected_revision"], 3)
        changed = {**data, "expected_revision": 4}
        with self.assertRaises(turns.TurnError) as ctx:
            turns.submit_turn(self.db, 1, 10, changed, answer)
        self.assertEqual(ctx.exception.code, "REQUEST_ID_CONFLICT")

    def test_other_user_and_other_conversation_are_invisible(self):
        with self.assertRaises(turns.TurnError) as ctx:
            self.submit(user=2)
        self.assertEqual(ctx.exception.status, 404)
        turn, _ = self.submit()
        self.assertEqual(turns.get_turn(self.db, 1, turn["id"])["id"], turn["id"])
        with self.assertRaises(turns.TurnError) as ctx:
            turns.get_turn(self.db, 2, turn["id"])
        self.assertEqual(ctx.exception.status, 404)

    def test_failed_turn_can_retry_and_does_not_duplicate_student_message(self):
        def fail(*_args):
            raise RuntimeError("mock upstream unavailable")

        turn, _ = turns.submit_turn(
            self.db, 1, 10,
            {"message": "测试失败重试", "client_request_id": "retry-0001"}, fail,
        )
        self.assertEqual(turn["state"], "failed")
        with self.db.connect() as c:
            count = c.execute("SELECT COUNT(*) FROM conversation_messages WHERE role='user'").fetchone()[0]
        self.assertEqual(count, 1)
        retried = turns.retry_turn(
            self.db, 1, turn["id"],
            lambda *_args: {"answer": "恢复后的回答", "sources": []},
        )
        self.assertEqual(retried["state"], "completed")
        self.assertEqual(retried["attempts"], 2)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM conversation_messages").fetchone()[0], 2)

    def test_active_turn_blocks_second_request(self):
        # Simulate a crashed/stale pending turn; a second distinct request must
        # not interleave messages.  Recovery of stale turns is covered by the
        # explicit retry path.
        with self.db.connect() as c:
            c.execute(
                """INSERT INTO agent_turns(id,conversation_id,client_request_id,request_fingerprint,
                       state,attempts,created_at,updated_at)
                   VALUES('stale',10,'stale-request','x','running',1,'now','now')"""
            )
        with self.assertRaises(turns.TurnError) as ctx:
            self.submit(request_id="request-0002")
        self.assertEqual(ctx.exception.code, "TURN_IN_PROGRESS")

    def test_interrupted_turns_become_retryable_and_block_until_recovered(self):
        with self.db.connect() as c:
            c.execute(
                """INSERT INTO agent_turns(id,conversation_id,client_request_id,request_fingerprint,
                       state,attempts,created_at,updated_at)
                   VALUES('interrupted',10,'interrupted-request','x','running',1,'now','now')"""
            )
        with self.assertRaises(turns.TurnError) as ctx:
            self.submit(request_id="request-after-crash")
        self.assertEqual(ctx.exception.code, "TURN_IN_PROGRESS")

        self.assertEqual(turns.recover_interrupted_turns(self.db), 1)
        recovered = turns.get_turn(self.db, 1, "interrupted")
        self.assertEqual(recovered["state"], "timeout")
        self.assertEqual(recovered["error_code"], "TURN_INTERRUPTED")
        retried = turns.retry_turn(
            self.db, 1, "interrupted",
            lambda *_args: {"answer": "恢复后的回答", "sources": []},
        )
        self.assertEqual(retried["state"], "completed")
        self.assertEqual(retried["attempts"], 2)
        # Recovery is intentionally only a process-start action.  A second
        # call must not fail completed turns or create duplicate messages.
        self.assertEqual(turns.recover_interrupted_turns(self.db), 0)

    def test_concurrent_retry_claims_turn_once(self):
        turn, _ = turns.submit_turn(
            self.db, 1, 10,
            {"message": "失败后重试", "client_request_id": "concurrent-retry-1"},
            lambda *_args: (_ for _ in ()).throw(RuntimeError("offline")),
        )
        import concurrent.futures
        calls = []

        def answer(*_args):
            calls.append(1)
            return {"answer": "只执行一次", "sources": []}

        def retry():
            try:
                result = turns.retry_turn(self.db, 1, turn["id"], answer)
                return result["state"]
            except turns.TurnError as error:
                return error.code

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(lambda _: retry(), (1, 2)))
        self.assertEqual(outcomes.count("completed"), 1, outcomes)
        self.assertEqual(outcomes.count("TURN_NOT_RETRYABLE"), 1, outcomes)
        self.assertEqual(len(calls), 1)

    def test_retry_while_another_turn_is_active_keeps_failed_state(self):
        failed, _ = turns.submit_turn(
            self.db, 1, 10,
            {"message": "先失败的一轮", "client_request_id": "failed-before-active"},
            lambda *_args: (_ for _ in ()).throw(RuntimeError("offline")),
        )
        with self.db.connect() as c:
            c.execute(
                """INSERT INTO agent_turns(id,conversation_id,client_request_id,request_fingerprint,
                       state,attempts,created_at,updated_at)
                   VALUES('other-active',10,'other-active-request','x','running',1,'now','now')"""
            )
        with self.assertRaises(turns.TurnError) as ctx:
            turns.retry_turn(
                self.db, 1, failed["id"],
                lambda *_args: {"answer": "不应执行", "sources": []},
            )
        self.assertEqual(ctx.exception.code, "TURN_IN_PROGRESS")
        persisted = turns.get_turn(self.db, 1, failed["id"])
        self.assertEqual(persisted["state"], "failed")
        self.assertEqual(persisted["attempts"], 1)

    def test_superseded_failed_turn_cannot_append_late_answer(self):
        first, _ = turns.submit_turn(
            self.db, 1, 10,
            {"message": "第一轮失败", "client_request_id": "first-failed-turn"},
            lambda *_args: (_ for _ in ()).throw(RuntimeError("offline")),
        )
        second, _ = self.submit(request_id="second-completed-turn", message="第二轮成功")
        with self.assertRaises(turns.TurnError) as ctx:
            turns.retry_turn(self.db, 1, first["id"], lambda *_args: {"answer": "迟到回答", "sources": []})
        self.assertEqual(ctx.exception.code, "TURN_SUPERSEDED")
        unchanged = turns.get_turn(self.db, 1, first["id"])
        self.assertEqual(unchanged["state"], "failed")
        self.assertEqual(unchanged["attempts"], 1)
        with self.db.connect() as c:
            roles = [r[0] for r in c.execute("SELECT role FROM conversation_messages ORDER BY seq")]
        self.assertEqual(roles, ["user", "user", "assistant"])
        # Missing message IDs on later rows must not bypass ordering.
        with self.db.connect() as c:
            c.execute("UPDATE agent_turns SET user_message_id=NULL WHERE id=?", (second["id"],))
        with self.assertRaises(turns.TurnError) as ctx:
            turns.retry_turn(self.db, 1, first["id"], lambda *_args: {"answer": "另一迟到回答", "sources": []})
        self.assertEqual(ctx.exception.code, "TURN_SUPERSEDED")
        # The newest failed turn remains retryable.
        with self.db.connect() as c:
            c.execute("UPDATE agent_turns SET state='failed' WHERE id=?", (second["id"],))
        retried = turns.retry_turn(self.db, 1, second["id"], lambda *_args: {"answer": "最新轮恢复", "sources": []})
        self.assertEqual(retried["state"], "completed")

    def test_legacy_import_is_repeatable_and_preserves_sources(self):
        old = [
            {"role": "user", "content": "旧问题"},
            {"role": "assistant", "content": "旧回答", "sources": [{"id": "old"}]},
        ]
        with self.db.connect() as c:
            c.execute(
                "INSERT INTO conversations(id,user_id,title,messages_json,created_at,updated_at) "
                "VALUES(11,1,'旧对话',?,'now','now')",
                (json.dumps(old, ensure_ascii=False),),
            )
            c.execute("DELETE FROM schema_migrations WHERE version=1")
            migrate(c)
            c.execute("DELETE FROM schema_migrations WHERE version=1")
            migrate(c)
        with self.db.connect() as c:
            rows = c.execute(
                "SELECT content_json FROM conversation_messages WHERE conversation_id=11 ORDER BY seq"
            ).fetchall()
        self.assertEqual(len(rows), 2)
        self.assertEqual(json.loads(rows[1]["content_json"])["sources"][0]["id"], "old")
        with self.db.connect() as c:
            row = c.execute("SELECT * FROM conversations WHERE id=11").fetchone()
        self.assertEqual(turns.conversation_messages(self.db, row), old)

    def test_new_turn_on_legacy_conversation_syncs_before_append(self):
        old = [{"role": "user", "content": "旧问题"}, {"role": "assistant", "content": "旧回答"}]
        with self.db.connect() as c:
            c.execute(
                "UPDATE conversations SET messages_json=? WHERE id=10",
                (json.dumps(old, ensure_ascii=False),),
            )
        turn, _ = self.submit()
        self.assertEqual(turn["state"], "completed")
        with self.db.connect() as c:
            rows = c.execute(
                "SELECT role,content_json FROM conversation_messages WHERE conversation_id=10 ORDER BY seq"
            ).fetchall()
        self.assertEqual([r["role"] for r in rows], ["user", "assistant", "user", "assistant"])


if __name__ == "__main__":
    unittest.main()
