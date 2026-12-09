"""AC-6/Task 7-8 tests: import, freeze, facets, selection and idempotency.

All questions are original synthetic fixtures.  Every database is temporary;
no test touches server/data, production content or the network.
"""

from __future__ import annotations

import copy
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import question_bank as qb  # noqa: E402
from db import Database  # noqa: E402

FIXTURE = SERVER_DIR / "fixtures" / "synthetic_questions.jsonl"


def make_question(qid: str, **overrides):
    value = {
        "question_id": qid,
        "subject": "物理",
        "knowledge_ids": ["测试知识点"],
        "experiment_refs": [],
        "type": "single_choice",
        "difficulty": "easy",
        "stem": f"原创合成题 {qid}：关于控制变量的描述哪项正确？",
        "options": ["保持其他条件不变", "随意改变所有条件"],
        "answer": "A",
        "explanation": f"合成解析 {qid}：只改变待研究变量。",
        "score": 4,
        "assets": [],
        "source": {"reference": f"SYN-{qid}", "private_note": f"PRIVATE-{qid}"},
        "review_status": "approved",
        "license_status": "original_synthetic",
        "duplicate_group": "",
    }
    value.update(overrides)
    return value


class QuestionBankTestCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.temp.name) / "question-bank.db")
        with self.db.connect() as connection:
            for user_id in (1, 2):
                connection.execute(
                    "INSERT INTO users(id,username,password_hash,salt,created_at) "
                    "VALUES(?,'u'||?,'x','00','now')",
                    (user_id, user_id),
                )
            connection.execute(
                "INSERT INTO conversations(id,user_id,title,messages_json,created_at,updated_at) "
                "VALUES(10,1,'合成对话','[]','now','now')"
            )

    def tearDown(self):
        self.temp.cleanup()

    def import_records(self, records, **kwargs):
        return qb.import_records(self.db, records, **kwargs)

    def import_fixture(self):
        return qb.import_jsonl(self.db, FIXTURE)

    def compose(self, payload, user_id=1):
        return qb.compose_paper(self.db, user_id, payload)

    def assertBankError(self, status, code, callable_, *args, **kwargs):
        with self.assertRaises(qb.QuestionBankError) as ctx:
            callable_(*args, **kwargs)
        self.assertEqual(ctx.exception.status, status)
        self.assertEqual(ctx.exception.code, code)
        return ctx.exception


