import tempfile
import unittest
from pathlib import Path

import learning_progress as lp
from db import Database


class ProgressEventTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.temp.name) / "progress.db")
        with self.db.connect() as c:
            c.execute("INSERT INTO users(id,username,password_hash,salt,created_at) VALUES(1,'a','x','00','now')")

    def tearDown(self):
        self.temp.cleanup()

    def event(self, event_id, kind, variant=""):
        return {
            "client_event_id": event_id,
            "experiment_id": "physics.solar-system",
            "variant_id": variant,
            "kind": kind,
            "evidence_id": f"evidence-{event_id}",
        }

    def test_visited_run_complete_reset_and_replay(self):
        item, replay = lp.record_event(self.db, 1, self.event("visit-0001", "visited", "M6"))
        self.assertFalse(replay)
        self.assertEqual(item["status"], "visited")
        lp.record_event(self.db, 1, self.event("run-00001", "run_succeeded", "M6"))
        lp.record_event(self.db, 1, self.event("run-00002", "run_succeeded", "M6"))
        item, _ = lp.record_event(self.db, 1, self.event("complete-001", "completion_confirmed", "M6"))
        self.assertEqual(item["status"], "completed")
        item, _ = lp.record_event(self.db, 1, self.event("visit-0002", "visited", "M6"))
        self.assertEqual(item["status"], "completed")
        item, replay = lp.record_event(self.db, 1, self.event("run-00001", "run_succeeded", "M6"))
        self.assertTrue(replay)
        self.assertEqual(item["run_count"], 2)
        item, _ = lp.record_event(self.db, 1, self.event("reset-0001", "completion_reset", "M6"))
        self.assertEqual(item["status"], "run_succeeded")
        self.assertEqual(item["run_count"], 2)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM progress_events").fetchone()[0], 6)

    def test_merge_is_idempotent_and_separates_variants(self):
        events = [self.event("visit-0010", "visited", "M6"), self.event("visit-0011", "visited", "M1")]
        result = lp.merge_events(self.db, 1, events)
        self.assertEqual(result["accepted"], 2)
        result = lp.merge_events(self.db, 1, events)
        self.assertEqual(result["accepted"], 0)
        self.assertEqual(result["replayed"], 2)
        self.assertEqual(len(result["items"]), 2)

    def test_invalid_kind_and_event_id(self):
        with self.assertRaises(lp.ProgressError):
            lp.record_event(self.db, 1, self.event("x", "visited"))
        with self.assertRaises(lp.ProgressError):
            lp.record_event(self.db, 1, self.event("bad-id-01", "not-a-kind"))


if __name__ == "__main__":
    unittest.main()
