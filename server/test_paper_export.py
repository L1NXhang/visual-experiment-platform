"""AC-7/Task 9 tests: real DOCX ZIP/XML, numbering, scores and answer isolation.

These tests do not need Word/WPS and do not claim manual application
compatibility.  They validate the generated OOXML package and the ownership /
download-header helper.
"""

from __future__ import annotations

import copy
import importlib.metadata
import io
import json
import re
import sys
import tempfile
import unittest
import urllib.parse
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import paper_export as pe  # noqa: E402
import question_bank as qb  # noqa: E402
from db import Database  # noqa: E402

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {"w": W_NS}
FIXTURE = SERVER_DIR / "fixtures" / "synthetic_questions.jsonl"


def xml_text(data: bytes) -> str:
    root = ET.fromstring(data)
    paragraphs = []
    for paragraph in root.findall(".//w:p", NS):
        paragraphs.append("".join(node.text or "" for node in paragraph.findall(".//w:t", NS)))
    return "\n".join(paragraphs)


def numbered_paragraphs(data: bytes) -> list[str]:
    root = ET.fromstring(data)
    result = []
    for paragraph in root.findall(".//w:p", NS):
        text = "".join(node.text or "" for node in paragraph.findall(".//w:t", NS))
        if re.match(r"^\d+\.\s", text):
            result.append(text)
    return result


class PaperExportTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(Path(self.temp.name) / "export.db")
        with self.db.connect() as c:
            c.execute(
                "INSERT INTO users(id,username,password_hash,salt,created_at) "
                "VALUES(1,'a','x','00','now')"
            )
            c.execute(
                "INSERT INTO users(id,username,password_hash,salt,created_at) "
                "VALUES(2,'b','x','00','now')"
            )
        report = qb.import_jsonl(self.db, FIXTURE)
        self.assertEqual(report["failed"], 0, report["errors"])
        self.payload = {
            "title": "中文合成小测 m/s²",
            "subject": "物理",
            "quotas": [
                {"key": "choice", "type": "single_choice", "count": 2, "points": 4},
                {"key": "reading", "type": "experiment_reading", "count": 1, "points": 8},
                {"key": "fill", "type": "fill_blank", "count": 1, "points": 3},
                {"key": "short", "type": "short_answer", "count": 1, "points": 8},
            ],
            "seed": "docx-fixed-seed",
            "client_request_id": "docx-compose-0001",
        }
        self.paper = qb.compose_paper(self.db, 1, self.payload)

    def tearDown(self):
        self.temp.cleanup()

    def package(self, variant, paper=None):
        raw = pe.build_docx(paper or self.paper, variant)
        archive = zipfile.ZipFile(io.BytesIO(raw))
        self.assertIsNone(archive.testzip())
        return raw, archive

    def test_docx_reopens_and_every_internal_relationship_target_exists(self):
        from docx import Document

        for variant in ("student", "teacher"):
            raw, archive = self.package(variant)
            # This is the check that caught dangling customXml relationships:
            # ZIP/XML validity alone does not make a Word package loadable.
            document = Document(io.BytesIO(raw))
            self.assertTrue(document.paragraphs)
            self.assertEqual(len(document.sections), 1)
            names = set(archive.namelist())
            for rel_name in (name for name in names if name.endswith(".rels")):
                root = ET.fromstring(archive.read(rel_name))
                if rel_name == "_rels/.rels":
                    base = ""
                else:
                    base = rel_name.rsplit("/_rels/", 1)[0]
                for relationship in root:
                    if relationship.attrib.get("TargetMode") == "External":
                        continue
                    target = relationship.attrib["Target"]
                    parts = []
                    for part in (base + "/" + target).split("/"):
                        if part == ".." and parts:
                            parts.pop()
                        elif part not in {"", "."}:
                            parts.append(part)
                    resolved = "/".join(parts)
                    self.assertIn(resolved, names, f"{rel_name} -> {target}")
            content_types = ET.fromstring(archive.read("[Content_Types].xml"))
            overrides = {
                node.attrib["PartName"].lstrip("/")
                for node in content_types if node.tag.endswith("Override")
            }
            self.assertFalse(any(name.startswith("customXml/") for name in overrides))

    def test_student_and_teacher_have_identical_continuous_numbering_and_scores(self):
        student_raw, student_zip = self.package("student")
        teacher_raw, teacher_zip = self.package("teacher")
        student_xml = student_zip.read("word/document.xml")
        teacher_xml = teacher_zip.read("word/document.xml")
        student_numbers = numbered_paragraphs(student_xml)
        teacher_numbers = numbered_paragraphs(teacher_xml)
        self.assertEqual(len(student_numbers), 5)
        self.assertEqual(student_numbers, teacher_numbers)
        for position, text in enumerate(student_numbers, 1):
            self.assertTrue(text.startswith(f"{position}. "), text)
        self.assertIn("总分：27 分", xml_text(student_xml))
        self.assertIn("总分：27 分", xml_text(teacher_xml))
        self.assertIn("共 2 题，每题 4 分，合计 8 分", xml_text(student_xml))
        self.assertIn("【参考答案】", xml_text(teacher_xml))
        self.assertEqual(xml_text(teacher_xml).count("【参考答案】"), 5)
        self.assertEqual(xml_text(teacher_xml).count("【解析】"), 5)
        student_text = xml_text(student_xml)
        self.assertNotIn("【参考答案】", student_text)
        self.assertNotIn("【解析】", student_text)
        self.assertIn("作答区", student_text)
        self.assertNotIn("作答区", xml_text(teacher_xml))
        self.assertTrue(student_raw.startswith(b"PK"))

    def test_every_student_package_part_excludes_answers_explanations_and_snapshot_metadata(self):
        # Add unique sentinels to the in-memory record to prove the renderer
        # does not serialize source/snapshot metadata into an auxillary part.
        paper = copy.deepcopy(self.paper)
        paper["items"][0]["source"] = {"private_note": "PRIVATE-DOCX-SENTINEL-9f3c"}
        paper["payload"]["requestFingerprint"] = "FINGERPRINT-DOCX-SENTINEL"
        paper["payload"]["questionBankVersion"] = 77
        raw, archive = self.package("student", paper)
        forbidden = [
            "PRIVATE-DOCX-SENTINEL-9f3c", "FINGERPRINT-DOCX-SENTINEL",
            "requestFingerprint", "questionBankVersion", "snapshot_json",
            "content_hash", "frozen_at", "private_note", "criteria",
            "Δx/T²", "先把厘米换算成米", "平衡摩擦力可减小阻力",
        ]
        for name in archive.namelist():
            content = archive.read(name)
            try:
                text = content.decode("utf-8")
            except UnicodeDecodeError:
                continue
            for marker in forbidden:
                self.assertNotIn(marker, text, f"{marker} leaked in {name}")
        self.assertFalse(any(name.startswith("customXml/") for name in archive.namelist()))
        self.assertFalse(any(name.startswith("word/comments") for name in archive.namelist()))
        core = archive.read("docProps/core.xml").decode("utf-8")
        self.assertNotIn("FINGERPRINT", core)
        self.assertNotIn("PRIVATE", core)

        _, teacher = self.package("teacher")
        teacher_text = xml_text(teacher.read("word/document.xml"))
        self.assertIn("Δx/T²", teacher_text)
        self.assertIn("先把厘米换算成米", teacher_text)

    def test_a4_chinese_font_and_no_external_relationships(self):
        _, archive = self.package("student")
        root = ET.fromstring(archive.read("word/document.xml"))
        page_size = root.find(".//w:sectPr/w:pgSz", NS)
        self.assertIsNotNone(page_size)
        width = int(page_size.attrib[f"{{{W_NS}}}w"])
        height = int(page_size.attrib[f"{{{W_NS}}}h"])
        self.assertAlmostEqual(width, 11906, delta=20)
        self.assertAlmostEqual(height, 16838, delta=20)
        document_xml = archive.read("word/document.xml").decode("utf-8")
        self.assertIn('w:eastAsia="微软雅黑"', document_xml)
        relationships = "".join(
            archive.read(name).decode("utf-8")
            for name in archive.namelist() if name.endswith(".rels")
        )
        self.assertNotIn('TargetMode="External"', relationships)

    def test_controlled_asset_placeholder_and_rejected_paths_urls(self):
        paper = copy.deepcopy(self.paper)
        paper["items"][0]["assets"] = [{"asset_id": "syn-paper-tape-001", "alt": "合成纸带"}]
        raw, archive = self.package("student", paper)
        self.assertIn("受控题目配图", xml_text(archive.read("word/document.xml")))
        self.assertFalse(any(name.startswith("word/media/") for name in archive.namelist()))

        for bad_asset in (
            {"url": "https://evil.example/answer.png"},
            {"path": "../../server/data/private.png"},
            {"asset_id": "../../etc/passwd"},
            "/absolute/private.png",
        ):
            bad = copy.deepcopy(paper)
            bad["items"][0]["assets"] = [bad_asset]
            with self.assertRaises(pe.PaperExportError) as ctx:
                pe.build_docx(bad, "student")
            self.assertIn(ctx.exception.code, {"UNSUPPORTED_IMAGE_SOURCE", "INVALID_ASSET_ID"})

    def test_long_stem_and_legacy_ai_paper_can_be_rendered(self):
        long_paper = copy.deepcopy(self.paper)
        long_paper["items"][0]["stem"] = "原创合成跨页题干：" + "实验条件与数据。" * 400
        _, archive = self.package("student", long_paper)
        self.assertIn("原创合成跨页题干", xml_text(archive.read("word/document.xml")))

        payload = {
            "title": "旧 AI 练习", "mode": "ai_practice",
            "questions": [{
                "type": "single_choice", "stem": "旧 AI 题目", "options": ["甲", "乙"],
                "answer": "A", "explanation": "旧 AI 解析", "points": 5,
            }],
        }
        with self.db.connect() as c:
            cursor = c.execute(
                "INSERT INTO papers(user_id,title,payload_json,created_at) VALUES(1,?,?,?)",
                ("旧 AI 练习", json.dumps(payload, ensure_ascii=False), "now"),
            )
            paper_id = cursor.lastrowid
        legacy = qb.get_owned_paper(self.db, 1, paper_id)
        raw = pe.build_docx(legacy, "student")
        archive = zipfile.ZipFile(io.BytesIO(raw))
        self.assertIn("旧 AI 题目", xml_text(archive.read("word/document.xml")))
        self.assertNotIn("旧 AI 解析", xml_text(archive.read("word/document.xml")))

    def test_export_helper_enforces_ownership_variant_and_private_headers(self):
        raw, headers, record = pe.export_owned_paper(self.db, 1, self.paper["id"], "student")
        self.assertTrue(raw.startswith(b"PK"))
        self.assertEqual(record["id"], self.paper["id"])
        self.assertIn("private, no-store", headers["Cache-Control"])
        self.assertTrue(headers["Content-Disposition"].startswith("attachment;"))
        self.assertIn("filename*=UTF-8''", headers["Content-Disposition"])
        encoded = headers["Content-Disposition"].split("filename*=UTF-8''", 1)[1]
        self.assertIn("中文合成小测", urllib.parse.unquote(encoded))
        self.assertIn("%E4%B8%AD%E6%96%87", encoded)
        with self.assertRaises(qb.QuestionBankError) as ctx:
            pe.export_owned_paper(self.db, 2, self.paper["id"], "student")
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(ctx.exception.code, "PAPER_NOT_FOUND")
        with self.assertRaises(pe.PaperExportError) as bad:
            pe.export_owned_paper(self.db, 1, self.paper["id"], "answers")
        self.assertEqual(bad.exception.status, 400)
        self.assertEqual(bad.exception.code, "INVALID_VARIANT")

    def test_filename_sanitizes_header_control_characters(self):
        disposition = pe.content_disposition('试卷\r\nX-Injected: yes/../../', "teacher")
        self.assertNotIn("\r", disposition)
        self.assertNotIn("\n", disposition)
        self.assertIn("%E6%95%99%E5%B8%88%E7%89%88", disposition)

    def test_requirements_pin_matches_tested_docx_version(self):
        requirements = (SERVER_DIR / "requirements.txt").read_text(encoding="utf-8")
        match = re.search(r"^python-docx==([^\s#]+)", requirements, re.MULTILINE)
        self.assertIsNotNone(match)
        installed = importlib.metadata.version("python-docx")
        self.assertEqual(match.group(1), installed)


if __name__ == "__main__":
    unittest.main()
