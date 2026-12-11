"""Read-only experiment capability discovery and setup validation.

The generated ``assets/experiments.js`` registry is the single source of truth
for which experiments are controllable.  This module deliberately has no
Node.js dependency and does not maintain a second hand-written capability list.

Revision semantics in this module concern the *capability document*.  Browser
configuration revisions and ``STALE_STATE`` for a live iframe session remain
the responsibility of the lab bridge/host state machine.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import re
import threading
from pathlib import Path
from typing import Any, Mapping, Optional

PROJECT_ROOT = Path(__file__).resolve().parent.parent
REGISTRY_PATH = PROJECT_ROOT / "assets" / "experiments.js"
SUPPORTED_CONTRACT_VERSIONS = {1}
SUPPORTED_PROTOCOL_VERSIONS = {1}
STEP_TOLERANCE = 1e-9
MAX_PARAMETERS = 128
MAX_PARAMETER_NAME = 80

_CACHE_LOCK = threading.Lock()
_CAPABILITY_FILE_LOCK = threading.Lock()
_CAPABILITY_FILE_CACHE: dict[str, dict[str, Any]] = {}
_CACHE: dict[str, Any] = {
    "path": None,
    "mtime_ns": None,
    "size": None,
    "registry_revision": None,
    "entries": None,
    "index": None,
}


class CapabilityError(Exception):
    """A structured, HTTP-friendly capability/setup error."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        details: Optional[dict[str, Any]] = None,
    ):
        super().__init__(message)
        self.status = int(status)
        self.code = str(code)
        self.message = str(message)
        self.details = details or {}

    def as_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "error": self.code,
            "message": self.message,
        }
        if self.details:
            payload["details"] = copy.deepcopy(self.details)
        return payload


def _deep_copy(value: Any) -> Any:
    return copy.deepcopy(value)


def _canonical_json(value: Any) -> str:
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    )


def _revision(capability: Mapping[str, Any]) -> str:
    return hashlib.sha256(_canonical_json(capability).encode("utf-8")).hexdigest()


def _empty_registry_error(message: str) -> CapabilityError:
    return CapabilityError(503, "CAPABILITY_REGISTRY_UNAVAILABLE", message)


def _parse_registry_source(text: str) -> list[dict[str, Any]]:
    # 首行是生成器注释；只定位公开数据赋值，绝不 eval 整个 JS 文件。
    match = re.search(r"(?m)^window\.__EXPERIMENTS__\s*=\s*", text)
    if match is None:
        raise ValueError("注册表缺少 window.__EXPERIMENTS__ 赋值")
    encoded = text[match.end():].strip()
    if encoded.endswith(";"):
        encoded = encoded[:-1].rstrip()
    if not encoded:
        raise ValueError("注册表为空")
    data = json.loads(encoded)
    if not isinstance(data, list):
        raise ValueError("注册表根节点必须是数组")

    entries: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in data:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            raise ValueError("注册表条目缺少字符串 id")
        references = item.get("capabilities")
        if isinstance(references, list):
            for index, reference in enumerate(references):
                if not isinstance(reference, dict):
                    continue
                if isinstance(reference.get("parameters"), dict):
                    continue
                try:
                    references[index] = _load_full_capability(reference)
                except (OSError, ValueError, json.JSONDecodeError) as exc:
                    raise ValueError(f"{item['id']} 的能力文件无效：{exc}") from exc
        capability = item.get("capability")
        if capability is not None:
            if not isinstance(capability, dict):
                raise ValueError(f"{item['id']} 的 capability 必须是对象或 null")
            if capability.get("experimentId") != item["id"]:
                raise ValueError(f"{item['id']} 的 capability.experimentId 不一致")
            if not isinstance(capability.get("parameters"), dict):
                relative = capability.get("capabilityPath")
                if not isinstance(relative, str) or not relative.startswith("experiments/"):
                    raise ValueError(f"{item['id']} 的 capability 必须包含完整参数或 capabilityPath")
            if not isinstance(capability.get("parameters"), dict):
                try:
                    capability = _load_full_capability(capability)
                    item["capability"] = capability
                except (OSError, ValueError, json.JSONDecodeError) as exc:
                    raise ValueError(f"{item['id']} 的能力文件无效：{exc}") from exc
            if capability.get("contractVersion") not in SUPPORTED_CONTRACT_VERSIONS:
                raise ValueError(f"{item['id']} 的 contractVersion 不受支持")
            if capability.get("protocolVersion") not in SUPPORTED_PROTOCOL_VERSIONS:
                raise ValueError(f"{item['id']} 的 protocolVersion 不受支持")
            if not isinstance(capability.get("actions"), list):
                raise ValueError(f"{item['id']} 的 capability.actions 必须是数组")
            variant_id = capability.get("variantId") or ""
            if not isinstance(variant_id, str):
                raise ValueError(f"{item['id']} 的 variantId 必须是字符串")
            key = (item["id"], variant_id)
            if key in seen:
                raise ValueError(f"重复的 capability：{item['id']}/{variant_id}")
            seen.add(key)
        entries.append(item)
    return entries


