"""Unit tests for read-only capability discovery and setup validation."""

from __future__ import annotations

import copy
import math
import sys
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import capabilities as cap  # noqa: E402

CART_ID = "physics.student-07-acceleration-force-mass"
SOLAR_ID = "physics.solar-system"
M6 = "M6"


class CapabilityTestCase(unittest.TestCase):
    def assert_capability_error(self, code: str, field: str | None = None, status: int = 422):
        context = self.assertRaises(cap.CapabilityError)
        return context, code, field, status

    def expect_error(
        self,
        code: str,
        field: str | None = None,
        *,
        status: int = 422,
        experiment_id: str = CART_ID,
        variant_id: str = "",
        params=None,
        expected_revision=None,
    ) -> cap.CapabilityError:
        with self.assertRaises(cap.CapabilityError) as caught:
            cap.validate_setup(
                experiment_id,
                variant_id,
                params,
                expected_revision=expected_revision,
            )
        error = caught.exception
        self.assertEqual(error.status, status, error.as_dict())
        self.assertEqual(error.code, code, error.as_dict())
        if field is not None:
            self.assertEqual(error.details.get("field"), field, error.as_dict())
        return error


class RegistryDiscoveryTests(CapabilityTestCase):
    def test_controllable_parents_and_m6_variant(self):
        entries, _registry_revision = cap._load_registry()
        controlled = [entry for entry in entries
                      if entry.get("capability") is not None or entry.get("capabilities")]
        controlled_ids = {entry["id"] for entry in controlled}
        self.assertIn(CART_ID, controlled_ids)
        self.assertIn(SOLAR_ID, controlled_ids)
        self.assertIn("physics.student-01-projectile-motion", controlled_ids)
        self.assertIn("physics.student-02-ticker-timer", controlled_ids)

        solar = next(entry for entry in entries if entry["id"] == SOLAR_ID)
        self.assertIn(M6, solar["variants"])
        m6 = next(item for item in solar["capabilities"] if item.get("variantId") == M6)
        self.assertEqual(m6["parameters"]["distance"]["unit"], "au")

        cart = next(entry for entry in entries if entry["id"] == CART_ID)
        self.assertNotIn("variantId", cart["capability"])
        self.assertEqual(cart["capability"]["parameters"]["cartMass"]["unit"], "kg")
        self.assertEqual(cart["capability"]["parameters"]["rampAngle"]["unit"], "degree")

    def test_list_and_get_only_expose_verified_capabilities(self):
        capabilities = cap.list_capabilities()
        self.assertGreaterEqual(len(capabilities), 4)
        self.assertTrue({CART_ID, SOLAR_ID}.issubset({item["experimentId"] for item in capabilities}))
        for item in capabilities:
            self.assertEqual(item["contractVersion"], 1)
            self.assertEqual(item["protocolVersion"], 1)
            self.assertEqual(item["actions"], ["configure", "run", "getMeasurements"])
            self.assertRegex(item["revision"], r"^[0-9a-f]{64}$")

        m6 = cap.get_capability(SOLAR_ID, M6)
        self.assertEqual(m6["variantId"], M6)
        self.assertIn("radiusRatio", m6["measurements"])
        self.assertEqual(m6["measurements"]["period"]["unit"], "s")
        self.assertFalse(m6["measurements"]["period"]["nullable"])

        # Returned documents are copies; callers cannot mutate the cache.
        m6["parameters"]["m1"]["default"] = 999
        m6_again = cap.get_capability(SOLAR_ID, M6)
        self.assertEqual(m6_again["parameters"]["m1"]["default"], 1.5)

    def test_unknown_experiment_variant_and_uncontrolled_parent(self):
        error = self.expect_error(
            "EXPERIMENT_NOT_FOUND", status=404,
            experiment_id="physics.not-registered", params={},
        )
        self.assertEqual(error.details["experimentId"], "physics.not-registered")

        self.expect_error(
            "VARIANT_NOT_FOUND", status=404,
            experiment_id=SOLAR_ID, variant_id="X7", params={},
        )
        self.expect_error(
            "VARIANT_NOT_FOUND", status=404,
            experiment_id=SOLAR_ID, variant_id="", params={},
        )
        entries, _ = cap._load_registry()
        uncontrolled = next((entry["id"] for entry in entries
                             if entry["id"].startswith("physics.student-")
                             and not entry.get("capability") and not entry.get("capabilities")), None)
        if uncontrolled:
            self.expect_error(
                "CAPABILITY_NOT_FOUND", status=404,
                experiment_id=uncontrolled, params={},
            )