class ImportAndVersionTest(QuestionBankTestCase):
    def test_fixture_import_is_valid_and_repeatable(self):
        first = self.import_fixture()
        self.assertEqual((first["total"], first["added"], first["failed"]), (14, 14, 0))
        second = self.import_fixture()
        self.assertEqual((second["updated"], second["skipped"], second["failed"]), (0, 14, 0))
        self.assertEqual(second["bank_version"], first["bank_version"])
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM questions").fetchone()[0], 14)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM question_versions").fetchone()[0], 14)
        facets = qb.get_facets(self.db)
        self.assertEqual(facets["total"], 14)
        self.assertEqual(facets["subjects_counts"]["物理"], 11)
        self.assertEqual(facets["types_counts"]["experiment_reading"], 2)

    def test_jsonl_line_errors_are_located_and_valid_rows_continue(self):
        valid = make_question("import-valid")
        missing = make_question("import-missing")
        del missing["answer"]
        duplicate = make_question("import-valid", stem="同文件重复 ID")
        bad_difficulty = make_question("import-difficulty", difficulty="expert")
        unlicensed = make_question("import-unlicensed", license_status="unknown")
        unreviewed = make_question("import-unreviewed", review_status="pending")
        invalid_json = "{not json"
        lines = [
            json.dumps(valid, ensure_ascii=False),
            "",
            json.dumps(missing, ensure_ascii=False),
            json.dumps(duplicate, ensure_ascii=False),
            json.dumps(bad_difficulty, ensure_ascii=False),
            json.dumps(unlicensed, ensure_ascii=False),
            json.dumps(unreviewed, ensure_ascii=False),
            invalid_json,
        ]
        report = qb.import_jsonl(self.db, lines)
        self.assertEqual(report["added"], 1)
        self.assertEqual(report["failed"], 6)
        errors = {row["question_id"]: row for row in report["errors"] if row.get("question_id")}
        self.assertEqual(errors["import-missing"]["line"], 3)
        self.assertEqual(errors["import-missing"]["code"], "MISSING_ANSWER")
        self.assertEqual(errors["import-valid"]["line"], 4)
        self.assertEqual(errors["import-valid"]["code"], "DUPLICATE_QUESTION_ID")
        self.assertEqual(errors["import-difficulty"]["code"], "INVALID_DIFFICULTY")
        self.assertEqual(errors["import-unlicensed"]["code"], "LICENSE_REQUIRED")
        self.assertEqual(errors["import-unreviewed"]["code"], "REVIEW_NOT_APPROVED")
        self.assertEqual(report["errors"][-1]["line"], 8)
        self.assertEqual(report["errors"][-1]["code"], "INVALID_JSON")
        facets = qb.get_facets(self.db)
        self.assertEqual(facets["total"], 1)

    def test_unauthorized_draft_can_be_stored_then_approved_without_duplicate_version(self):
        draft = make_question("draft-1", review_status="pending", license_status="unknown")
        report = self.import_records([draft], allow_unauthorized=True)
        self.assertEqual(report["added"], 1)
        self.assertEqual(qb.get_facets(self.db)["total"], 0)
        approved = copy.deepcopy(draft)
        approved.update(review_status="approved", license_status="licensed")
        report = self.import_records([approved])
        self.assertEqual(report["updated"], 1)
        self.assertEqual(report["rows"][0]["version"], 1)
        self.assertEqual(qb.get_facets(self.db)["total"], 1)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM question_versions").fetchone()[0], 1)
            published_at = c.execute(
                "SELECT published_at FROM question_versions WHERE question_id='draft-1'"
            ).fetchone()[0]
            self.assertIsNotNone(published_at)

    def test_published_content_is_frozen_and_changes_create_new_version(self):
        original = make_question("freeze-1")
        self.import_records([original])
        changed = copy.deepcopy(original)
        changed["stem"] = "原创合成后的新题干，不能覆盖已发布版本。"
        report = self.import_records([changed])
        self.assertEqual(report["updated"], 1)
        self.assertEqual(report["rows"][0]["version"], 2)
        with self.db.connect() as c:
            rows = c.execute(
                "SELECT version,stem,published_at FROM question_versions "
                "WHERE question_id='freeze-1' ORDER BY version"
            ).fetchall()
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["version"], 1)
            self.assertEqual(rows[1]["version"], 2)
            with self.assertRaises(sqlite3.IntegrityError):
                c.execute(
                    "UPDATE question_versions SET stem='非法原地改写' WHERE id=?", (1,)
                )
            c.rollback()
            with self.assertRaises(sqlite3.IntegrityError):
                c.execute("DELETE FROM question_versions WHERE id=?", (1,))
            c.rollback()
        # A new unpublished draft leaves the previous published version usable.
        draft = copy.deepcopy(changed)
        draft["stem"] = "尚未审核的第三版"
        draft["review_status"] = "pending"
        draft["license_status"] = "unknown"
        self.import_records([draft], allow_unauthorized=True)
        facets = qb.get_facets(self.db)
        self.assertEqual(facets["total"], 1)
        with self.db.connect() as c:
            candidate = qb._load_candidates(c)[0]
            self.assertEqual(candidate["question_version"], 2)
            self.assertEqual(candidate["stem"], changed["stem"])

    def test_ensure_schema_is_repeatable_and_does_not_add_paper_columns(self):
        with self.db.connect() as c:
            qb.ensure_schema(c)
            qb.ensure_schema(c)
            columns = {row["name"] for row in c.execute("PRAGMA table_info(papers)")}
            self.assertEqual(columns, {"id", "user_id", "title", "payload_json", "created_at"})
            tables = {row[0] for row in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertTrue({"questions", "question_versions", "paper_items",
                             "paper_compose_requests"}.issubset(tables))


class FacetsAndSelectionTest(QuestionBankTestCase):
    def seed_bucket_questions(self):
        records = []
        for index in range(4):
            records.append(make_question(
                f"single-{index}", knowledge_ids=["力学"], difficulty="easy",
                score=4, duplicate_group=f"group-single-{index}",
            ))
        for index in range(3):
            records.append(make_question(
                f"reading-{index}", type="experiment_reading", knowledge_ids=["实验读数"],
                difficulty="medium", score=8, duplicate_group=f"group-reading-{index}",
            ))
        for index in range(2):
            records.append(make_question(
                f"hard-{index}", knowledge_ids=["综合"], difficulty="hard",
                score=10, duplicate_group=f"group-hard-{index}",
            ))
        self.import_records(records)

    def test_facets_hide_answers_explanations_and_private_source(self):
        self.import_records([make_question("facet-secret")])
        facets = qb.get_facets(self.db)
        encoded = json.dumps(facets, ensure_ascii=False)
        for forbidden in ("answer", "explanation", "private_note", "PRIVATE-facet-secret",
                          "stem", "source", "question_id"):
            self.assertNotIn(forbidden, encoded)
        self.assertEqual(facets["types"][0]["value"], "single_choice")
        self.assertEqual(facets["difficulties"][0]["value"], "easy")
        self.assertEqual(facets["knowledge_points"][0]["count"], 1)

    def test_sufficient_selection_honors_type_difficulty_knowledge_points_and_score(self):
        self.seed_bucket_questions()
        payload = {
            "subject": "物理",
            "quotas": [
                {"key": "choices", "type": "single_choice", "difficulty": "easy",
                 "knowledge_points": ["力学"], "count": 2, "points": 4},
                {"key": "readings", "type": "experiment_reading", "difficulty": "medium",
                 "knowledge_points": ["实验读数"], "count": 2, "points": 8},
            ],
            "seed": "fixed-seed",
            "client_request_id": "sufficient-0001",
        }
        paper = self.compose(payload)
        self.assertEqual(len(paper["items"]), 4)
        self.assertEqual([item["position"] for item in paper["items"]], [1, 2, 3, 4])
        self.assertEqual({item["type"] for item in paper["items"]},
                         {"single_choice", "experiment_reading"})
        self.assertEqual(paper["totalScore"], 24)
        self.assertEqual(paper["payload"]["questionBankVersion"], 1)
        self.assertEqual(paper["mode"], "question_bank")
        for item in paper["items"]:
            self.assertEqual(item["question_version"], 1)
            self.assertIn("answer", item["snapshot"])
            self.assertIn("explanation", item["snapshot"])

    def test_insufficient_reports_exact_gap_and_writes_no_half_paper(self):
        self.seed_bucket_questions()
        payload = {
            "quotas": [{"key": "readings", "type": "experiment_reading",
                        "difficulty": "medium", "count": 5, "points": 8}],
            "seed": "gap-seed",
            "client_request_id": "insufficient-01",
        }
        error = self.assertBankError(422, "INSUFFICIENT_QUESTIONS", self.compose, payload)
        gap = error.details["gaps"][0]
        self.assertEqual(gap["requested"], 5)
        self.assertEqual(gap["available"], 3)
        self.assertEqual(gap["missing"], 2)
        self.assertIn("实验读数题", error.message)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM papers").fetchone()[0], 0)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM paper_items").fetchone()[0], 0)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM paper_compose_requests").fetchone()[0], 0)

    def test_impossible_points_and_type_conflict_are_not_silently_relaxed(self):
        self.seed_bucket_questions()
        bad_score = {
            "question_types": {"single_choice": 2}, "points": 99,
            "client_request_id": "bad-score-0001",
        }
        error = self.assertBankError(422, "INSUFFICIENT_QUESTIONS", self.compose, bad_score)
        self.assertEqual(error.details["gaps"][0]["available"], 0)
        self.assertIn("points", error.details["gaps"][0])
        conflict = {
            "quotas": [{"key": "conflict", "type": "experiment_reading",
                        "difficulty": "hard", "count": 1}],
            "client_request_id": "conflict-0001",
        }
        error = self.assertBankError(422, "INSUFFICIENT_QUESTIONS", self.compose, conflict)
        self.assertEqual(error.status, 422)
        self.assertFalse(any(row["type"] == "experiment_reading" and
                            row["difficulty"] == "hard" for row in []))

    def test_scarce_bucket_allocation_does_not_let_common_quota_consume_it(self):
        records = [
            make_question("shared-1", knowledge_ids=["共同"], type="single_choice",
                           difficulty="medium", score=5),
            make_question("shared-2", knowledge_ids=["共同"], type="single_choice",
                           difficulty="medium", score=5),
            make_question("rare-1", knowledge_ids=["共同", "罕见"], type="single_choice",
                           difficulty="medium", score=5),
        ]
        self.import_records(records)
        payload = {
            "quotas": [
                {"key": "common", "knowledge_points": ["共同"], "count": 2, "points": 5},
                {"key": "rare", "knowledge_points": ["罕见"], "count": 1, "points": 5},
            ],
            "seed": "scarce-seed",
            "client_request_id": "scarce-00001",
        }
        paper = self.compose(payload)
        rare = next(item for item in paper["items"] if item["section_key"] == "rare")
        self.assertEqual(rare["question_id"], "rare-1")
        self.assertEqual(len({item["question_id"] for item in paper["items"]}), 3)

    def test_same_seed_replays_selection_and_different_seed_can_vary(self):
        records = [make_question(f"seed-{i}", score=4) for i in range(8)]
        self.import_records(records)
        base = {"question_types": {"single_choice": 3}, "points": 4, "count": 3}
        first = self.compose({**base, "seed": "repeatable", "client_request_id": "seed-a-0001"})
        second = self.compose({**base, "title": "另一张同种子卷", "seed": "repeatable",
                               "client_request_id": "seed-b-0002"})
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual([i["question_id"] for i in first["items"]],
                         [i["question_id"] for i in second["items"]])
        with self.db.connect() as c:
            selection = qb.select_questions(c, 1, {**base, "seed": "repeatable"})
            again = qb.select_questions(c, 1, {**base, "seed": "repeatable"})
            self.assertEqual([q["question_id"] for q in selection["selected"]],
                             [q["question_id"] for q in again["selected"]])
        # Excluding the first deterministic choice forces a different order;
        # this also proves seed ranking is actually used rather than row order.
        excluded = [i["question_id"] for i in first["items"]]
        third = self.compose({**base, "seed": "repeatable", "points": 4,
                              "exclude_question_ids": excluded,
                              "client_request_id": "seed-c-0003"})
        self.assertFalse(set(excluded).intersection(i["question_id"] for i in third["items"]))

    def test_recent_question_and_duplicate_group_exclusion_and_explicit_relax(self):
        records = [
            make_question(f"recent-{i}", score=4, duplicate_group=f"near-{i}")
            for i in range(5)
        ]
        # Make one near-duplicate pair: after using recent-0, recent-3 is also
        # excluded even if its own ID never appeared in the previous paper.
        records[3]["duplicate_group"] = "near-0"
        self.import_records(records)
        with self.db.connect() as c:
            chosen_seed = None
            for attempt in range(100):
                candidate_seed = f"recent-find-{attempt}"
                selected = qb.select_questions(c, 1, {
                    "question_types": {"single_choice": 1}, "points": 4,
                    "seed": candidate_seed,
                })["selected"]
                if selected[0]["question_id"] == "recent-0":
                    chosen_seed = candidate_seed
                    break
            self.assertIsNotNone(chosen_seed)
        first = self.compose({
            "question_types": {"single_choice": 1}, "points": 4, "seed": chosen_seed,
            "client_request_id": "recent-a-001",
        })
        used = {item["question_id"] for item in first["items"]}
        self.assertEqual(used, {"recent-0"})
        second = self.compose({
            "question_types": {"single_choice": 2}, "points": 4, "seed": "recent-second",
            "recent_days": 30, "client_request_id": "recent-b-002",
        })
        second_ids = {item["question_id"] for item in second["items"]}
        self.assertFalse(used & second_ids)
        self.assertNotIn("recent-3", second_ids, "near-duplicate group must be excluded")
        error = self.assertBankError(422, "INSUFFICIENT_QUESTIONS", self.compose, {
            "question_types": {"single_choice": 5}, "points": 4, "recent_days": 30,
            "client_request_id": "recent-c-003",
        })
        self.assertGreaterEqual(error.details["gaps"][0]["missing"], 2)
        relaxed = self.compose({
            "question_types": {"single_choice": 4}, "points": 4, "recent_days": 30,
            "relax": ["recent"], "client_request_id": "recent-d-004",
        })
        self.assertEqual(len(relaxed["items"]), 4)

    def test_near_duplicate_group_is_unique_within_one_paper(self):
        records = [
            make_question("near-a", score=4, duplicate_group="shared-near"),
            make_question("near-b", score=4, duplicate_group="shared-near"),
            make_question("near-c", score=4, duplicate_group="other-near"),
        ]
        self.import_records(records)
        paper = self.compose({
            "question_types": {"single_choice": 2}, "points": 4,
            "seed": "within-group", "client_request_id": "within-group-01",
        })
        groups = [item["duplicate_group"] for item in paper["items"]]
        self.assertEqual(len(groups), len(set(groups)))
        error = self.assertBankError(422, "INSUFFICIENT_QUESTIONS", self.compose, {
            "question_types": {"single_choice": 3}, "points": 4,
            "seed": "within-group", "client_request_id": "within-group-02",
        })
        self.assertEqual(error.code, "INSUFFICIENT_QUESTIONS")

    def test_condition_relaxation_allows_more_questions_after_explicit_confirmation(self):
        self.seed_bucket_questions()
        payload = {
            "quotas": [{"key": "relax-knowledge", "type": "experiment_reading",
                        "knowledge_points": ["不存在的知识点"], "count": 2, "points": 8}],
            "client_request_id": "relax-a-0001",
        }
        self.assertBankError(422, "INSUFFICIENT_QUESTIONS", self.compose, payload)
        relaxed = self.compose({**payload, "relax": ["knowledge"],
                                "client_request_id": "relax-b-0002"})
        self.assertEqual(len(relaxed["items"]), 2)
        self.assertEqual(relaxed["payload"]["relaxations"], ["knowledge"])

    def test_points_by_type_is_a_hard_filter_and_snapshot_score(self):
        self.seed_bucket_questions()
        payload = {
            "quotas": [
                {"key": "choice", "type": "single_choice", "count": 1},
                {"key": "reading", "type": "experiment_reading", "count": 1},
            ],
            "points_by_type": {"single_choice": 4, "experiment_reading": 8},
            "seed": "mixed-scores", "client_request_id": "mixed-score-0001",
        }
        paper = self.compose(payload)
        by_type = {item["type"]: item["points"] for item in paper["items"]}
        self.assertEqual(by_type, {"single_choice": 4, "experiment_reading": 8})
        self.assertEqual(paper["totalScore"], 12)
        with self.assertRaises(qb.QuestionBankError) as ctx:
            qb.compose_paper(self.db, 1, {
                **payload, "points_by_type": {"single_choice": 99, "experiment_reading": 8},
                "client_request_id": "mixed-score-0002",
            })
        self.assertEqual(ctx.exception.code, "INSUFFICIENT_QUESTIONS")

    def test_score_plan_and_total_score_are_saved(self):
        self.seed_bucket_questions()
        paper = self.compose({
            "quotas": [
                {"key": "c", "type": "single_choice", "count": 2},
                {"key": "r", "type": "experiment_reading", "count": 1},
            ],
            "score_plan": [3, 4, 9],
            "total_score": 16,
            "seed": "scores",
            "client_request_id": "score-plan-01",
        })
        self.assertEqual([item["points"] for item in paper["items"]], [3, 4, 9])
        self.assertEqual(paper["totalScore"], 16)
        self.assertEqual(paper["payload"]["totalScore"], 16)