def _load_registry(*, force_reload: bool = False) -> tuple[list[dict[str, Any]], str]:
    """Load and cache the generated registry, keyed by file mtime and size."""

    try:
        stat = REGISTRY_PATH.stat()
    except OSError as exc:
        raise _empty_registry_error(f"无法读取实验注册表：{exc}") from exc

    path_key = str(REGISTRY_PATH.resolve())
    with _CACHE_LOCK:
        cache_fresh = (
            not force_reload
            and _CACHE["path"] == path_key
            and _CACHE["mtime_ns"] == stat.st_mtime_ns
            and _CACHE["size"] == stat.st_size
            and _CACHE["entries"] is not None
        )
        if cache_fresh:
            return _CACHE["entries"], _CACHE["registry_revision"]

    try:
        raw = REGISTRY_PATH.read_bytes()
        text = raw.decode("utf-8")
        entries = _parse_registry_source(text)
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as exc:
        raise _empty_registry_error(f"实验注册表无效：{exc}") from exc

    registry_revision = hashlib.sha256(raw).hexdigest()
    with _CACHE_LOCK:
        _CACHE.update({
            "path": path_key,
            "mtime_ns": stat.st_mtime_ns,
            "size": stat.st_size,
            "registry_revision": registry_revision,
            "entries": entries,
        })
    return entries, registry_revision


def clear_cache() -> None:
    """Clear the parsed registry cache (primarily for tests/deploy checks)."""

    with _CACHE_LOCK:
        _CACHE.update({
            "path": None,
            "mtime_ns": None,
            "size": None,
            "registry_revision": None,
            "entries": None,
            "index": None,
        })


def _load_full_capability(reference: Mapping[str, Any]) -> dict[str, Any]:
    """Resolve a registry capability reference to its authoritative JSON.

    The browser registry intentionally contains only ``capabilityPath``.  The
    path was validated by the registry build and is resolved under the project
    root here; it is never supplied by an API caller.  Full documents are keyed
    by path/mtime so capability edits become visible without a restart.
    """

    if isinstance(reference.get("parameters"), dict):
        return _deep_copy(dict(reference))
    relative = reference.get("capabilityPath")
    if not isinstance(relative, str) or not relative:
        raise ValueError("能力引用缺少 capabilityPath")
    path = (PROJECT_ROOT / relative).resolve()
    experiments_root = (PROJECT_ROOT / "experiments").resolve()
    if not path.is_relative_to(experiments_root) or not path.is_file():
        raise ValueError(f"能力文件不在 experiments 目录或不存在：{relative}")
    stat = path.stat()
    cache_key = str(path)
    with _CAPABILITY_FILE_LOCK:
        cached = _CAPABILITY_FILE_CACHE.get(cache_key)
        if cached and cached["mtime_ns"] == stat.st_mtime_ns and cached["size"] == stat.st_size:
            return _deep_copy(cached["document"])
    document = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(document, dict):
        raise ValueError(f"能力文件根节点必须是对象：{relative}")
    with _CAPABILITY_FILE_LOCK:
        _CAPABILITY_FILE_CACHE[cache_key] = {
            "mtime_ns": stat.st_mtime_ns, "size": stat.st_size, "document": document,
        }
    return _deep_copy(document)


def _capability_records() -> list[dict[str, Any]]:
    entries, _ = _load_registry()
    records: list[dict[str, Any]] = []
    for entry in entries:
        capabilities = entry.get("capabilities")
        if isinstance(capabilities, list):
            for reference in capabilities:
                if isinstance(reference, dict):
                    capability = _load_full_capability(reference)
                    record = _deep_copy(capability)
                    record["revision"] = _revision(capability)
                    records.append(record)
            continue
        reference = entry.get("capability")
        if isinstance(reference, dict):
            capability = _load_full_capability(reference)
            record = _deep_copy(capability)
            record["revision"] = _revision(capability)
            records.append(record)
    return records


