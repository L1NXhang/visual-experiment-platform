"""DOCX rendering for owned paper snapshots.

Only the supplied, already-authorized ``paper_record`` is used.  This module
never opens paths or URLs from question data and never embeds the source
snapshot, answer JSON, custom XML, comments, or document properties.  Student
documents are built from an explicit display whitelist rather than by copying
the teacher document and hiding answer paragraphs.

Image support in this first P2 slice is deliberately conservative: controlled
asset IDs render a non-identifying placeholder; external URLs and local file
paths are rejected.  Actual image embedding can be added later behind a
server-side asset resolver without changing the public ``build_docx`` API.
"""

from __future__ import annotations

import io
import json
import re
import urllib.parse
import zipfile
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

try:  # Direct execution / unittest discovery with server/ on sys.path.
    import question_bank
except ImportError:  # python -m server.paper_export
    from . import question_bank

DOCX_TEMPLATE_VERSION = 1
VARIANTS = {"student", "teacher"}
TYPE_LABELS = {
    "single_choice": "单选题", "multiple_choice": "多选题", "true_false": "判断题",
    "fill_blank": "填空题", "short_answer": "简答题", "calculation": "计算题",
    "experiment": "实验题", "experiment_reading": "实验读数题",
}
DIFFICULTY_LABELS = {"easy": "基础", "medium": "中等", "hard": "困难"}


