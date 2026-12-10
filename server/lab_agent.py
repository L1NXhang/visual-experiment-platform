"""Deterministic, allow-listed Agent workflow for the two lab pilots.

This is the weak-tool-model fallback.  It never evaluates model-generated code
or URLs: Chinese intent text is parsed only into the exact capability fields,
then the same validators as the HTTP action API are applied.  A proposal always
requires separate student confirmation before a browser run is accepted.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

try:
    import lab_runs
except ImportError:  # pragma: no cover - package execution
    from . import lab_runs

CART = "physics.student-07-acceleration-force-mass"
BINARY = "physics.solar-system"
TOOLS = (
    "search_experiments", "get_experiment_capabilities", "propose_setup",
    "configure_experiment", "run_experiment", "get_measurements", "compose_paper",
)

NUMBER = r"(-?\d+(?:\.\d+)?)"
ASSIGNMENT_INTENT = re.compile(r"设置为|设为|配置为|调到|调成|改成|=")
QUESTION_INTENT = re.compile(r"多少|为什么|什么|特点|规律|原理|公式|误差|注意事项|怎么|如何|是否|哪些")
CONTROL_INTENT = re.compile(r"设置|设为|调成|调到|改成|改为|配置|参数|运行|执行|开始|做一次|操作|重置|暂停|继续|恢复|单步|下一步|复位|加载|载入|选择|闭合|断开")
ROOT = Path(__file__).resolve().parent.parent


def _number(patterns: list[str], message: str) -> float | None:
    for pattern in patterns:
        match = re.search(pattern, message, re.I)
        if match:
            return float(match.group(1))
    return None


def parse_intent(message: str, experiment_id: str, variant_id: str = "") -> dict[str, Any]:
    text = message.strip()
    if QUESTION_INTENT.search(text) and not ASSIGNMENT_INTENT.search(text) \
            and not CONTROL_INTENT.search(text):
        return {"kind": "unrecognized", "message": "理论问题交给普通问答。"}
    if experiment_id == BINARY or "双星" in text:
        m1 = _number([rf"m[₁1]\s*=\s*{NUMBER}", rf"质量\s*1\s*(?:为|是)?\s*{NUMBER}"], text)
        m2 = _number([rf"m[₂2]\s*=\s*{NUMBER}", rf"质量\s*2\s*(?:为|是)?\s*{NUMBER}"], text)
        distance = _number([
            rf"(?:d|distance|间距|距离)\s*=\s*{NUMBER}\s*(?:au|天文单位)?",
            rf"(?:两星)?(?:中心)?间距\s*(?:为|是)?\s*{NUMBER}\s*(?:au|天文单位)",
        ], text)
        if any(token in text for token in ("半径", "r1", "r2", "r₁", "r₂")) and distance is None:
            return {"kind": "clarification",
                    "message": "请把 d 明确为两颗星的中心间距（d=r₁+r₂），不要只给其中一颗星的轨道半径。"}
        params = {}
        if m1 is not None:
            params["m1"] = m1
        if m2 is not None:
            params["m2"] = m2
        if distance is not None:
            params["distance"] = distance
        if not params:
            return {"kind": "clarification",
                    "message": "可以给出 m₁、m₂ 和两星中心间距 d，例如：m1=1.5，m2=1.0，d=1.2 au。"}
        if distance is None and any(token in text for token in ("d", "间距", "距离")):
            return {"kind": "clarification",
                    "message": "没有读懂两星中心间距 d。请明确写出例如 d=1.2 au；若是单颗星轨道半径，不能直接当作两星间距。"}
        return {"kind": "proposal", "experiment_id": BINARY, "variant_id": "M6", "params": params}

    if experiment_id == CART or any(word in text for word in ("小车", "加速度", "槽码", "纸带")):
        # Capture the explicit unit; no implicit g→kg conversion for bare m.
        mass_match = re.search(
            rf"(?:小车质量\s*(?:设置为|设为|为|是|=|约)?\s*|(?<![A-Za-z])m\s*=\s*){NUMBER}\s*(kg|千克|g|克)",
            text, re.I,
        )
        params: dict[str, Any] = {}
        if mass_match:
            value = float(mass_match.group(1))
            unit = mass_match.group(2).lower()
            params["cartMass"] = value / 1000 if unit in {"g", "克"} else value
        hanger_match = re.search(
            rf"(?:槽码质量|砝码质量|m′|mPrime)\s*(?:为|是|=)?\s*{NUMBER}\s*(kg|千克|g|克)",
            text, re.I,
        )
        if hanger_match:
            value = float(hanger_match.group(1))
            unit = hanger_match.group(2).lower()
            params["hangerMass"] = value / 1000 if unit in {"g", "克"} else value
        angle = _number([rf"(?:倾角|垫高角|角度|θ|theta)\s*(?:为|是|=)?\s*{NUMBER}\s*(?:°|度)?"], text)
        if angle is not None:
            params["rampAngle"] = angle
        if "平衡" in text:
            params["stage"] = "balance"
            params["hangerMass"] = 0
        elif "质量" in text and ("保持拉力" in text or "探究 a 与 m" in text or "探究加速度与质量" in text):
            params["stage"] = "mass"
            if "hangerMass" not in params:
                params["hangerMass"] = 0.05
        else:
            params["stage"] = "force"
            if "cartMass" not in params:
                params["cartMass"] = 0.2
            if "hangerMass" not in params:
                params["hangerMass"] = 0.05
        if not any(word in text for word in ("运行", "实验", "测", "配置", "探究", "设置", "做一次")):
            return {"kind": "explanation", "message": "可以让我按明确参数准备一次小车实验，例如：用 200 g 小车和 50 g 槽码运行。"}
        return {"kind": "proposal", "experiment_id": CART, "variant_id": "", "params": params}

    return {"kind": "unrecognized",
            "message": "当前受控实验支持小车加速度和双星 M6；一般原理问题可继续使用普通问答。"}


def _generic_capability_plan(database, user_id: int, message: str, experiment_id: str, variant_id: str,
                             data: dict[str, Any], project_root) -> dict[str, Any] | None:
    """Parse only fields declared by the selected capability.

    This deterministic fallback intentionally understands explicit field=value
    forms and Chinese labels.  Free-form model tool planning can propose the same
    canonical JSON later; neither path may invent a field or semantic action.
    """
    if not experiment_id:
        return None
    # The label pattern also matches "初速度是多少".  A question without an
    # explicit assignment/run verb must remain a theory question, not become
    # a proposal carrying only defaults or a spurious parse error.
    if not CONTROL_INTENT.search(message) or (
        QUESTION_INTENT.search(message) and not ASSIGNMENT_INTENT.search(message)
    ):
        return None
    candidates = [item for item in lab_runs.capabilities(project_root).values()
                  if item.get("experimentId") == experiment_id and item.get("variantId")]
    selected_by_name = []
    for item in candidates:
        aliases = {str(item.get("variantId") or ""), str(item.get("title") or "")}
        station = item.get("station") or {}
        if isinstance(station, dict):
            aliases.update(str(station.get(key) or "") for key in ("id", "name"))
        if any(alias and alias in message for alias in aliases):
            selected_by_name.append(item)
    try:
        capability = lab_runs.get_capability(project_root, experiment_id, variant_id)
    except lab_runs.LabError as error:
        if error.code != "CAPABILITY_NOT_FOUND" or variant_id:
            return None
        # Parent-level routes such as physics.solar-system and holo-phys-lab
        # open a child model by default.  Resolve a named child from the same
        # experiment instead of silently planning against the wrong schema.
        if not candidates:
            return None
        selected = selected_by_name
        if len(selected) != 1:
            # Preserve the original binary-model shortcut for an unqualified
            # parent-level m1/m2/d request; named other models still resolve.
            if experiment_id == BINARY and not selected:
                return None
            return {
                "kind": "clarification", "action": None, "tools": ["propose_setup"],
                "message": "这个实验包含多个子模型/实验站。请先在实验页打开目标子模型，或在指令中写明完整名称后再设置参数。",
            }
        capability = selected[0]
        variant_id = capability["variantId"]
    else:
        named_other = [item for item in selected_by_name
                       if item.get("variantId") != capability.get("variantId")]
        if named_other:
            names = "、".join(str(item.get("title") or item.get("variantId")) for item in named_other[:3])
            return {
                "kind": "clarification", "action": None, "tools": ["propose_setup"],
                "message": f"当前打开的是“{capability.get('title') or variant_id}”，但指令提到了“{names}”。请先切换到目标实验站，再执行这条指令。",
            }
    if experiment_id == CART or (experiment_id == BINARY and variant_id == "M6"):
        return None
    params: dict[str, Any] = {}
    unknown: list[str] = []
    for name, definition in capability.get("parameters", {}).items():
        labels = [name, *definition.get("aliases", [])]
        label = definition.get("label")
        if label:
            labels.append(label)
        found = False
        for candidate in labels:
            if not candidate:
                continue
            pattern = rf"(?<![A-Za-z0-9_]){re.escape(str(candidate))}\s*(?:设置为|设为|为|是|=|：|:)\s*(\"[^\"]+\"|'[^']+'|-?\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_.-]*|[\u4e00-\u9fff][\u4e00-\u9fffA-Za-z0-9_.-]{{0,30}})"
            match = re.search(pattern, message, re.I)
            if not match:
                continue
            raw = match.group(1)
            if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in {"'", '"'}:
                raw = raw[1:-1]
            kind = definition.get("type")
            value: Any = raw
            if kind in {"number", "integer"}:
                try:
                    value = float(raw) if kind == "number" else int(raw)
                except ValueError:
                    unknown.append(name)
                    continue
                unit = definition.get("unit", "")
                unit_match = re.match(rf"\s*{re.escape(raw)}\s*([^\s，。；,;]+)", message[match.start():])
                if unit_match and unit in {"kg", "g"}:
                    suffix = unit_match.group(1)
                    if suffix in {"g", "克"} and unit == "kg":
                        value /= 1000
                    elif suffix not in {"kg", "千克", "g", "克", "m/s", "m/s²", "m/s^2", "N", "degree", "°", "度"}:
                        return {"kind": "clarification", "action": None, "tools": ["propose_setup"],
                                "message": f"参数 {label or name} 的单位 {suffix!r} 不明确；请使用 {unit}。我不会自动猜单位或换算。"}
            elif kind == "boolean":
                if raw.lower() in {"true", "开"}:
                    value = True
                elif raw.lower() in {"false", "关"}:
                    value = False
                else:
                    unknown.append(name)
                    continue
            elif definition.get("enum"):
                allowed = definition["enum"]
                if raw not in allowed:
                    # Chinese enumLabels are presentation labels only.
                    labels_map = definition.get("enumLabels") or {}
                    reverse = {str(v): key for key, v in labels_map.items()}
                    if raw in reverse and reverse[raw] in allowed:
                        value = reverse[raw]
                    else:
                        unknown.append(name)
                        continue
                else:
                    value = raw
            params[name] = value
            found = True
            break
        if found:
            continue
    if unknown:
        return {"kind": "clarification", "action": None, "tools": ["propose_setup"],
                "message": f"有参数值无法按能力清单解析：{'、'.join(unknown)}。请给出允许的数值或选项。"}
    if not params:
        # Semantic actions are also capability-declared; never infer an
        # arbitrary method from model-generated text.
        action_words = {
            "reset": ("重置", "重新开始"), "pause": ("暂停",),
            "resume": ("继续", "恢复", "发射", "接通电源"),
            "step": ("单步", "前进一步", "下一步"),
            "load_sample": ("加载示例", "载入示例", "示例电路", "样例电路"),
        }
        for name, action in capability.get("semanticActions", {}).items():
            label = action.get("label", name)
            words = (name, label, *action_words.get(name, ()))
            if not any(word and word in message for word in words):
                continue
            if not isinstance(action, dict) or not action.get("actionType"):
                continue
            schema = action.get("argsSchema") or {}
            properties = schema.get("properties") or {}
            required_args = schema.get("requiredKeys") or schema.get("required") or []
            args = {}
            invalid_args = []
            for arg_name, rule in properties.items():
                if not isinstance(rule, dict):
                    continue
                pattern = rf"(?<![A-Za-z0-9_]){re.escape(arg_name)}\s*(?:设置为|设为|为|是|=|：|:)\s*(\"[^\"]+\"|'[^']+'|-?\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_.-]*)"
                match = re.search(pattern, message, re.I)
                if not match:
                    continue
                raw_arg = match.group(1).strip("'\"")
                if rule.get("enum") and raw_arg not in rule["enum"]:
                    invalid_args.append(arg_name)
                    continue
                if rule.get("type") in {"number", "integer"}:
                    try:
                        raw_arg = float(raw_arg) if rule["type"] == "number" else int(raw_arg)
                    except ValueError:
                        invalid_args.append(arg_name)
                        continue
                elif rule.get("type") == "boolean":
                    if raw_arg.lower() in {"true", "开", "闭合"}:
                        raw_arg = True
                    elif raw_arg.lower() in {"false", "关", "断开"}:
                        raw_arg = False
                    else:
                        invalid_args.append(arg_name)
                        continue
                args[arg_name] = raw_arg
            missing_args = [key for key in required_args if key not in args]
            if invalid_args or missing_args:
                hints = "、".join(f"{key}（允许：{', '.join(rule.get('enum', []))}）"
                                  for key, rule in properties.items() if key in invalid_args and rule.get("enum"))
                return {"kind": "clarification", "action": None, "tools": ["propose_setup"],
                        "message": f"动作“{label}”还需要明确参数：{'、'.join(missing_args + invalid_args)}。{hints} 请使用字段名=值，或直接在控制面板填写。"}
            payload = {
                "experiment_id": experiment_id, "variant_id": variant_id,
                "params": data.get("current_params") or capability.get("defaultParams") or {
                    key: definition["default"] for key, definition in capability.get("parameters", {}).items()
                    if "default" in definition
                },
                "args": args,
                "conversation_id": data.get("conversation_id"),
                "turn_id": data.get("turn_id"),
                "expected_revision": data.get("expected_revision"),
                "client_request_id": data.get("client_request_id"),
                "action_type": action["actionType"], "semantic_action": name,
            }
            try:
                proposed = lab_runs.create_action(database, user_id, payload, project_root)
            except lab_runs.LabError as error:
                return {"kind": "clarification", "action": None, "tools": ["propose_setup"],
                        "error": error.code, "details": error.details, "message": error.message}
            return {"kind": "action_proposal", "action": proposed, "tools": ["propose_setup"],
                    "message": f"准备执行“{label}”。请核对后确认；未确认前不会操作实验。"}
        return {"kind": "clarification", "action": None, "tools": ["propose_setup"],
                "message": "请明确要设置的实验参数或动作，例如“初速度=2.2 m/s，高度=0.65 m”或“重置实验”；也可以直接使用控制面板。"}
    payload = {
        "experiment_id": experiment_id, "variant_id": variant_id,
        "params": params, "conversation_id": data.get("conversation_id"),
        "turn_id": data.get("turn_id"),
        "expected_revision": data.get("expected_revision"),
        "client_request_id": data.get("client_request_id"),
        "action_type": "configure_and_run",
    }
    try:
        action = lab_runs.create_action(database, user_id, payload, project_root)
    except lab_runs.LabError as error:
        fields = "、".join(item.get("field", "") for item in (error.details.get("errors") or []) if item.get("field"))
        return {"kind": "clarification", "action": None, "tools": ["propose_setup"],
                "error": error.code, "details": error.details,
                "message": f"这套参数还不能执行：{error.message}{('（' + fields + '）') if fields else ''}。请调整后重试。"}
    return {"kind": "action_proposal", "action": action, "tools": ["propose_setup"],
            "message": "我已按该实验的能力清单生成方案。请核对参数，然后点击“应用并运行”；确认前不会操作实验。"}


def plan(database, user_id: int, data: dict[str, Any], project_root) -> dict[str, Any]:
    message = data.get("message")
    if not isinstance(message, str) or not message.strip() or len(message) > 4000:
        raise lab_runs.LabError(400, "INVALID_MESSAGE", "请提供 1-4000 字的实验指令")
    experiment_id = str(data.get("experiment_id") or "")
    variant_id = str(data.get("variant_id") or "")
    generic = _generic_capability_plan(database, user_id, message, experiment_id, variant_id, data, project_root)
    if generic is not None:
        return generic
    intent = parse_intent(message, experiment_id, variant_id)
    if intent["kind"] != "proposal":
        return {**intent, "action": None, "tools": []}
    payload = {
        "experiment_id": intent["experiment_id"], "variant_id": intent["variant_id"],
        "params": intent["params"], "conversation_id": data.get("conversation_id"),
        "turn_id": data.get("turn_id"),
        "expected_revision": data.get("expected_revision"),
        "client_request_id": data.get("client_request_id"),
        "action_type": "configure_and_run",
    }
    try:
        action = lab_runs.create_action(database, user_id, payload, project_root)
    except lab_runs.LabError as error:
        details = error.details or {}
        errors = details.get("errors") or []
        fields = "、".join(item.get("field", "") for item in errors if item.get("field"))
        return {
            "kind": "clarification", "action": None, "tools": ["propose_setup"],
            "error": error.code, "details": details,
            "message": f"这套参数还不能运行：{error.message}{('（' + fields + '）') if fields else ''}。请调整条件或改为理论分析。",
        }
    return {
        "kind": "action_proposal", "action": action, "tools": ["propose_setup"],
        "message": "我已按能力清单生成实验方案。请确认参数后点击“应用并运行”；未确认前不会操作实验。",
    }


def explain(run: dict[str, Any]) -> str:
    experiment_id = run["experiment_id"]
    measurements = run.get("measurements", {})

    def value(name):
        item = measurements.get(name)
        if isinstance(item, dict):
            return item.get("value")
        return item

    if experiment_id == CART:
        model, diff, fit = value("accelerationModel"), value("accelerationByDifference"), value("accelerationByFit")
        points = value("countingPoints") or {}
        if isinstance(points, dict):
            count = points.get("count", points.get("value"))
            step = points.get("timeStepSeconds")
        else:
            count, step = None, None
        lines = ["先看本次客户端仿真的证据："]
        if model is not None:
            lines.append(f"模型加速度为 {model:.4g} m/s²。")
        if diff is not None:
            lines.append(f"逐差法得到 {diff:.4g} m/s²，v–t 拟合得到 "
                         f"{fit:.4g} m/s²。" if fit is not None else f"逐差法得到 {diff:.4g} m/s²。")
        elif fit is not None:
            lines.append(f"v–t 拟合得到 {fit:.4g} m/s²。")
        else:
            lines.append("计数点不足，本次没有伪造逐差或拟合加速度；请补充纸带数据或调整参数后重测。")
        if count is not None:
            lines.append(f"取得 {count} 个计数点，计数时间步长 {step if step is not None else '见读数'} s。")
        params = run.get("params", {})
        if params.get("hangerMass", 0) > params.get("cartMass", 1) / 5:
            lines.append("槽码质量超过小车质量的 1/5，把槽码重力直接当作细绳拉力的近似偏差会较明显。")
        lines.append("这些是仿真纸带的虚拟测量，不是权威实测；可改变拉力或小车质量继续验证控制变量法。")
        return "\n".join(lines)
    capability = None
    try:
        # explain receives only a stored run; use its declared labels without
        # making explanations depend on a live browser session.
        capability = lab_runs.get_capability(ROOT, experiment_id, run.get("variant_id", ""))
    except (lab_runs.LabError, TypeError):
        capability = None
    if capability:
        labels = {name: definition.get("label") or name
                  for name, definition in capability.get("measurements", {}).items()}
        preferred = capability.get("preferredMeasurements") or list(measurements)[:6]
        lines = ["本次客户端仿真的读数："]
        for name in preferred:
            item = measurements.get(name)
            if item is None:
                continue
            raw = item.get("value") if isinstance(item, dict) else item
            unit = item.get("unit", "") if isinstance(item, dict) else ""
            if raw is None:
                reason = item.get("reason") or item.get("status") or "数据不足"
                lines.append(f"{labels.get(name, name)}：{reason}（未伪造数值）。")
            elif isinstance(raw, (int, float)):
                lines.append(f"{labels.get(name, name)}：{raw:.6g} {unit}".rstrip())
            else:
                lines.append(f"{labels.get(name, name)}：{raw} {unit}".rstrip())
        lines.append("以上是客户端模型/虚拟测量报告，不是权威实测；请结合实验条件、误差来源和模型边界解释。")
        return "\n".join(lines)
    if experiment_id == BINARY:
        r1, r2, period = value("radius1"), value("radius2"), value("period")
        ratio = value("radiusRatio")
        lines = ["本次双星解析模型的结果："]
        if r1 is not None and r2 is not None:
            lines.append(f"r₁={r1:.4g} au，r₂={r2:.4g} au，半径比 r₁/r₂={ratio:.4g}。")
        if period is not None:
            lines.append(f"两星周期相同，真实物理周期约 {period / 31557600:.4g} 地球年；角速度相同。")
        lines.append("结果来自匀速圆周双星近似，画面动画周期没有参与计算；交换质量会使两星半径对调而周期不变。")
        return "\n".join(lines)
    return "运行记录已保存。该结果为客户端仿真报告，请结合实验条件与误差来源解释。"