def list_capabilities() -> list[dict[str, Any]]:
    """Return full public capability documents for verified experiments only.

    Experiments without a capability are omitted (not returned as controllable).
    Each returned object has an additional computed ``revision`` field.
    """

    return _capability_records()


def _find_entry(experiment_id: str) -> Optional[dict[str, Any]]:
    entries, _ = _load_registry()
    for entry in entries:
        if entry.get("id") == experiment_id:
            return entry
    return None


def get_capability(experiment_id: str, variant_id: str = "") -> dict[str, Any]:
    """Return one capability document or raise a structured 404 error.

    Parent experiments with variants require the exact ``variantId`` (for
    example ``M6``); an empty variant never implicitly selects a child model.
    """

    if not isinstance(experiment_id, str) or not experiment_id.strip():
        raise CapabilityError(404, "EXPERIMENT_NOT_FOUND", "未知实验")
    if not isinstance(variant_id, str):
        raise CapabilityError(404, "VARIANT_NOT_FOUND", "variant_id 必须是字符串")

    entry = _find_entry(experiment_id)
    if entry is None:
        raise CapabilityError(
            404,
            "EXPERIMENT_NOT_FOUND",
            f"未找到实验 {experiment_id!r}",
            {"experimentId": experiment_id},
        )

    candidates = entry.get("capabilities")
    if isinstance(candidates, list):
        capability = next((item for item in candidates if isinstance(item, dict)
                           and (item.get("variantId") or "") == variant_id), None)
        if capability is None and isinstance(entry.get("variants"), list):
            raise CapabilityError(
                404,
                "VARIANT_NOT_FOUND",
                f"子模型 {variant_id or '(空)'} 尚未开放受控能力，仍可手工打开",
                {"experimentId": experiment_id, "variantId": variant_id},
            )
    else:
        capability = entry.get("capability") if variant_id == "" else None
    if isinstance(capability, dict):
        try:
            capability = _load_full_capability(capability)
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            raise _empty_registry_error(f"能力文件无效：{exc}") from exc
    if not isinstance(capability, dict):
        raise CapabilityError(
            404,
            "CAPABILITY_NOT_FOUND",
            "该实验或子模型尚未开放受验证的控制能力，仍可手工打开",
            {"experimentId": experiment_id, "variantId": variant_id},
        )

    actual_variant = capability.get("variantId") or ""
    if actual_variant != variant_id:
        variants = []
        if isinstance(entry.get("variants"), list):
            variants = [item for item in entry["variants"] if isinstance(item, str)]
        raise CapabilityError(
            404,
            "VARIANT_NOT_FOUND",
            f"实验 {experiment_id!r} 未开放变体 {variant_id!r} 的控制能力",
            {
                "experimentId": experiment_id,
                "variantId": variant_id,
                "availableVariants": [actual_variant] if actual_variant else variants,
            },
        )

    record = _deep_copy(capability)
    record["revision"] = _revision(capability)
    return record


