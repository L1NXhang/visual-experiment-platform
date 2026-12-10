import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import json
import lab_runs
from db import Database


CAPABILITY = {
    "experimentId": "physics.structured-fixture",
    "contractVersion": 1,
    "protocolVersion": 1,
    "parameters": {
        "enabled": {"type": "boolean", "default": True},
        "document": {
            "type": "object", "requiredKeys": ["version", "components"],
            "additionalProperties": False,
            "properties": {"version": {}, "components": {}, "edges": {}},
            "maxProperties": 5,
        },
        "nodes": {"type": "array", "maxItems": 4, "minItems": 1},
    },
    "allowedActionTypes": ["configure_and_run", "reset", "apply_document"],
    "semanticActions": {"reset": {}, "load_document": {}},
}


class StructuredParamsTest(unittest.TestCase):
    def validate(self, params):
        return lab_runs.validate_params(CAPABILITY, params, apply_defaults=True)

    def test_boolean_object_array_and_defaults(self):
        value = self.validate({
            "document": {"version": 1, "components": [{"id": "b1"}], "edges": []},
            "nodes": ["n1"],
        })
        self.assertIs(value["enabled"], True)
        self.assertEqual(value["document"]["components"][0]["id"], "b1")

    def test_invalid_shapes_and_limits_are_rejected(self):
        cases = [
            ({"enabled": "true"}, "INVALID_TYPE"),
            ({"nodes": []}, "TOO_FEW_ITEMS"),
            ({"nodes": ["1", "2", "3", "4", "5"]}, "TOO_MANY_ITEMS"),
            ({"document": {"version": 1}}, "MISSING_DOCUMENT_KEYS"),
            ({"document": {"version": 1, "components": [], "script": "evil"}}, "UNKNOWN_DOCUMENT_KEYS"),
            ({"document": []}, "INVALID_TYPE"),
        ]
        for params, code in cases:
            with self.subTest(code=code, params=params):
                with self.assertRaises(lab_runs.LabError) as ctx:
                    self.validate(params)
                self.assertEqual(ctx.exception.details["errors"][0]["code"], code)

    def test_semantic_action_must_be_declared(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            directory = root / "experiments/physics/structured-fixture"
            directory.mkdir(parents=True)
            (directory / "experiment.json").write_text(
                '{"id":"physics.structured-fixture","capabilities":"cap.json"}', encoding="utf-8")
            (directory / "cap.json").write_text(json.dumps(CAPABILITY), encoding="utf-8")
            self.assertEqual(lab_runs.get_capability(root, "physics.structured-fixture")["experimentId"],
                             "physics.structured-fixture")

            db = Database(root / "fixture.db")
            with db.connect() as connection:
                connection.execute("INSERT INTO users(id,username,password_hash,salt,created_at) "
                                   "VALUES(1,'fixture','x','00','now')")
            payload = {
                "experiment_id": "physics.structured-fixture",
                "action_type": "reset", "semantic_action": "reset",
                "params": {}, "client_request_id": "reset-request-1",
            }
            action = lab_runs.create_action(db, 1, payload, root)
            self.assertEqual(action["semantic_action"], "reset")
            with self.assertRaises(lab_runs.LabError) as ctx:
                lab_runs.create_action(db, 1, {
                    **payload, "semantic_action": "arbitrary_js",
                    "client_request_id": "bad-action-1",
                }, root)
            self.assertEqual(ctx.exception.code, "ACTION_NOT_ALLOWED")
            confirmed = lab_runs.confirm_action(db, 1, action["id"], {"confirmed": True})
            self.assertEqual(confirmed["state"], "confirmed")


if __name__ == "__main__":
    unittest.main()
