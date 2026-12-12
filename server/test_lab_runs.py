"""Capability validation, action confirmation and owned run receipts."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import lab_runs  # noqa: E402
from db import Database  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CART = "physics.student-07-acceleration-force-mass"
BINARY = "physics.solar-system"


class LabRunsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.temp.name) / "lab.db")
        with self.db.connect() as c:
            c.execute("INSERT INTO users(id,username,password_hash,salt,created_at) VALUES(1,'a','x','00','now')")
            c.execute("INSERT INTO users(id,username,password_hash,salt,created_at) VALUES(2,'b','x','00','now')")
            c.execute("INSERT INTO conversations(id,user_id,title,messages_json,created_at,updated_at) "
                      "VALUES(10,1,'对话','[]','now','now')")
        self.cart_params = {
            "stage": "force", "cartMass": 0.2, "hangerMass": 0.05,
            "rampAngle": 0, "n": 5, "seed": 20261205,
        }

    def tearDown(self):
        self.temp.cleanup()

    def propose(self, **overrides):
        payload = {
            "experiment_id": CART, "params": self.cart_params,
            "conversation_id": 10, "client_request_id": "action-request-0001",
            "expected_revision": 0,
        }
        payload.update(overrides)
        return lab_runs.create_action(self.db, 1, payload, ROOT)

    def confirm(self, action):
        return lab_runs.confirm_action(self.db, 1, action["id"], {"confirmed": True})

    def receipt(self, action, **overrides):
        params = dict(self.cart_params)
        payload = {
            "run_id": "run-0001", "action_id": action["id"],
            "experiment_id": CART, "variant_id": "", "revision": 0,
            "session_id": "session-1", "request_id": "request-1",
            "params": params,
            "result": {"accelerationModel": 1.488, "stopReason": "block"},
            "measurements": {"accelerationModel": {"value": 1.488, "unit": "m/s^2"}},
            "provenance": "client_simulation", "status": "succeeded",
        }
        payload.update(overrides)
        return lab_runs.record_run(self.db, 1, payload, ROOT)

    def test_pilot_capabilities_are_discovered(self):
        catalog = lab_runs.capabilities(ROOT)
        self.assertIn(f"{CART}:", catalog)
        self.assertIn(f"{BINARY}:M6", catalog)
        self.assertIn("physics.holo-phys-lab:chaos", catalog)
        self.assertIn("physics.student-01-projectile-motion:", catalog)
        self.assertIn("physics.student-02-ticker-timer:", catalog)
        self.assertEqual(lab_runs.get_capability(ROOT, BINARY, "M6")["run"]["kind"], "calculation")
        # Coverage is rolling: an experiment outside the current checked-in
        # capability catalog must remain closed.  Discover an uncontrolled one
        # instead of pinning a particular page that a batch may have opened.
        catalog = lab_runs.capabilities(ROOT)
        uncontrolled = next((f"physics.student-{number:02d}-" for number in range(26, 43)
                             if not any(key.startswith(f"physics.student-{number:02d}-") for key in catalog)), None)
        if uncontrolled:
            # Use the registry-independent manifest ID directly.
            import json
            manifest = json.loads(next((ROOT / "experiments/physics").glob(
                f"student-{uncontrolled.split('-')[1]}-*/experiment.json")).read_text(encoding="utf-8"))
            with self.assertRaises(lab_runs.LabError) as ctx:
                lab_runs.get_capability(ROOT, manifest["id"], "")
            self.assertEqual(ctx.exception.status, 404)

    def test_semantic_action_args_are_validated_persisted_and_consumed_once(self):
        experiment = "physics.circuit-lab"
        base = {
            "experiment_id": experiment, "params": {}, "expected_revision": 0,
            "action_type": "experiment_action", "semantic_action": "load_sample",
            "client_request_id": "sample-series-0001",
        }
        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.create_action(self.db, 1, base, ROOT)
        self.assertEqual(ctx.exception.code, "MISSING_ACTION_ARGS")

        invalid = {**base, "args": {"kind": "arbitrary", "code": "alert(1)"}}
        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.create_action(self.db, 1, invalid, ROOT)
        self.assertEqual(ctx.exception.code, "UNKNOWN_ACTION_ARGS")
        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.create_action(self.db, 1, {**base, "args": {"kind": "arbitrary"}}, ROOT)
        self.assertEqual(ctx.exception.code, "INVALID_ACTION_ARGS")

        proposed = lab_runs.create_action(self.db, 1, {
            **base, "args": {"kind": "series", "r1": 15},
        }, ROOT)
        self.assertEqual(proposed["args"], {"kind": "series", "r1": 15})
        confirmed = self.confirm(proposed)
        self.assertEqual(confirmed["state"], "confirmed")
        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.record_run(self.db, 1, {
                "run_id": "semantic-as-run-0001", "action_id": proposed["id"],
                "experiment_id": experiment, "variant_id": "", "revision": 0,
                "params": {}, "result": {}, "measurements": {},
                "provenance": "client_simulation", "status": "succeeded",
            }, ROOT)
        self.assertEqual(ctx.exception.code, "SEMANTIC_ACTION_NOT_A_RUN")
        completed = lab_runs.complete_semantic_action(self.db, 1, proposed["id"])
        self.assertEqual(completed["state"], "used")
        self.assertEqual(lab_runs.complete_semantic_action(self.db, 1, proposed["id"])["state"], "used")
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.confirm(proposed)
        self.assertEqual(ctx.exception.code, "ACTION_ALREADY_USED")

    def test_duplicate_legacy_run_action_bindings_are_detached_without_deleting_runs(self):
        with self.db.connect() as connection:
            connection.executescript("""
                DROP INDEX IF EXISTS idx_runs_action_once;
                INSERT INTO experiment_runs(id,user_id,experiment_id,variant_id,contract_version,
                    params_json,result_json,provenance,status,created_at,action_id,revision)
                VALUES('legacy-run-old',1,'physics.circuit-lab','',1,'{}','{}','client_simulation',
                       'succeeded','2026-12-09T00:00:00+00:00','shared-action',0),
                      ('legacy-run-new',1,'physics.circuit-lab','',1,'{}','{}','client_simulation',
                       'succeeded','2026-12-10T00:00:00+00:00','shared-action',1);
            """)
        with self.db.connect() as connection:
            lab_runs.ensure_schema(connection)
        with self.db.connect() as connection:
            self.assertEqual(connection.execute(
                "SELECT COUNT(*) FROM experiment_runs WHERE id IN ('legacy-run-old','legacy-run-new')"
            ).fetchone()[0], 2)
            bindings = dict(connection.execute(
                "SELECT id,action_id FROM experiment_runs WHERE id IN ('legacy-run-old','legacy-run-new')"
            ).fetchall())
            self.assertIsNone(bindings["legacy-run-old"])
            self.assertEqual(bindings["legacy-run-new"], "shared-action")

    def test_cart_units_ranges_stage_and_study_variable_are_enforced(self):
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.propose(params={**self.cart_params, "cartMass": 0.8},
                         client_request_id="too-heavy")
        error = ctx.exception
        self.assertEqual(error.status, 422)
        self.assertEqual(error.details["errors"][0]["code"], "PARAM_OUT_OF_RANGE")
        self.assertFalse(error.details["errors"][0]["clamped"])

        # A new proposal is allowed; the old confirmed action remains bound to
        # its own params and cannot accept a changed receipt.
        changed = self.propose(params={**self.cart_params, "hangerMass": 0.06},
                               client_request_id="control-changed")
        self.assertTrue(changed["id"])
        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.create_action(self.db, 1, {
                "experiment_id": CART,
                "params": {"stage": "balance", "hangerMass": 0.05},
            }, ROOT)
        self.assertEqual(ctx.exception.details["errors"][0]["code"], "BALANCE_HANGER_MASS_CONFLICT")
        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.create_action(self.db, 1, {
                "experiment_id": CART, "params": {"stage": "force", "cartMass": 0.2},
            }, ROOT)
        self.assertEqual(ctx.exception.details["errors"][0]["code"], "MISSING_STUDY_VARIABLE")

    def test_action_idempotency_conflict_confirmation_expiry_and_ownership(self):
        first = self.propose()
        replay = self.propose()
        self.assertEqual(first["id"], replay["id"])
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.propose(params={**self.cart_params, "hangerMass": 0.055})
        self.assertEqual(ctx.exception.code, "REQUEST_ID_CONFLICT")

        with self.assertRaises(lab_runs.LabError) as ctx:
            lab_runs.confirm_action(self.db, 1, first["id"], {})
        self.assertEqual(ctx.exception.code, "CONFIRMATION_REQUIRED")
        with self.assertRaises(lab_runs.LabError):
            lab_runs.get_action(self.db, 2, first["id"])

        confirmed = self.confirm(first)
        self.assertEqual(confirmed["state"], "confirmed")
        self.assertEqual(self.confirm(first)["state"], "confirmed")

        expired = self.propose(client_request_id="expiring-action",
                               params={**self.cart_params, "seed": 20261206})
        with self.db.connect() as c:
            c.execute("UPDATE lab_actions SET expires_at='2000-01-01T00:00:00+00:00' WHERE id=?",
                      (expired["id"],))
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.confirm(expired)
        self.assertEqual(ctx.exception.code, "ACTION_EXPIRED")

    def test_run_requires_confirmation_binds_action_and_replays(self):
        action = self.propose()
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(action)
        self.assertEqual(ctx.exception.code, "ACTION_NOT_CONFIRMED")

        confirmed = self.confirm(action)
        run, replayed = self.receipt(confirmed)
        self.assertFalse(replayed)
        self.assertEqual(run["action_id"], action["id"])
        self.assertEqual(run["authority"], "client_simulation_report")
        replay, replayed = self.receipt(confirmed)
        self.assertTrue(replayed)
        self.assertEqual(replay["id"], run["id"])
        used = lab_runs.get_action(self.db, 1, action["id"])
        self.assertEqual(used["state"], "used")
        self.assertEqual(used["run_id"], run["id"])
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(confirmed, revision=2)
        self.assertEqual(ctx.exception.code, "RUN_ID_CONFLICT")
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(confirmed, run_id="run-second-use")
        self.assertEqual(ctx.exception.code, "ACTION_NOT_CONFIRMED")
        # Same parameters and a new idempotency key after consumption create a
        # fresh proposal; otherwise the panel's second "run" could never save.
        second = self.propose(client_request_id="second-run-request")
        self.assertNotEqual(second["id"], action["id"])
        self.assertEqual(second["state"], "proposed")
        second = self.confirm(second)
        second_run, _ = self.receipt(second, run_id="run-0002")
        self.assertEqual(second_run["action_id"], second["id"])

        fresh = self.confirm(self.propose(
            client_request_id="fresh-action", params={**self.cart_params, "seed": 20261207}
        ))
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(fresh, run_id="run-changed-params",
                         params={**self.cart_params, "cartMass": 0.25})
        self.assertEqual(ctx.exception.code, "ACTION_PARAMS_MISMATCH")

    def test_run_accepts_structured_boolean_and_missing_measurements(self):
        action = self.confirm(self.propose())
        run, _ = self.receipt(action, measurements={
            "countingPoints": {"value": {"count": 6, "timeStepSeconds": 0.1}},
            "segmentsMeters": {"value": [0.0152, 0.0148, None]},
            "steady": {"value": True},
            "stopReason": {"value": None, "reason": "计数点不足"},
        })
        self.assertEqual(run["measurements"]["countingPoints"]["value"]["count"], 6)
        self.assertIsNone(run["measurements"]["segmentsMeters"]["value"][2])

    def test_run_rejects_stale_revision_changed_params_bad_numbers_and_foreign_resources(self):
        action = self.confirm(self.propose())
        # revision 4 is the post-config revision for this action; stale
        # pre-config confirmation is checked at confirm time, not here.
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(action, params={**self.cart_params, "cartMass": 0.25})
        self.assertEqual(ctx.exception.code, "ACTION_PARAMS_MISMATCH")
        with self.assertRaises(lab_runs.LabError):
            self.receipt(action, measurements={"a": {"value": float("nan")}})
        with self.assertRaises(lab_runs.LabError):
            self.receipt(action, conversation_id=10, turn_id="missing-turn")

        binary = lab_runs.create_action(self.db, 1, {
            "experiment_id": BINARY, "variant_id": "M6",
            "params": {"m1": 1.5, "m2": 1.0, "distance": 1.2},
            "client_request_id": "binary-action-1", "expected_revision": 0,
        }, ROOT)
        binary = self.confirm(binary)
        run, _ = self.receipt(
            binary, run_id="binary-run-1", action_id=binary["id"],
            experiment_id=BINARY, variant_id="M6",
            params={"m1": 1.5, "m2": 1.0, "distance": 1.2},
            result={"radius1": 0.48, "radius2": 0.72},
            measurements={"radius1": {"value": 0.48, "unit": "au"},
                           "radius2": {"value": 0.72, "unit": "au"}},
        )
        self.assertEqual(run["measurements"]["radius1"]["value"], 0.48)
        with self.assertRaises(lab_runs.LabError):
            lab_runs.get_run(self.db, 2, run["id"])

    def test_confirmed_action_is_not_reused_and_missing_request_id_is_null(self):
        first = self.propose()
        self.confirm(first)
        second = self.propose(client_request_id="fresh-after-confirm")
        self.assertNotEqual(second["id"], first["id"])
        self.assertEqual(second["state"], "proposed")

        with self.db.connect() as c:
            c.execute("UPDATE lab_actions SET client_request_id='' WHERE id=?", (second["id"],))
        omitted_one = lab_runs.create_action(self.db, 1, {
            "experiment_id": CART, "params": self.cart_params,
            "client_request_id": "",
        }, ROOT)
        omitted_two = lab_runs.create_action(self.db, 1, {
            "experiment_id": CART, "params": {**self.cart_params, "seed": 20261208},
        }, ROOT)
        self.assertNotEqual(omitted_one["id"], omitted_two["id"])
        with self.db.connect() as c:
            blanks = c.execute("SELECT COUNT(*) FROM lab_actions WHERE client_request_id=''").fetchone()[0]
            nulls = c.execute("SELECT COUNT(*) FROM lab_actions WHERE client_request_id IS NULL").fetchone()[0]
        self.assertEqual(blanks, 0)
        self.assertGreaterEqual(nulls, 2)

    def test_expired_same_body_action_is_not_reused_by_a_new_request(self):
        expired = self.propose(client_request_id="expiring-same-body")
        with self.db.connect() as c:
            c.execute("UPDATE lab_actions SET expires_at='2000-01-01T00:00:00+00:00' WHERE id=?",
                      (expired["id"],))
        fresh = self.propose(client_request_id="fresh-after-expiry")
        self.assertNotEqual(fresh["id"], expired["id"])
        self.assertEqual(fresh["state"], "proposed")
        # Exact request-ID replay still returns the original resource, even
        # after expiry, so clients can query the authoritative terminal state.
        replay = self.propose(client_request_id="expiring-same-body")
        self.assertEqual(replay["id"], expired["id"])

    def test_action_context_cannot_be_rebound_and_concurrent_use_is_single(self):
        action = self.confirm(self.propose())
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(action, conversation_id=11, turn_id="other-turn")
        # Conversation 11 does not exist: ownership is checked after binding
        # validation, but either way the receipt is refused and not inserted.
        self.assertIn(ctx.exception.code, {"ACTION_CONTEXT_MISMATCH", "CONVERSATION_NOT_FOUND"})
        with self.db.connect() as c:
            c.execute("INSERT INTO conversations(id,user_id,title,messages_json,created_at,updated_at) "
                      "VALUES(11,1,'另一对话','[]','now','now')")
        with self.assertRaises(lab_runs.LabError) as ctx:
            self.receipt(action, conversation_id=11)
        self.assertEqual(ctx.exception.code, "ACTION_CONTEXT_MISMATCH")

        import concurrent.futures

        def submit(index):
            try:
                run, _ = self.receipt(action, run_id=f"parallel-run-{index}")
                return ("ok", run["id"])
            except lab_runs.LabError as error:
                return (error.code, None)

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(submit, (1, 2)))
        self.assertEqual(sum(1 for status, _ in outcomes if status == "ok"), 1, outcomes)
        self.assertEqual(sum(1 for status, _ in outcomes if status == "ACTION_NOT_CONFIRMED"), 1, outcomes)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM experiment_runs WHERE action_id=?",
                                       (action["id"],)).fetchone()[0], 1)

    def test_request_key_migration_avoids_existing_replacement_collision(self):
        import lab_runs as module
        with self.db.connect() as c:
            c.execute("DROP INDEX IF EXISTS idx_lab_actions_user_request")
            for action_id, created in (("olddup", "2026-01-01"), ("newdup", "2026-01-02"),
                                       ("dup-request-olddup", "2026-01-03")):
                c.execute(
                    """INSERT INTO lab_actions(id,user_id,conversation_id,experiment_id,variant_id,
                           action_type,params_json,request_fingerprint,state,expires_at,created_at,updated_at,
                           client_request_id)
                       VALUES(?,1,10,?,'','configure_and_run','{}','f','proposed',
                           '2999-01-01T00:00:00+00:00',?,?,'dup-request')""",
                    (action_id, CART, created, created),
                )
            # The third row is the pre-existing replacement key; give it its
            # own request id so only olddup/newdup are duplicates.
            c.execute("UPDATE lab_actions SET client_request_id='occupied' WHERE id='dup-request-olddup'")
            c.execute("UPDATE lab_actions SET client_request_id='dup-request' WHERE id='olddup'")
            c.execute("UPDATE lab_actions SET client_request_id='dup-request' WHERE id='newdup'")
        with self.db.connect() as c:
            module.ensure_schema(c)
            ids = {row[0] for row in c.execute("SELECT id FROM lab_actions")}
            keys = [row[0] for row in c.execute("SELECT client_request_id FROM lab_actions ORDER BY id")]
        self.assertEqual(len(ids), 3)
        self.assertEqual(len([key for key in keys if key == 'dup-request']), 1)
        self.assertEqual(len([key for key in keys if key and key.startswith('dup-request-olddup')]), 1)

    def test_legacy_run_table_is_upgraded_without_deleting_rows(self):
        with self.db.connect() as c:
            c.execute("INSERT INTO experiment_runs(id,user_id,experiment_id,contract_version,"
                      "params_json,result_json,provenance,status,created_at) "
                      "VALUES('old-run',1,?,1,'{}','{}','client_simulation','succeeded','now')", (CART,))
        with self.db.connect() as c:
            lab_runs.ensure_schema(c)
            count = c.execute("SELECT COUNT(1) FROM experiment_runs WHERE id='old-run'").fetchone()[0]
        self.assertEqual(count, 1)


if __name__ == "__main__":
    unittest.main()