def _parameter_error(
    code: str,
    message: str,
    field: str,
    definition: Optional[Mapping[str, Any]] = None,
    *,
    error_kind: Optional[str] = None,
    **details: Any,
) -> CapabilityError:
    payload: dict[str, Any] = {"field": field}
    if definition:
        for key in ("unit", "min", "max", "step", "allowed"):
            if key == "allowed" and "enum" in definition:
                payload["allowed"] = definition.get("enum")
            elif key in definition:
                payload[key] = definition[key]
        custom_codes = definition.get("errorCodes")
        if error_kind and isinstance(custom_codes, dict):
            code = custom_codes.get(error_kind, code)
    payload.update(details)
    return CapabilityError(422, code, message, payload)


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _validate_scalar(
    name: str,
    definition: Mapping[str, Any],
    value: Any,
    *,
    stage: str,
) -> Any:
    expected_type = definition.get("type")
    unit = definition.get("unit", "dimensionless")
    label = definition.get("label") or name

    if expected_type in {"number", "integer"}:
        if not _is_number(value):
            raise _parameter_error(
                "INVALID_NUMBER" if expected_type == "number" else "INVALID_INTEGER",
                f"{label}必须是有限数值，单位：{unit}；不接受数字字符串或布尔值",
                name,
                definition,
                error_kind="invalidType",
                received=value,
                unit=unit,
            )
        if isinstance(value, float) and not math.isfinite(value):
            raise _parameter_error(
                "NON_FINITE_NUMBER",
                f"{label}必须是有限数，不能是 NaN 或 Infinity",
                name,
                definition,
                error_kind="nonFinite",
                received=str(value),
                unit=unit,
            )
        if expected_type == "integer" and not (
            isinstance(value, int) or (isinstance(value, float) and value.is_integer())
        ):
            raise _parameter_error(
                "INVALID_INTEGER",
                f"{label}必须是整数",
                name,
                definition,
                error_kind="invalidInteger",
                received=value,
            )
        numeric_value: Any = int(value) if expected_type == "integer" else value

        minimum = definition.get("min")
        maximum = definition.get("max")
        # stageRules 可声明阶段特例，例如 balance 阶段不挂槽码，允许显式 0。
        stage_override = _stage_parameter_rule(definition, stage)
        allowed_values = stage_override.get("allowedValues") if stage_override else None
        stage_exception = (
            isinstance(allowed_values, list)
            and numeric_value in allowed_values
        )
        if not stage_exception:
            if isinstance(minimum, (int, float)) and numeric_value < minimum:
                raise _parameter_error(
                    "OUT_OF_RANGE",
                    f"{label}={numeric_value} 小于允许最小值 {minimum} {unit}；不会自动 clamp",
                    name,
                    definition,
                    error_kind="outOfRange",
                    received=numeric_value,
                    clamped=False,
                )
            if isinstance(maximum, (int, float)) and numeric_value > maximum:
                raise _parameter_error(
                    "OUT_OF_RANGE",
                    f"{label}={numeric_value} 大于允许最大值 {maximum} {unit}；不会自动 clamp",
                    name,
                    definition,
                    error_kind="outOfRange",
                    received=numeric_value,
                    clamped=False,
                )

        step = definition.get("step")
        if (
            not stage_exception
            and isinstance(minimum, (int, float))
            and isinstance(step, (int, float))
            and step > 0
        ):
            quotient = (float(numeric_value) - float(minimum)) / float(step)
            if abs(quotient - round(quotient)) > STEP_TOLERANCE:
                nearest = minimum + round(quotient) * step
                raise _parameter_error(
                    "STEP_MISMATCH",
                    f"{label}={numeric_value} 不符合步长 {step} {unit}",
                    name,
                    definition,
                    error_kind="stepMismatch",
                    received=numeric_value,
                    nearestValid=nearest,
                )

        enum = definition.get("enum")
        if isinstance(enum, list) and numeric_value not in enum:
            raise _parameter_error(
                "INVALID_ENUM",
                f"{label}必须是 {enum!r} 之一",
                name,
                definition,
                error_kind="invalidEnum",
                received=numeric_value,
                allowed=enum,
            )

        if definition.get("fixedByDefault") is True and "fixedValue" not in definition:
            # 调用方是否显式提供由外层检查；这里仅保留标量校验。
            pass
        return numeric_value

    if expected_type == "string":
        enum = definition.get("enum")
        if not isinstance(value, str):
            raise _parameter_error(
                "INVALID_STRING",
                f"{label}必须是字符串",
                name,
                definition,
                error_kind="invalidType",
                received=value,
            )
        if isinstance(enum, list) and value not in enum:
            raise _parameter_error(
                "INVALID_ENUM",
                f"{label}必须是 {enum!r} 之一",
                name,
                definition,
                error_kind="invalidEnum",
                received=value,
                allowed=enum,
            )
        return value

    if expected_type == "boolean":
        if not isinstance(value, bool):
            raise _parameter_error(
                "INVALID_BOOLEAN",
                f"{label}必须是布尔值",
                name,
                definition,
                received=value,
            )
        return value

    if expected_type in {"object", "array"}:
        valid_shape = isinstance(value, dict) if expected_type == "object" else isinstance(value, list)
        if not valid_shape:
            raise _parameter_error(
                "INVALID_DOCUMENT", f"{label}的 JSON 结构类型不正确", name, definition,
                received=type(value).__name__,
            )
        try:
            encoded = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        except (TypeError, ValueError):
            raise _parameter_error("INVALID_JSON", f"{label}必须是合法 JSON", name, definition) from None
        if len(encoded) > int(definition.get("maxJsonLength", 120_000)):
            raise _parameter_error("DOCUMENT_TOO_LARGE", f"{label}超过文档大小上限", name, definition)
        if expected_type == "array":
            if "maxItems" in definition and len(value) > int(definition["maxItems"]):
                raise _parameter_error("TOO_MANY_ITEMS", f"{label}条目过多", name, definition)
            if "minItems" in definition and len(value) < int(definition["minItems"]):
                raise _parameter_error("TOO_FEW_ITEMS", f"{label}条目不足", name, definition)
        else:
            if "maxProperties" in definition and len(value) > int(definition["maxProperties"]):
                raise _parameter_error("TOO_MANY_PROPERTIES", f"{label}字段过多", name, definition)
            missing = [key for key in definition.get("requiredKeys", []) if key not in value]
            if missing:
                raise _parameter_error(
                    "MISSING_DOCUMENT_KEYS", f"{label}缺少必需字段", name, definition, fields=missing,
                )
            allowed = definition.get("properties")
            if definition.get("additionalProperties") is False and isinstance(allowed, dict):
                extra = sorted(set(value) - set(allowed))
                if extra:
                    raise _parameter_error(
                        "UNKNOWN_DOCUMENT_KEYS", f"{label}含未声明字段", name, definition, fields=extra,
                    )
        return value

    raise _parameter_error(
        "INVALID_PARAMETER_SCHEMA",
        f"参数 {name} 的 type={expected_type!r} 不受服务端支持",
        name,
        definition,
    )