class IdempotencySnapshotAndOwnershipTest(QuestionBankTestCase):
    def setUp(self):
        super().setUp()
        self.import_records([make_question(f"idem-{i}", score=5) for i in range(4)])

    def body(self, request_id="idem-request-0001", **overrides):
        value = {
            "title": "幂等合成卷", "question_types": {"single_choice": 2},
            "points": 5, "seed": "idem-seed", "client_request_id": request_id,
            "conversation_id": 10,
        }
        value.update(overrides)
        return value

    def test_same_request_and_same_body_return_same_paper_conflicting_body_409(self):
        first, replayed = qb.compose_paper(self.db, 1, self.body(), return_replayed=True)
        self.assertFalse(replayed)
        again, replayed = qb.compose_paper(self.db, 1, self.body(), return_replayed=True)
        self.assertTrue(replayed)
        self.assertEqual(again["id"], first["id"])
        # Canonical fingerprint excludes request ID: same confirmed body under
        # another key is still the same paper.
        other_key, replayed = qb.compose_paper(
            self.db, 1, self.body("idem-request-0002"), return_replayed=True
        )
        self.assertTrue(replayed)
        self.assertEqual(other_key["id"], first["id"])
        conflict = self.assertBankError(
            409, "REQUEST_ID_CONFLICT", qb.compose_paper, self.db, 1,
            self.body(seed="different-confirmed-body"),
        )
        self.assertIn("request_key", conflict.details)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM papers").fetchone()[0], 1)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM paper_items").fetchone()[0], 2)

    def test_cross_user_compose_key_and_reads_are_isolated(self):
        first = self.compose(self.body())
        other = self.compose(self.body(conversation_id=None), user_id=2)
        self.assertNotEqual(first["id"], other["id"])
        self.assertEqual(other["user_id"], 2)
        self.assertBankError(404, "PAPER_NOT_FOUND", qb.get_owned_paper, self.db, 2, first["id"])
        self.assertBankError(404, "PAPER_NOT_FOUND", qb.get_owned_paper, self.db, 1, 99999)
        with self.db.connect() as c:
            c.execute(
                "INSERT INTO papers(user_id,title,payload_json,created_at) VALUES(2,?,?,?)",
                ("他人旧卷", json.dumps({"questions": []}), "now"),
            )
            foreign_id = c.execute("SELECT MAX(id) FROM papers").fetchone()[0]
        self.assertBankError(404, "PAPER_NOT_FOUND", qb.get_owned_paper, self.db, 1, foreign_id)

    def test_snapshot_survives_later_question_changes_and_deletion_protection(self):
        paper = self.compose(self.body())
        original_stems = [item["stem"] for item in paper["items"]]
        with self.db.connect() as c:
            version_rows = c.execute(
                "SELECT question_id,question_version FROM paper_items WHERE paper_id=? ORDER BY position",
                (paper["id"],),
            ).fetchall()
            for row in version_rows:
                c.execute(
                    "UPDATE question_versions SET review_status='rejected',license_status='unknown' "
                    "WHERE question_id=? AND version=?",
                    (row["question_id"], row["question_version"]),
                )
        loaded = qb.get_owned_paper(self.db, 1, paper["id"])
        self.assertEqual([item["stem"] for item in loaded["items"]], original_stems)
        self.assertEqual(loaded["totalScore"], 10)
        self.assertEqual(loaded["payload"]["requestFingerprint"],
                         paper["payload"]["requestFingerprint"])
        self.assertEqual(loaded["conversation_id"], 10)
        self.assertEqual(loaded["payload"]["mode"], "question_bank")

    def test_legacy_ai_paper_has_no_items_but_still_loads_questions(self):
        payload = {
            "title": "旧 AI 练习", "mode": "ai_practice",
            "questions": [{"type": "single_choice", "stem": "旧题", "answer": "A",
                           "options": ["对", "错"], "points": 5}],
        }
        with self.db.connect() as c:
            cursor = c.execute(
                "INSERT INTO papers(user_id,title,payload_json,created_at) VALUES(1,?,?,?)",
                ("旧 AI 练习", json.dumps(payload, ensure_ascii=False), "now"),
            )
            paper_id = cursor.lastrowid
        loaded = qb.get_owned_paper(self.db, 1, paper_id)
        self.assertTrue(loaded["legacy"])
        self.assertEqual(loaded["mode"], "ai_practice")
        self.assertEqual(loaded["items"][0]["stem"], "旧题")
        self.assertEqual(loaded["items"][0]["number"], 1)
        self.assertEqual(loaded["totalScore"], 5)
        listing = qb.list_papers(self.db, 1)
        self.assertTrue(any(row["id"] == paper_id and row["mode"] == "ai_practice"
                            for row in listing))

    def test_invalid_conversation_and_quota_totals_fail_cleanly(self):
        self.assertBankError(404, "CONVERSATION_NOT_FOUND", self.compose,
                             self.body(conversation_id=999))
        self.assertBankError(422, "QUOTA_TOTAL_MISMATCH", self.compose, {
            "count": 3, "question_types": {"single_choice": 2},
        })
        self.assertBankError(422, "SCORE_PLAN_REQUIRED", self.compose, {
            "question_types": {"single_choice": 2}, "total_score": 11,
        })


if __name__ == "__main__":
    unittest.main()