class CartSetupValidationTests(CapabilityTestCase):
    def test_defaults_and_complete_normalized_setup(self):
        original = {"hangerMass": 0.05}
        snapshot = copy.deepcopy(original)
        result = cap.validate_setup(CART_ID, "", original)

        self.assertEqual(original, snapshot, "validate_setup 不得修改输入")
        self.assertTrue(result["ok"])
        self.assertEqual(result["experimentId"], CART_ID)
        self.assertEqual(result["variantId"], "")
        self.assertEqual(result["contractVersion"], 1)
        self.assertEqual(result["protocolVersion"], 1)
        self.assertEqual(result["params"], {
            "stage": "force",
            "cartMass": 0.2,
            "hangerMass": 0.05,
            "rampAngle": 0,
            "frictionCoefficient": 0.05,
            "tapeResistance": 0.02,
            "n": 5,
            "seed": 20261205,
            "readMode": "seg",
            "measurementMode": "read",
        })

        # The study variable must be explicit even though it has a UI default.
        self.expect_error("MISSING_STUDY_VARIABLE", "hangerMass", params={"stage": "force"})
        self.expect_error(
            "MISSING_STUDY_VARIABLE", "cartMass",
            params={"stage": "mass", "hangerMass": 0.05},
        )

        balance = cap.validate_setup(CART_ID, "", {"stage": "balance"})
        self.assertEqual(balance["params"]["hangerMass"], 0)
        self.expect_error(
            "BALANCE_HANGER_MASS_CONFLICT", "hangerMass",
            params={"stage": "balance", "hangerMass": 0.05},
        )

    def test_cart_mass_0_8kg_is_out_of_range_not_clamped(self):
        error = self.expect_error(
            "CART_MASS_OUT_OF_RANGE", "cartMass",
            params={"hangerMass": 0.05, "cartMass": 0.8},
        )
        self.assertEqual(error.details["received"], 0.8)
        self.assertEqual(error.details["min"], 0.15)
        self.assertEqual(error.details["max"], 0.45)
        self.assertEqual(error.details["unit"], "kg")
        self.assertFalse(error.details["clamped"])

    def test_step_type_finite_number_and_unknown_parameter(self):
        error = self.expect_error(
            "CART_MASS_STEP_MISMATCH", "cartMass",
            params={"hangerMass": 0.05, "cartMass": 0.23},
        )
        self.assertEqual(error.details["nearestValid"], 0.25)

        self.expect_error(
            "INVALID_NUMBER", "cartMass",
            params={"hangerMass": 0.05, "cartMass": "0.2"},
        )
        self.expect_error(
            "NON_FINITE_NUMBER", "cartMass",
            params={"hangerMass": 0.05, "cartMass": math.nan},
        )
        self.expect_error(
            "UNKNOWN_PARAMETER", "friction",
            params={"hangerMass": 0.05, "friction": 0.05},
        )
        self.expect_error(
            "INVALID_COUNT_INTERVAL", "n",
            params={"hangerMass": 0.05, "n": 3},
        )
        self.expect_error(
            "ADVANCED_PARAMETER_LOCKED", "frictionCoefficient",
            params={"hangerMass": 0.05, "frictionCoefficient": 0.08},
        )

    def test_grams_require_explicit_conversion_to_kg(self):
        error = self.expect_error(
            "MASS_UNIT_MUST_BE_KG", "cartMass",
            params={"hangerMass": 0.05, "cartMassG": 200},
        )
        self.assertEqual(error.details["receivedField"], "cartMassG")
        self.assertEqual(error.details["conversion"], "kg = g / 1000")

        # Explicit units are checked, never silently converted.
        error = self.expect_error(
            "UNKNOWN_UNIT", "hangerMass",
            params={"hangerMass": 50, "hangerMassUnit": "g"},
        )
        self.assertEqual(error.details["expected"], "kg")
        self.assertFalse(error.details["implicitConversion"])

        explicit_kg = cap.validate_setup(CART_ID, "", {
            "hangerMass": 0.05,
            "hangerMassUnit": "kg",
            "cartMass": 0.2,
            "cartMassUnit": "kg",
        })
        self.assertEqual(explicit_kg["params"]["hangerMass"], 0.05)
        self.assertEqual(explicit_kg["params"]["cartMass"], 0.2)

    def test_aliases_map_to_canonical_fields(self):
        result = cap.validate_setup(CART_ID, "", {
            "stage": "force",
            "m": 0.2,
            "mPrime": 0.05,
            "theta": 0,
            "n": 5,
            "mode": "ideal",
        })
        self.assertEqual(result["params"]["cartMass"], 0.2)
        self.assertEqual(result["params"]["hangerMass"], 0.05)
        self.assertEqual(result["params"]["rampAngle"], 0)
        self.assertEqual(result["params"]["measurementMode"], "ideal")