def _stage_parameter_rule(definition: Mapping[str, Any], stage: str) -> Optional[Mapping[str, Any]]:
    rules = definition.get("_stageOverrides")
    if isinstance(rules, dict):
        rule = rules.get(stage)
        if isinstance(rule, dict):
            return rule
    return None


def _attach_stage_overrides(capability: Mapping[str, Any]) -> dict[str, dict[str, dict[str, Any]]]:
    """Merge stageRules.<stage>.<parameter> into per-parameter lookup table."""

    overrides: dict[str, dict[str, dict[str, Any]]] = {}
    stage_rules = capability.get("stageRules")
    if not isinstance(stage_rules, dict):
        return overrides
    for stage, rules in stage_rules.items():
        if stage in {"studyVariables", "controlledFields"} or not isinstance(rules, dict):
            continue
        for parameter, rule in rules.items():
            if isinstance(rule, dict):
                overrides.setdefault(parameter, {})[stage] = rule
    return overrides


def _extract_units(
    raw: Mapping[str, Any],
    name: str,
    value_object: Optional[Mapping[str, Any]],
    definition: Mapping[str, Any],
    policy: Mapping[str, Any],
) -> list[tuple[Any, str]]:
    """Collect declared units without converting anything."""

    declarations: list[tuple[Any, str]] = []
    if value_object is not None and value_object.get("unit") is not None:
        declarations.append((value_object["unit"], f"{name}.unit"))
    suffix = policy.get("fieldSuffix")
    if isinstance(suffix, str) and suffix and raw.get(f"{name}{suffix}") is not None:
        declarations.append((raw[f"{name}{suffix}"], f"{name}{suffix}"))

    units = raw.get("units")
    if isinstance(units, dict):
        if units.get(name) is not None:
            declarations.append((units[name], f"units.{name}"))
        if definition.get("unit") in {"solar_mass", "kg"} and units.get("mass") is not None:
            declarations.append((units["mass"], "units.mass"))
        if definition.get("unit") == "au":
            for key in ("length", "separation"):
                if units.get(key) is not None:
                    declarations.append((units[key], f"units.{key}"))

    unit_object = raw.get("unit")
    if isinstance(unit_object, dict):
        if unit_object.get(name) is not None:
            declarations.append((unit_object[name], f"unit.{name}"))
        if definition.get("unit") in {"solar_mass", "kg"} and unit_object.get("mass") is not None:
            declarations.append((unit_object["mass"], "unit.mass"))
        if definition.get("unit") == "au":
            for key in ("length", "separation"):
                if unit_object.get(key) is not None:
                    declarations.append((unit_object[key], f"unit.{key}"))
    return declarations


