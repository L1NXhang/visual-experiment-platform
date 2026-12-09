"""Deterministic, allow-listed Agent workflow for the two lab pilots.

This is the weak-tool-model fallback.  It never evaluates model-generated code
or URLs: Chinese intent text is parsed only into the exact capability fields,
then the same validators as the HTTP action API are applied.  A proposal always
requires separate student confirmation before a browser run is accepted.
"""

from __future__ import annotations

import re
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


def _number(patterns: list[str], message: str) -> float | None:
    for pattern in patterns:
        match = re.search(pattern, message, re.I)
        if match:
            return float(match.group(1))
    return None


def parse_intent(message: str, experiment_id: str, variant_id: str = "") -> dict[str, Any]:
    text = message.strip()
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


def plan(database, user_id: int, data: dict[str, Any], project_root) -> dict[str, Any]:
    message = data.get("message")
    if not isinstance(message, str) or not message.strip() or len(message) > 4000:
        raise lab_runs.LabError(400, "INVALID_MESSAGE", "请提供 1-4000 字的实验指令")
    experiment_id = str(data.get("experiment_id") or "")
    variant_id = str(data.get("variant_id") or "")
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
