"""Real experiment metadata index and a small weighted BM25-style search.

No physics/chemistry textbook content is generated here.  The indexed text is
limited to experiment.json metadata and the two generated catalog assets.
"""

from __future__ import annotations

import json
import math
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Iterable, Optional

PROJECT_ROOT = Path(__file__).resolve().parent.parent

_HAN_RE = re.compile(r"[\u4e00-\u9fff]+")
_TOKEN_RE = re.compile(r"[\u4e00-\u9fff]+|[a-z0-9]+")
_WS_RE = re.compile(r"\s+")
_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
    "how", "in", "is", "of", "on", "or", "the", "to", "what", "why",
    "with", "如何", "什么", "为什么", "原理", "实验",
}
_FIELD_WEIGHTS = {
    "title": 6,
    "english": 3,
    "tags": 4,
    "description": 2,
    "id": 4,
    "station": 3,
    "category": 2,
    "group": 1,
    "subject": 1,
}


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (str, int, float)):
        return str(value).strip()
    return ""


def _tags(value: Any) -> list[str]:
    if isinstance(value, list):
        return [_text(item) for item in value if _text(item)][:30]
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    return []


def tokenize(text: str) -> list[str]:
    """Lowercase Latin/digits; use Chinese whole runs + overlapping bigrams."""
    normalized = unicodedata.normalize("NFKC", text or "").lower()
    tokens: list[str] = []
    for match in _TOKEN_RE.finditer(normalized):
        value = match.group(0)
        if _HAN_RE.fullmatch(value):
            if len(value) == 1:
                tokens.append(value)
            else:
                tokens.append(value)
                tokens.extend(value[index:index + 2] for index in range(len(value) - 1))
        elif value not in _STOPWORDS:
            tokens.append(value)
    return tokens


def _extract_json_object(source: str, marker: str) -> dict[str, Any]:
    start = source.find(marker)
    if start < 0:
        raise ValueError(f"catalog marker not found: {marker}")
    brace = source.find("{", start + len(marker))
    if brace < 0:
        raise ValueError(f"catalog object not found: {marker}")
    value, _end = json.JSONDecoder().raw_decode(source[brace:])
    if not isinstance(value, dict):
        raise ValueError(f"catalog is not an object: {marker}")
    return value


def _number(value: Any) -> Optional[int | str]:
    text = _text(value)
    if not text:
        return None
    try:
        return int(text)
    except ValueError:
        return text


def _entry(**values: Any) -> dict[str, Any]:
    entry = {
        "id": "",
        "title": "",
        "subject": "",
        "group": "",
        "description": "",
        "tags": [],
        "station": None,
        "no": None,
        "category": "",
        "english": "",
        "source": "",
        "source_type": "",
        "source_label": "",
    }
    entry.update(values)
    entry["title"] = _text(entry["title"])
    entry["description"] = _text(entry["description"])[:4000]
    entry["tags"] = _tags(entry["tags"])
    return entry


def _load_experiment_json(root: Path) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    experiment_root = root / "experiments"
    for path in sorted(experiment_root.glob("**/experiment.json")):
        try:
            relative = path.relative_to(root).as_posix()
            parts = path.relative_to(experiment_root).parts
            if not parts or parts[0].startswith("_"):
                continue
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                continue
            title = _text(data.get("title")) or path.parent.name
            subject = _text(data.get("subject")) or (parts[0] if parts else "")
            parent_name = path.parent.name
            group = _text(data.get("group"))
            if not group and len(parts) >= 3:
                container = parts[1]
                if container in {"macro", "micro"}:
                    group = container
                elif container.startswith("student-"):
                    group = "general"
                elif container == "holo-phys-lab":
                    group = "holo"
                elif container == "solar-system":
                    group = "astro"
                else:
                    group = container
            exp_id = _text(data.get("id")) or parent_name
            student_match = re.search(r"student-(\d+)", path.parent.name)
            if student_match:
                number = int(student_match.group(1))
            else:
                number = data.get("no", data.get("order"))
            category = _text(data.get("category")) or group
            entries.append(_entry(
                id=exp_id,
                title=title,
                subject=subject,
                group=group,
                description=_text(data.get("description")),
                tags=_tags(data.get("tags")),
                station=path.parent.name,
                no=_number(number),
                category=category,
                english=_text(data.get("subtitle")),
                source=relative,
                source_type="experiment_json",
                source_label="实验元数据 experiment.json（真实名称、标签与简介）",
            ))
        except (OSError, UnicodeError, json.JSONDecodeError, TypeError, ValueError):
            # A malformed optional catalog must not prevent the API from starting.
            continue
    return entries