def validate_setup(
    experiment_id: str,
    variant_id: str = "",
    params: Optional[Mapping[str, Any]] = None,
    expected_revision: Optional[str] = None,
) -> dict[str, Any]:
    """Validate a complete/proposed setup against its published declaration.

    Args:
        experiment_id: Parent registry experiment id.
        variant_id: Exact child model id, or ``""`` for a parent-level capability.
        params: Candidate parameter object.  It is never mutated.
        expected_revision: Optional capability revision previously obtained via
            :func:`get_capability`.  A mismatch raises HTTP 409 ``STALE_STATE``.

    Returns:
        A new object containing normalized canonical ``params`` and version
        metadata.  Omitted optional parameters receive their declared defaults;
        required/study variables are never filled silently.

    Raises:
        CapabilityError: 404 for unknown experiment/variant/capability, 409 for
            a stale revision, and 422 for setup/unit/range/step errors.
    """

    capability = get_capability(experiment_id, variant_id)
    revision = capability["revision"]
    if expected_revision is not None:
        if not isinstance(expected_revision, str):
            raise CapabilityError(422, "INVALID_REVISION", "expected_revision 必须是字符串")
        if expected_revision != revision:
            raise CapabilityError(
                409,
                "STALE_STATE",
                "能力清单版本已变化，请重新获取参数定义后再配置",
                {
                    "expectedRevision": expected_revision,
                    "actualRevision": revision,
                    "currentRevision": revision,
                },
            )

    if params is None:
        raw: Mapping[str, Any] = {}
    elif isinstance(params, Mapping):
        raw = params
    else:
        raise CapabilityError(
            422,
            "INVALID_PARAMETERS",
            "params 必须是 JSON 对象",
            {"received": type(params).__name__},
        )

    definitions: dict[str, Mapping[str, Any]] = capability["parameters"]
    if len(raw) > MAX_PARAMETERS:
        raise CapabilityError(
            422,
            "TOO_MANY_PARAMETERS",
            f"参数数量超过上限 {MAX_PARAMETERS}",
            {"maxParameters": MAX_PARAMETERS},
        )

    policy = capability.get("unitPolicy") if isinstance(capability.get("unitPolicy"), dict) else {}
    rejected_fields = policy.get("rejectedFields") if isinstance(policy.get("rejectedFields"), dict) else {}
    for field, rule in rejected_fields.items():
        if field in raw and isinstance(rule, dict):
            raise CapabilityError(
                422,
                rule.get("code", "MASS_UNIT_MUST_BE_KG"),
                f"{field} 使用不受支持的克单位；请先换算并传入 {rule.get('target')}（kg）",
                {
                    "field": rule.get("target", field),
                    "receivedField": field,
                    "unit": rule.get("unit", "g"),
                    "expectedUnit": "kg",
                    "conversion": rule.get("conversion", "kg = g / 1000"),
                    "clamped": False,
                },
            )

    alias_to_canonical: dict[str, str] = {}
    for name, definition in definitions.items():
        if len(name) > MAX_PARAMETER_NAME:
            raise CapabilityError(503, "INVALID_CAPABILITY_SCHEMA", f"参数名过长：{name}")
        for alias in definition.get("aliases", []) if isinstance(definition.get("aliases"), list) else []:
            alias_to_canonical[alias] = name

    # 先识别声明的单位/距离元数据，避免把它们误报成未知实验参数。
    semantics = None
    distance_name = None
    for name, definition in definitions.items():
        candidate = definition.get("distanceSemantics")
        if isinstance(candidate, dict):
            semantics = candidate
            distance_name = name
            break

    known_metadata = {"units", "unit"}
    if isinstance(policy.get("fieldSuffix"), str):
        for name in definitions:
            known_metadata.add(f"{name}{policy['fieldSuffix']}")
    if semantics:
        for key in ("roleFields", "radiusFields"):
            values = semantics.get(key)
            if isinstance(values, list):
                known_metadata.update(values)

    recognized_keys = set(definitions) | set(alias_to_canonical) | known_metadata
    for key in raw:
        if not isinstance(key, str) or key not in recognized_keys:
            raise CapabilityError(
                422,
                "UNKNOWN_PARAMETER",
                f"未知参数 {key!r}；只接受能力声明中的规范字段或别名",
                {"field": key, "allowed": sorted(definitions)},
            )
    for key in ("units", "unit"):
        if key in raw and policy.get("unitsObject" if key == "units" else "objectForm") is not True:
            raise CapabilityError(
                422,
                "UNKNOWN_PARAMETER",
                f"当前能力不接受 {key!r} 单位包装；请直接使用规范数值字段",
                {"field": key, "allowed": sorted(definitions)},
            )

    # 单一 unit 字符串无法同时描述质量与距离；保持与双星数值核心一致的歧义提示。
    if "unit" in raw and not isinstance(raw["unit"], dict):
        unit = raw["unit"]
        expected_units = {definition.get("unit") for definition in definitions.values()}
        code = "AMBIGUOUS_UNIT" if unit in expected_units else "UNKNOWN_UNIT"
        raise CapabilityError(
            422,
            code,
            "单一 unit 不能同时指定质量与距离；请使用 units 对象或逐字段单位",
            {"field": "unit", "unit": unit, "expected": {
                name: definition.get("unit") for name, definition in definitions.items()
            }},
        )
    for key in ("units", "unit"):
        if key in raw and not isinstance(raw[key], dict):
            raise CapabilityError(
                422,
                "UNKNOWN_UNIT",
                f"{key} 必须是对象，例如按字段声明单位",
                {"field": key, "received": raw[key]},
            )

    # 将规范字段/别名归并，但不修改输入。
    supplied: dict[str, Any] = {}
    supplied_keys: dict[str, list[str]] = {}
    value_objects: dict[str, Mapping[str, Any]] = {}
    for name, definition in definitions.items():
        keys = [name]
        if isinstance(definition.get("aliases"), list):
            keys.extend(alias for alias in definition["aliases"] if isinstance(alias, str))
        present = [key for key in keys if key in raw]
        if not present:
            continue
        canonical_key = name if name in raw else present[0]
        value = raw[canonical_key]
        if (
            isinstance(value, dict)
            and policy.get("objectForm") is True
            and ("value" in value or "unit" in value)
        ):
            value_objects[name] = value
            if "value" not in value:
                raise _parameter_error(
                    "INVALID_NUMBER",
                    f"{name} 的对象形式必须包含 value",
                    name,
                    definition,
                )
            value = value["value"]
        supplied[name] = value
        supplied_keys[name] = present

        if len(present) > 1:
            values = [raw[key].get("value") if isinstance(raw[key], dict) else raw[key] for key in present]
            on_multiple = definition.get("aliasConflict", "reject_when_conflicting")
            conflict = on_multiple == "reject_when_multiple" or any(item != values[0] for item in values[1:])
            if conflict:
                code = "AMBIGUOUS_DISTANCE" if name == distance_name else "CONFLICTING_PARAMETER_ALIASES"
                raise CapabilityError(
                    422,
                    code,
                    f"字段 {name} 同时以 {present!r} 提供且存在歧义；请只保留规范字段 {name}",
                    {
                        "field": name,
                        "fields": present,
                        "values": values,
                        "expected": "use_only_one_distance_field" if name == distance_name else "consistent_alias_values",
                    },
                )

    # 单位只做明确声明校验，不做任何换算。
    for name, definition in definitions.items():
        declarations = _extract_units(raw, name, value_objects.get(name), definition, policy)
        distinct = []
        for unit, source in declarations:
            if unit not in [item[0] for item in distinct]:
                distinct.append((unit, source))
        if len(distinct) > 1:
            raise CapabilityError(
                422,
                "AMBIGUOUS_UNIT",
                f"{name} 在多个位置声明了冲突单位：{distinct!r}",
                {"field": name, "declarations": declarations, "expected": definition.get("unit")},
            )
        for unit, source in declarations:
            if unit != definition.get("unit"):
                raise CapabilityError(
                    422,
                    "UNKNOWN_UNIT",
                    f"{name} 的单位 {unit!r}（{source}）不受支持；必须使用 {definition.get('unit')}，"
                    "请先在模型边界明确换算",
                    {
                        "field": name,
                        "unit": unit,
                        "unitSource": source,
                        "expected": definition.get("unit"),
                        "implicitConversion": False,
                    },
                )

    stage_overrides = _attach_stage_overrides(capability)
    # 让标量校验读取当前阶段的特例；不修改注册表中的定义。
    for name, rules in stage_overrides.items():
        if name in definitions:
            merged = dict(definitions[name])
            merged["_stageOverrides"] = rules
            definitions = {**definitions, name: merged}

    stage_definition = definitions.get("stage")
    stage = raw.get("stage", stage_definition.get("default") if stage_definition else "")
    if "stage" in supplied:
        stage = supplied["stage"]
    if stage_definition is not None:
        stage = _validate_scalar("stage", stage_definition, stage, stage=str(stage))

    if semantics and distance_name:
        radius_fields = semantics.get("radiusFields", [])
        supplied_radius = next((field for field in radius_fields if field in raw), None)
        if supplied_radius:
            suffix = "" if distance_name not in supplied else "；不能把测量半径与中心间距同时作为 setup 输入"
            raise CapabilityError(
                422,
                "AMBIGUOUS_DISTANCE",
                f"收到单星轨道半径字段 {supplied_radius}，但需要的是两星中心间距 {distance_name}"
                + suffix
                + "；必须澄清距离是 d=r1+r2 还是某颗星的轨道半径",
                {
                    "field": distance_name,
                    "suppliedField": supplied_radius,
                    "distanceSupplied": distance_name in supplied,
                    "expected": "center_separation",
                },
            )
        role_fields = semantics.get("roleFields", [])
        role = next((raw[field] for field in role_fields if field in raw), None)
        if role is not None and role not in semantics.get("allowedRoles", []):
            raise CapabilityError(
                422,
                "AMBIGUOUS_DISTANCE",
                f"{distance_name} 的距离语义 {role!r} 不是两星中心间距；请先澄清",
                {"field": distance_name, "role": role, "expected": "center_separation"},
            )
    if semantics and distance_name and distance_name in supplied:
        role_fields = semantics.get("roleFields", [])
        role = next((raw[field] for field in role_fields if field in raw), None)
        if role is not None and role not in semantics.get("allowedRoles", []):
            raise CapabilityError(
                422,
                "AMBIGUOUS_DISTANCE",
                f"{distance_name} 的距离语义 {role!r} 不是两星中心间距；请先澄清",
                {"field": distance_name, "role": role, "expected": "center_separation"},
            )

    normalized: dict[str, Any] = {}
    for name, original_definition in capability["parameters"].items():
        definition = definitions[name]
        if name in supplied:
            value = supplied[name]
        else:
            stage_rule = _stage_parameter_rule(definition, str(stage))
            if stage_rule and "default" in stage_rule:
                value = stage_rule["default"]
            else:
                value = original_definition.get("default")

            required = original_definition.get("required") is True
            required_when = original_definition.get("requiredWhen")
            conditional_required = False
            reason = None
            if isinstance(required_when, list):
                for rule in required_when:
                    if isinstance(rule, dict) and rule.get("stage") == stage:
                        conditional_required = True
                        reason = rule.get("reason")
                        break
            if required or conditional_required:
                code = "MISSING_STUDY_VARIABLE" if conditional_required else "MISSING_PARAMETER"
                message = (
                    reason
                    or f"缺少必填参数 {name}（{original_definition.get('unit')}）；默认值不能冒充本次实验输入"
                )
                raise _parameter_error(
                    code,
                    message,
                    name,
                    original_definition,
                    stage=stage,
                    supplied=False,
                )

        if name in supplied and value is None:
            required_when = original_definition.get("requiredWhen")
            is_study = isinstance(required_when, list) and any(
                isinstance(rule, dict) and rule.get("stage") == stage for rule in required_when
            )
            if is_study:
                raise _parameter_error(
                    "MISSING_STUDY_VARIABLE",
                    f"stage={stage} 的研究变量 {name} 不能为 null",
                    name,
                    original_definition,
                    stage=stage,
                    supplied=value,
                )

        value = _validate_scalar(name, definition, value, stage=str(stage))

        if (
            name in supplied
            and original_definition.get("fixedByDefault") is True
            and value != original_definition.get("default")
        ):
            raise _parameter_error(
                original_definition.get("fixedErrorCode", "ADVANCED_PARAMETER_LOCKED"),
                f"{name} 是当前试点的固定实验条件，只允许默认值 {original_definition.get('default')}",
                name,
                original_definition,
                received=value,
                fixedValue=original_definition.get("default"),
            )

        stage_rule = _stage_parameter_rule(definition, str(stage))
        if (
            name in supplied
            and stage_rule
            and stage_rule.get("rejectOtherValues") is True
            and value not in stage_rule.get("allowedValues", [])
        ):
            raise _parameter_error(
                stage_rule.get("code", "STAGE_PARAMETER_CONFLICT"),
                f"stage={stage} 时参数 {name} 只允许 {stage_rule.get('allowedValues')!r}",
                name,
                original_definition,
                stage=stage,
                received=value,
                allowed=stage_rule.get("allowedValues"),
            )

        normalized[name] = value

    return {
        "ok": True,
        "experimentId": experiment_id,
        "variantId": variant_id,
        "contractVersion": capability["contractVersion"],
        "protocolVersion": capability["protocolVersion"],
        "revision": revision,
        "params": normalized,
    }


def registry_revision() -> str:
    """Return the SHA-256 digest of the exact generated registry bytes."""

    _, revision = _load_registry()
    return revision