class PaperExportError(ValueError):
    def __init__(self, status: int, code: str, message: str,
                 details: Mapping[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = dict(details or {})


def _docx():
    try:
        import docx  # type: ignore
        from docx.enum.section import WD_SECTION
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        from docx.shared import Mm, Pt, RGBColor
    except ImportError:
        raise PaperExportError(
            503, "DOCX_DEPENDENCY_MISSING", "服务器尚未安装固定版本的 python-docx"
        ) from None
    return docx, WD_SECTION, WD_ALIGN_PARAGRAPH, OxmlElement, qn, Mm, Pt, RGBColor


def validate_variant(variant: Any) -> str:
    if not isinstance(variant, str) or variant.strip().lower() not in VARIANTS:
        raise PaperExportError(
            400, "INVALID_VARIANT", "variant 仅支持 student 或 teacher",
            {"allowed": ["student", "teacher"]},
        )
    return variant.strip().lower()


def _payload(record: Mapping[str, Any]) -> dict[str, Any]:
    payload = record.get("payload", {})
    return dict(payload) if isinstance(payload, Mapping) else {}


def _items(record: Mapping[str, Any], payload: Mapping[str, Any]) -> list[dict[str, Any]]:
    raw = record.get("items", record.get("paper_items"))
    if raw is None:
        raw = payload.get("questions", [])
    if not isinstance(raw, Sequence) or isinstance(raw, (str, bytes)):
        raise PaperExportError(422, "INVALID_PAPER_SNAPSHOT", "试卷题目快照无效")
    items = []
    for index, value in enumerate(raw, 1):
        if not isinstance(value, Mapping):
            continue
        item = dict(value)
        snapshot = item.get("snapshot")
        if isinstance(snapshot, Mapping):
            merged = dict(snapshot)
            merged.update({key: val for key, val in item.items() if key != "snapshot"})
            item = merged
        item["position"] = int(item.get("position") or index)
        item["number"] = item["position"]
        items.append(item)
    items.sort(key=lambda item: (item["position"], str(item.get("question_id", ""))))
    if not items:
        raise PaperExportError(422, "PAPER_EMPTY", "试卷没有可导出的题目")
    # DOCX numbering is always the visible continuous 1..N sequence, even for
    # a legacy/imported payload whose stored positions have a gap.  This only
    # changes the in-memory rendering copy, never the database snapshot.
    for display_position, item in enumerate(items, 1):
        item["position"] = display_position
        item["number"] = display_position
    return items


def _number(value: Any) -> float | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number < 0:
        return None
    return number


def _display_score(value: float | None) -> str:
    if value is None:
        return ""
    return str(int(value)) if abs(value - round(value)) < 1e-9 else f"{value:g}"


def _total_score(record: Mapping[str, Any], payload: Mapping[str, Any],
                 items: Sequence[Mapping[str, Any]]) -> float | None:
    raw = record.get("totalScore", record.get("total_score"))
    if raw is None:
        raw = payload.get("totalScore", payload.get("total_score"))
    total = _number(raw)
    if total is not None:
        return total
    points = [_number(item.get("points", item.get("score"))) for item in items]
    if any(value is not None for value in points):
        return sum(value or 0 for value in points)
    return None


def _answer_text(value: Any) -> str:
    if isinstance(value, list):
        return "、".join(_answer_text(entry) for entry in value)
    if isinstance(value, Mapping):
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", "："))
    if value is None:
        return ""
    return str(value).strip()


def _set_run_font(run, *, qn, Pt, east_asia: str = "微软雅黑", size: float = 10.5,
                  bold: bool | None = None, color: str | None = None) -> None:
    from docx.shared import RGBColor

    run.font.name = "Calibri"
    run.font.size = Pt(size)
    if bold is not None:
        run.bold = bold
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    properties = run._element.get_or_add_rPr()
    fonts = properties.rFonts
    if fonts is None:
        fonts = properties.makeelement(qn("w:rFonts"), {})
        properties.insert(0, fonts)
    fonts.set(qn("w:eastAsia"), east_asia)
    fonts.set(qn("w:ascii"), "Calibri")
    fonts.set(qn("w:hAnsi"), "Calibri")


def _set_paragraph_spacing(paragraph, *, Pt, before: float = 0, after: float = 4,
                           line: float = 1.25) -> None:
    fmt = paragraph.paragraph_format
    fmt.space_before = Pt(before)
    fmt.space_after = Pt(after)
    fmt.line_spacing = line


def _add_page_number(paragraph, *, OxmlElement, qn, Pt) -> None:
    paragraph.alignment = 2  # right; avoids importing enum just for footer
    run = paragraph.add_run("第 ")
    _set_run_font(run, qn=qn, Pt=Pt, size=8.5, color="666666")
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instruction = OxmlElement("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = " PAGE "
    separate = OxmlElement("w:fldChar")
    separate.set(qn("w:fldCharType"), "separate")
    text = OxmlElement("w:t")
    text.text = "1"
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    field_run = paragraph.add_run()
    _set_run_font(field_run, qn=qn, Pt=Pt, size=8.5, color="666666")
    field_run._r.extend([begin, instruction, separate, text, end])
    end_run = paragraph.add_run(" 页")
    _set_run_font(end_run, qn=qn, Pt=Pt, size=8.5, color="666666")


def _safe_asset(asset: Any) -> str:
    """Return ``id``/``placeholder`` or reject any path/URL-like descriptor."""

    if asset in (None, ""):
        return ""
    if isinstance(asset, str):
        value = asset.strip()
        if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,159}", value) and ".." not in value:
            return value
        raise PaperExportError(422, "UNSUPPORTED_IMAGE_SOURCE", "只允许受控资产 ID，禁止路径或 URL 图片")
    if not isinstance(asset, Mapping):
        raise PaperExportError(422, "INVALID_IMAGE", "图片描述必须是受控资产 ID")
    for key in ("url", "src", "path", "file", "filename", "data", "data_uri"):
        if key in asset and asset[key] not in (None, ""):
            raise PaperExportError(
                422, "UNSUPPORTED_IMAGE_SOURCE", "当前导出器不读取 URL、文件路径或内嵌图片数据"
            )
    asset_id = asset.get("asset_id", asset.get("id", ""))
    if not isinstance(asset_id, str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9._:-]{0,159}", asset_id
    ) or ".." in asset_id:
        raise PaperExportError(422, "INVALID_ASSET_ID", "非法受控资产 ID")
    return asset_id


def _add_assets(doc, assets: Any, *, qn, Pt) -> None:
    if not assets:
        return
    if not isinstance(assets, Sequence) or isinstance(assets, (str, bytes)):
        raise PaperExportError(422, "INVALID_IMAGE", "assets 必须是数组")
    for asset in assets[:10]:
        _safe_asset(asset)  # validation only; never resolve or read it
        paragraph = doc.add_paragraph()
        _set_paragraph_spacing(paragraph, Pt=Pt, before=1, after=4)
        run = paragraph.add_run("［受控题目配图：当前版本以占位符显示］")
        _set_run_font(run, qn=qn, Pt=Pt, size=9, color="777777")


def _section_groups(items: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    # Group by explicit quota first, then by actual question type.  This also
    # splits an untyped mixed "all" quota into readable type sections without
    # changing item order or numbering.
    ordered_items = sorted(
        enumerate(items),
        key=lambda pair: (
            str(pair[1].get("section_key") or ""),
            str(pair[1].get("type") or "short_answer"),
            pair[0],
        ),
    )
    groups: list[dict[str, Any]] = []
    for _original_index, item in ordered_items:
        key = f"{item.get('section_key') or 'section'}:{item.get('type') or 'questions'}"
        if not groups or groups[-1]["key"] != key:
            groups.append({"key": key, "items": []})
        groups[-1]["items"].append(item)
    # Restore the paper's canonical position order inside each type/quota
    # group; sections themselves follow first appearance in the paper.
    first_seen: dict[str, int] = {}
    for index, item in enumerate(items):
        key = f"{item.get('section_key') or 'section'}:{item.get('type') or 'questions'}"
        first_seen.setdefault(key, index)
    groups.sort(key=lambda group: first_seen.get(group["key"], 0))
    for group in groups:
        first = group["items"][0]
        qtype = str(first.get("type") or "short_answer")
        difficulties = sorted({
            DIFFICULTY_LABELS.get(str(item.get("difficulty", "")), str(item.get("difficulty", "")))
            for item in group["items"] if item.get("difficulty")
        })
        explicit_label = first.get("section_label")
        title = explicit_label or TYPE_LABELS.get(qtype, "题目")
        if explicit_label and explicit_label == TYPE_LABELS.get(qtype) and difficulties:
            pass
        elif not explicit_label and difficulties and len(difficulties) == 1:
            title = f"{title} · {difficulties[0]}"
        group["title"] = title
        points = [_number(item.get("points", item.get("score"))) for item in group["items"]]
        group["total"] = sum(value or 0 for value in points) if any(v is not None for v in points) else None
        unique_points = {value for value in points if value is not None}
        group["each"] = next(iter(unique_points)) if len(unique_points) == 1 else None
    return groups


def _add_section_heading(doc, group: Mapping[str, Any], index: int, *, qn, Pt) -> None:
    numerals = "一二三四五六七八九十"
    prefix = numerals[index] if index < len(numerals) else str(index + 1)
    count = len(group["items"])
    if group.get("each") is not None:
        detail = f"共 {count} 题，每题 {_display_score(group['each'])} 分"
    else:
        detail = f"共 {count} 题"
    if group.get("total") is not None:
        detail += f"，合计 {_display_score(group['total'])} 分"
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.keep_with_next = True
    _set_paragraph_spacing(paragraph, Pt=Pt, before=10, after=5)
    run = paragraph.add_run(f"{prefix}、{group['title']}（{detail}）")
    _set_run_font(run, qn=qn, Pt=Pt, size=12, bold=True, color="1F3A5F")


def _add_stem(doc, item: Mapping[str, Any], *, qn, Pt) -> None:
    number = item["position"]
    stem = str(item.get("stem", "")).strip()
    points = _number(item.get("points", item.get("score")))
    suffix = f"（{_display_score(points)} 分）" if points is not None else ""
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.keep_with_next = True
    _set_paragraph_spacing(paragraph, Pt=Pt, before=5, after=3)
    run = paragraph.add_run(f"{number}. {stem}{suffix}")
    _set_run_font(run, qn=qn, Pt=Pt, size=10.5)


def _add_options(doc, item: Mapping[str, Any], *, qn, Pt) -> None:
    options = item.get("options", [])
    if not options:
        return
    if not isinstance(options, Sequence) or isinstance(options, (str, bytes)):
        raise PaperExportError(422, "INVALID_OPTIONS", "题目选项快照无效")
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    for index, option in enumerate(options):
        text = str(option)
        prefix = f"{letters[index]}. " if index < len(letters) else f"{index + 1}. "
        if re.match(r"^\s*[A-Za-z][.、．)]\s*", text):
            prefix = ""
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.left_indent = Pt(16)
        paragraph.paragraph_format.keep_together = True
        _set_paragraph_spacing(paragraph, Pt=Pt, before=0, after=1, line=1.15)
        run = paragraph.add_run(prefix + text)
        _set_run_font(run, qn=qn, Pt=Pt, size=10)


def _answer_lines(qtype: str) -> int:
    if qtype in {"single_choice", "multiple_choice", "true_false"}:
        return 1
    if qtype == "fill_blank":
        return 2
    if qtype in {"experiment_reading", "calculation"}:
        return 5
    return 4


def _add_answer_area(doc, item: Mapping[str, Any], *, qn, Pt, OxmlElement) -> None:
    qtype = str(item.get("type", "short_answer"))
    paragraph = doc.add_paragraph()
    _set_paragraph_spacing(paragraph, Pt=Pt, before=2, after=1)
    run = paragraph.add_run("作答区")
    _set_run_font(run, qn=qn, Pt=Pt, size=8.5, color="777777")
    for line in range(_answer_lines(qtype)):
        blank = doc.add_paragraph()
        _set_paragraph_spacing(blank, Pt=Pt, before=0, after=5, line=1.0)
        blank.paragraph_format.left_indent = Pt(12)
        p_pr = blank._p.get_or_add_pPr()
        borders = OxmlElement("w:pBdr")
        bottom = OxmlElement("w:bottom")
        bottom.set(qn("w:val"), "dotted")
        bottom.set(qn("w:sz"), "4")
        bottom.set(qn("w:space"), "1")
        bottom.set(qn("w:color"), "B7B7B7")
        borders.append(bottom)
        # pBdr precedes spacing/ind in CT_PPr order; the blank answer paragraph
        # has no pStyle/keepNext, so index zero is schema-ordered.
        p_pr.insert(0, borders)
        run = blank.add_run(" ")
        _set_run_font(run, qn=qn, Pt=Pt, size=9)


def _add_teacher_answer(doc, item: Mapping[str, Any], *, qn, Pt) -> None:
    answer = _answer_text(item.get("answer"))
    if answer:
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.left_indent = Pt(12)
        paragraph.paragraph_format.keep_together = True
        _set_paragraph_spacing(paragraph, Pt=Pt, before=3, after=2)
        label = paragraph.add_run("【参考答案】")
        _set_run_font(label, qn=qn, Pt=Pt, size=9.5, bold=True, color="176B4D")
        body = paragraph.add_run(answer)
        _set_run_font(body, qn=qn, Pt=Pt, size=9.5, color="174D3A")
    explanation = str(item.get("explanation", "")).strip()
    if explanation:
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.left_indent = Pt(12)
        _set_paragraph_spacing(paragraph, Pt=Pt, before=0, after=6)
        label = paragraph.add_run("【解析】")
        _set_run_font(label, qn=qn, Pt=Pt, size=9.5, bold=True, color="8A5A00")
        body = paragraph.add_run(explanation)
        _set_run_font(body, qn=qn, Pt=Pt, size=9.5)


def build_docx(paper_record: Mapping[str, Any], variant: str = "student") -> bytes:
    """Return a DOCX byte string for ``student`` or ``teacher``.

    ``paper_record`` is the dictionary returned by
    :func:`question_bank.get_owned_paper` (or an equivalent object containing
    ``title``, ``payload`` and ``items``).  No database or filesystem access is
    performed here.
    """

    variant = validate_variant(variant)
    if not isinstance(paper_record, Mapping):
        raise PaperExportError(422, "INVALID_PAPER", "试卷记录无效")
    payload = _payload(paper_record)
    items = _items(paper_record, payload)
    title = str(paper_record.get("title") or payload.get("title") or "试卷")[:200]
    total_score = _total_score(paper_record, payload, items)
    docx, _WD_SECTION, _WD_ALIGN, OxmlElement, qn, Mm, Pt, _RGB = _docx()
    document = docx.Document()

    # A4 and printable margins.
    for section in document.sections:
        section.page_width = Mm(210)
        section.page_height = Mm(297)
        section.top_margin = Mm(18)
        section.bottom_margin = Mm(18)
        section.left_margin = Mm(20)
        section.right_margin = Mm(20)
        section.header_distance = Mm(8)
        section.footer_distance = Mm(8)
        header = section.header.paragraphs[0]
        header.alignment = 2
        header_run = header.add_run(f"{title} · {'教师版' if variant == 'teacher' else '学生版'}")
        _set_run_font(header_run, qn=qn, Pt=Pt, size=8, color="777777")
        _add_page_number(section.footer.paragraphs[0], OxmlElement=OxmlElement, qn=qn, Pt=Pt)

    normal = document.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(10.5)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "微软雅黑")

    # Only non-sensitive document properties are set.  No snapshot/custom XML.
    properties = document.core_properties
    properties.title = title
    properties.subject = "教师版（含参考答案与解析）" if variant == "teacher" else "学生版"
    properties.author = "VEP 教学工作台"
    properties.last_modified_by = "VEP"
    properties.keywords = "题库练习,教师版" if variant == "teacher" else "题库练习,学生版"
    properties.comments = ""
    properties.created = datetime(2000, 1, 1, tzinfo=timezone.utc)
    properties.modified = datetime(2000, 1, 1, tzinfo=timezone.utc)

    title_paragraph = document.add_paragraph()
    title_paragraph.alignment = 1
    _set_paragraph_spacing(title_paragraph, Pt=Pt, before=0, after=5)
    title_run = title_paragraph.add_run(title)
    _set_run_font(title_run, qn=qn, Pt=Pt, east_asia="微软雅黑", size=18, bold=True, color="17233C")

    subtitle = "教师版 · 含参考答案与解析" if variant == "teacher" else "学生版"
    subtitle_paragraph = document.add_paragraph()
    subtitle_paragraph.alignment = 1
    _set_paragraph_spacing(subtitle_paragraph, Pt=Pt, before=0, after=8)
    subtitle_run = subtitle_paragraph.add_run(subtitle)
    _set_run_font(subtitle_run, qn=qn, Pt=Pt, size=10, color="555555")

    subjects = sorted({str(item.get("subject")) for item in items if item.get("subject")})
    info_parts = []
    if subjects:
        info_parts.append("学科：" + "、".join(subjects))
    info_parts.append(f"题量：{len(items)} 题")
    if total_score is not None:
        info_parts.append(f"总分：{_display_score(total_score)} 分")
    info_paragraph = document.add_paragraph()
    info_paragraph.alignment = 1
    _set_paragraph_spacing(info_paragraph, Pt=Pt, before=0, after=4)
    info_run = info_paragraph.add_run("    ".join(info_parts))
    _set_run_font(info_run, qn=qn, Pt=Pt, size=9.5)

    identity = document.add_paragraph()
    identity.alignment = 1
    _set_paragraph_spacing(identity, Pt=Pt, before=0, after=8)
    identity_run = identity.add_run("姓名：____________    班级：____________    日期：____________")
    _set_run_font(identity_run, qn=qn, Pt=Pt, size=9.5)

    if variant == "student":
        notice = document.add_paragraph()
        _set_paragraph_spacing(notice, Pt=Pt, before=0, after=6)
        notice_run = notice.add_run("说明：请在各题作答区域书写；选择题将选项字母写在作答区。保持卷面清晰。")
        _set_run_font(notice_run, qn=qn, Pt=Pt, size=9, color="666666")

    groups = _section_groups(items)
    # Number in final section/document order.  Quota-composed papers normally
    # retain their original positions; untyped mixed papers are renumbered
    # only in this rendering copy so printed numbers stay continuous.
    display_position = 0
    for section_index, group in enumerate(groups):
        _add_section_heading(document, group, section_index, qn=qn, Pt=Pt)
        for item in group["items"]:
            display_position += 1
            item["position"] = display_position
            item["number"] = display_position
            _add_stem(document, item, qn=qn, Pt=Pt)
            _add_options(document, item, qn=qn, Pt=Pt)
            _add_assets(document, item.get("assets", []), qn=qn, Pt=Pt)
            if variant == "student":
                _add_answer_area(document, item, qn=qn, Pt=Pt, OxmlElement=OxmlElement)
            else:
                _add_teacher_answer(document, item, qn=qn, Pt=Pt)

    # Explicitly remove any custom-data parts a future python-docx default
    # template might carry; stock templates currently have none.  Re-serializing
    # the ZIP also lets callers safely scan every package entry for leakage.
    output = io.BytesIO()
    document.save(output)
    return _strip_custom_parts(output.getvalue())


def _strip_custom_parts(raw: bytes) -> bytes:
    """Drop custom XML/comments parts and all relationships to them.

    Removing only the physical parts leaves dangling ``.rels`` targets and
    content-type overrides.  python-docx and Word reject that package, so
    relationship XML and ``[Content_Types].xml`` must be cleaned in the same
    pass.  The main document and visible text are never rewritten here.
    """

    from lxml import etree

    source = zipfile.ZipFile(io.BytesIO(raw), "r")
    blocked_prefixes = ("customXml/", "word/comments", "word/people")
    names = set(source.namelist())
    removed = {name for name in names if name.startswith(blocked_prefixes)}
    target = io.BytesIO()
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as destination:
        for info in source.infolist():
            name = info.filename
            if name in removed:
                continue
            data = source.read(name)
            if name.endswith(".rels"):
                root = etree.fromstring(data)
                for relationship in list(root):
                    if relationship.get("Type", "").endswith(("/customXml", "/comments")):
                        root.remove(relationship)
                        continue
                    target_value = relationship.get("Target", "")
                    if name == "_rels/.rels":
                        resolved = target_value.lstrip("/")
                    else:
                        base = name.rsplit("/_rels/", 1)[0]
                        # Normalize '..' without touching the host filesystem;
                        # relationship targets are package-relative POSIX paths.
                        parts: list[str] = []
                        for part in (base + "/" + target_value).split("/"):
                            if part == ".." and parts:
                                parts.pop()
                            elif part not in {"", "."}:
                                parts.append(part)
                        resolved = "/".join(parts)
                    if resolved in removed:
                        root.remove(relationship)
                data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
            elif name == "[Content_Types].xml":
                root = etree.fromstring(data)
                for override in list(root):
                    part_name = override.get("PartName", "").lstrip("/")
                    if part_name in removed or part_name.startswith(blocked_prefixes):
                        root.remove(override)
                data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
            destination.writestr(info, data)
    source.close()
    return target.getvalue()


def download_filename(title: Any, variant: str) -> tuple[str, str]:
    """Return ``(ascii_fallback, utf8_filename)`` for Content-Disposition."""

    variant = validate_variant(variant)
    safe_title = re.sub(r"[\x00-\x1f\x7f/\\<>:\"|?*]+", "_", str(title or "试卷")).strip(" .")
    safe_title = safe_title[:120] or "试卷"
    suffix = "教师版" if variant == "teacher" else "学生版"
    utf8_name = f"{safe_title}_{suffix}.docx"
    return "paper_teacher.docx" if variant == "teacher" else "paper_student.docx", utf8_name


def content_disposition(title: Any, variant: str) -> str:
    fallback, utf8_name = download_filename(title, variant)
    encoded = urllib.parse.quote(utf8_name, safe="")
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}"


def export_owned_paper(database: Any, user_id: int, paper_id: int,
                       variant: str = "student") -> tuple[bytes, dict[str, str], dict[str, Any]]:
    """Load an owned paper and return ``(bytes, headers, safe_record)``.

    This is the recommended thin HTTP-handler integration point.  Ownership
    failures are the same uniform 404 ``QuestionBankError`` used by detail API.
    """

    variant = validate_variant(variant)
    record = question_bank.get_owned_paper(database, user_id, paper_id)
    raw = build_docx(record, variant)
    headers = {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": content_disposition(record["title"], variant),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }
    return raw, headers, record