class BinaryM6SetupValidationTests(CapabilityTestCase):
    base = {"m1": 1.5, "m2": 1.0, "distance": 1.2}

    def validate(self, params, **kwargs):
        return cap.validate_setup(SOLAR_ID, M6, params, **kwargs)

    def test_standard_setup_and_d_alias(self):
        result = self.validate(copy.deepcopy(self.base))
        self.assertEqual(result["params"], self.base)
        self.assertEqual(result["variantId"], M6)
        self.assertTrue(result["protocolVersion"] == 1)

        aliased = self.validate({"m1": 1.5, "m2": 1.0, "d": 1.2})
        self.assertEqual(aliased["params"]["distance"], 1.2)

        explicit_units = self.validate({
            "m1": {"value": 1.5, "unit": "solar_mass"},
            "m2": 1.0,
            "distance": 1.2,
            "distanceUnit": "au",
        })
        self.assertEqual(explicit_units["params"], self.base)

    def test_distance_and_d_together_are_ambiguous_even_if_equal(self):
        error = self.expect_error(
            "AMBIGUOUS_DISTANCE", "distance",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "d": 1.2},
        )
        self.assertEqual(set(error.details["fields"]), {"distance", "d"})

    def test_radius_is_not_center_separation(self):
        error = self.expect_error(
            "AMBIGUOUS_DISTANCE", "distance",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={"m1": 1.5, "m2": 1.0, "r1": 0.48},
        )
        self.assertEqual(error.details["suppliedField"], "r1")

        self.expect_error(
            "AMBIGUOUS_DISTANCE", "distance",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "r1": 0.48},
        )
        self.expect_error(
            "AMBIGUOUS_DISTANCE", "distance",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "distanceKind": "radius1"},
        )

    def test_m6_range_step_units_unknowns_and_required_fields(self):
        self.expect_error(
            "OUT_OF_RANGE", "m1",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "m1": 3.05},
        )
        self.expect_error(
            "STEP_MISMATCH", "distance",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "distance": 1.22},
        )
        self.expect_error(
            "UNKNOWN_UNIT", "distance",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "distanceUnit": "km"},
        )
        self.expect_error(
            "UNKNOWN_PARAMETER", "semiMajorAxis",
            experiment_id=SOLAR_ID, variant_id=M6,
            params={**self.base, "semiMajorAxis": 1.2},
        )
        missing = dict(self.base)
        del missing["distance"]
        self.expect_error(
            "MISSING_PARAMETER", "distance",
            experiment_id=SOLAR_ID, variant_id=M6, params=missing,
        )

    def test_expected_revision_match_and_stale_conflict(self):
        current = cap.get_capability(SOLAR_ID, M6)["revision"]
        result = self.validate(self.base, expected_revision=current)
        self.assertEqual(result["revision"], current)

        error = self.expect_error(
            "STALE_STATE", status=409,
            experiment_id=SOLAR_ID, variant_id=M6,
            params=self.base, expected_revision="0" * 64,
        )
        self.assertEqual(error.details["actualRevision"], current)
        self.assertEqual(error.details["expectedRevision"], "0" * 64)


if __name__ == "__main__":
    unittest.main()