def _load_holo(root: Path) -> list[dict[str, Any]]:
    path = root / "assets" / "holo-catalog.js"
    try:
        source = path.read_text(encoding="utf-8")
        data = _extract_json_object(source, "window.__HOLO_CATALOG__")
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError):
        return []
    categories = {
        _text(item.get("id")): _text(item.get("name"))
        for item in data.get("categories", []) if isinstance(item, dict)
    }
    entries = []
    for item in data.get("experiments", []):
        if not isinstance(item, dict):
            continue
        station = _text(item.get("id"))
        title = _text(item.get("name"))
        if not station or not title:
            continue
        category = _text(item.get("category"))
        tagline = _text(item.get("tagline"))
        entries.append(_entry(
            id=f"holo.{station}",
            title=title,
            subject="physics",
            group="holo",
            description=tagline,
            tags=[categories.get(category, category), "全息物理"],
            station=station,
            no=_number(item.get("no")),
            category=category,
            english=_text(item.get("en")),
            source=f"assets/holo-catalog.js#{station}",
            source_type="catalog_entry",
            source_label="全息物理目录（名称、英文名、分类与 tagline；非完整知识正文）",
        ))
    return entries


def _load_chem39(root: Path) -> list[dict[str, Any]]:
    path = root / "assets" / "chem39.js"
    try:
        source = path.read_text(encoding="utf-8")
        data = _extract_json_object(source, "window.__CHEM39__")
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError):
        return []
    entries = []
    for item in data.get("experiments", []):
        if not isinstance(item, dict):
            continue
        slug = _text(item.get("slug"))
        title = _text(item.get("title"))
        if not slug or not title:
            continue
        category = _text(item.get("category"))
        category_name = _text(item.get("categoryName"))
        entries.append(_entry(
            id=f"chem39.{slug}",
            title=title,
            subject="chemistry",
            group="chem39",
            description="",
            tags=[category_name or category, "化学39"],
            station=slug,
            no=_number(item.get("num")),
            category=category,
            category_name=category_name,
            source=f"assets/chem39.js#{slug}",
            source_type="catalog_entry",
            source_label="化学39目录（仅名称、序号与分类；未提供原理正文）",
        ))
    return entries


def build_knowledge_index(root: Optional[Path] = None) -> list[dict[str, Any]]:
    """Read only real repository metadata; skip the non-runnable template."""
    project_root = Path(root) if root else PROJECT_ROOT
    entries = _load_experiment_json(project_root)
    entries.extend(_load_holo(project_root))
    entries.extend(_load_chem39(project_root))
    seen: set[str] = set()
    unique = []
    for entry in entries:
        if not entry["id"] or entry["id"] in seen:
            continue
        seen.add(entry["id"])
        unique.append(entry)
    return unique


class KnowledgeBase:
    def __init__(self, root: Optional[Path] = None, entries: Optional[list[dict[str, Any]]] = None):
        self.root = Path(root) if root else PROJECT_ROOT
        self.entries = entries if entries is not None else build_knowledge_index(self.root)
        self._by_id = {entry["id"]: entry for entry in self.entries}
        self._build_bm25()

    def _build_bm25(self) -> None:
        self._frequency: list[Counter[str]] = []
        self._length: list[int] = []
        document_frequency: Counter[str] = Counter()
        for entry in self.entries:
            frequency: Counter[str] = Counter()
            length = 0
            for field, weight in _FIELD_WEIGHTS.items():
                value = entry.get(field, "")
                if field == "tags":
                    value = " ".join(_tags(value))
                for token in tokenize(_text(value)):
                    frequency[token] += weight
                    length += weight
            self._frequency.append(frequency)
            self._length.append(max(length, 1))
            document_frequency.update(frequency.keys())
        self._df = document_frequency
        self._average_length = (
            sum(self._length) / len(self._length) if self._length else 1.0
        )

    def __len__(self) -> int:
        return len(self.entries)

    def get(self, experiment_id: str) -> Optional[dict[str, Any]]:
        identifier = (experiment_id or "").strip()
        if not identifier:
            return None
        exact = self._by_id.get(identifier)
        if exact:
            return exact
        for entry in self.entries:
            if identifier in {entry.get("station"), entry.get("source", "").split("#")[-1]}:
                return entry
            if entry["id"].endswith(f".{identifier}"):
                return entry
        return None

    @staticmethod
    def _summary(entry: dict[str, Any]) -> str:
        description = _WS_RE.sub(" ", entry.get("description", "")).strip()
        if description:
            return description
        category = entry.get("category_name") or entry.get("category") or entry.get("group")
        suffix = f"分类：{category}。" if category else ""
        if entry.get("source_type") == "catalog_entry":
            return f"目录仅提供实验名称与分类信息。{suffix}原始目录未提供原理或操作说明。"
        return f"仅有实验元数据。{suffix}experiment.json 未提供简介。"

    @staticmethod
    def _public(entry: dict[str, Any]) -> dict[str, Any]:
        result = {
            key: entry.get(key)
            for key in (
                "id", "title", "subject", "group", "description", "tags",
                "station", "no", "category", "english", "source",
                "source_type", "source_label",
            )
        }
        if entry.get("category_name"):
            result["category_name"] = entry["category_name"]
        result["summary"] = KnowledgeBase._summary(entry)
        return result

    def search(self, query: str, limit: int = 6) -> list[dict[str, Any]]:
        query = _WS_RE.sub(" ", (query or "").strip())
        if not query or not self.entries:
            return []
        query_tokens = list(dict.fromkeys(tokenize(query)))
        if not query_tokens:
            return []
        count = len(self.entries)
        average = max(self._average_length, 1.0)
        k1, b = 1.5, 0.75
        scores: list[float] = [0.0] * count
        for token in query_tokens:
            df = self._df.get(token, 0)
            if not df:
                continue
            inverse_document_frequency = math.log(1.0 + (count - df + 0.5) / (df + 0.5))
            for index, frequencies in enumerate(self._frequency):
                term_frequency = frequencies.get(token, 0)
                if not term_frequency:
                    continue
                length_norm = 1.0 - b + b * self._length[index] / average
                denominator = term_frequency + k1 * length_norm
                scores[index] += inverse_document_frequency * (
                    term_frequency * (k1 + 1.0) / denominator
                )

        normalized_query = unicodedata.normalize("NFKC", query).lower()
        for index, entry in enumerate(self.entries):
            if scores[index] <= 0:
                continue
            title = entry["title"].lower()
            if len(normalized_query) >= 2 and normalized_query in title:
                scores[index] += 10.0
            elif len(normalized_query) >= 2 and normalized_query in entry.get("description", "").lower():
                scores[index] += 3.0

        ranked = sorted(
            ((score, index) for index, score in enumerate(scores) if score > 0),
            key=lambda item: (-item[0], self.entries[item[1]].get("no") or 10**9,
                              self.entries[item[1]]["title"]),
        )
        return [self._public(self.entries[index]) for _score, index in ranked[:limit]]

    def retrieve(
        self,
        query: str,
        limit: int = 6,
        experiment_id: str = "",
    ) -> list[dict[str, Any]]:
        """Search and optionally pin the explicitly selected experiment first."""
        selected = self.get(experiment_id) if experiment_id else None
        results = self.search(query, limit=limit)
        if selected:
            selected_public = self._public(selected)
            results = [item for item in results if item["id"] != selected["id"]]
            results.insert(0, selected_public)
        return results[:limit]


def source_context(sources: Iterable[dict[str, Any]]) -> str:
    """Render retrieved metadata without presenting it as full textbook text."""
    blocks = []
    for index, source in enumerate(sources, 1):
        blocks.append(
            f"[S{index}] id={source.get('id', '')}\n"
            f"标题：{source.get('title', '')}\n"
            f"学科/分类：{source.get('subject', '')} / {source.get('category') or source.get('group')}\n"
            f"来源类型：{source.get('source_label') or source.get('source_type')}\n"
            f"可用资料：{source.get('summary', '')}\n"
            f"定位：{source.get('source', '')}"
        )
    return "\n\n".join(blocks) if blocks else "未检索到相关实验元数据。"
