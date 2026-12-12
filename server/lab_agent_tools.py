"""Persistent autonomous tool calling for one already-open experiment.

The model chooses tools and fills arguments. lab_runs validators remain the
only authority on legality. A tool never executes browser code: a confirmed
action is handed to the browser, and its receipt resumes the model loop.
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any

try:
    import agent
    import lab_runs
except ImportError:  # pragma: no cover - package execution
    from . import agent, lab_runs

MAX_STEPS = 6
MAX_TOTAL_STEPS = 24
MAX_TOOL_RESULT_CHARS = 8000
DEMO_WORDS = ("演示", "自动", "自主", "直接跑", "自己跑", "帮我跑")
SESSION_COLUMNS = {
    "answer": "TEXT NOT NULL DEFAULT ''",
    "action_seq": "INTEGER NOT NULL DEFAULT 0",
    "expected_revision": "INTEGER",
    "revision": "INTEGER NOT NULL DEFAULT 0",
}


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def demo_requested(message: str) -> bool:
    text = message.strip()
    manual_only = any(word in text for word in (
        "不要自动", "别自动", "禁止自动", "不能自动", "不得自动",
        "不要自主", "别自主", "手动确认", "我自己确认", "我要点确认",
    ))
    # Only negate the execution mode itself.  "请直接演示……不要出题" must
    # remain autonomous; a global search for "不要" would disable it.
    if re.search(r"(?:不要|不用|别|禁止|不能|不得|先不|暂不)\s*"
                 r"(?:自动|自主|直接|自己|演示)", text):
        return False
    return any(word in text for word in DEMO_WORDS)


def ensure_schema(connection) -> None:
    connection.execute(
        """CREATE TABLE IF NOT EXISTS agent_lab_sessions(
               id TEXT PRIMARY KEY,
               user_id INTEGER NOT NULL,
               experiment_id TEXT NOT NULL,
               variant_id TEXT NOT NULL DEFAULT '',
               conversation_id INTEGER,
               turn_id TEXT,
               client_request_id TEXT,
               expected_revision INTEGER,
               revision INTEGER NOT NULL DEFAULT 0,
               messages_json TEXT NOT NULL DEFAULT '[]',
               trace_json TEXT NOT NULL DEFAULT '[]',
               status TEXT NOT NULL DEFAULT 'running',
               pending_action_id TEXT,
               run_id TEXT,
               auto_demo INTEGER NOT NULL DEFAULT 0,
               steps INTEGER NOT NULL DEFAULT 0,
               created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL
           )"""
    )
    existing = {row["name"] for row in connection.execute(
        "PRAGMA table_info(agent_lab_sessions)")}
    for name, declaration in SESSION_COLUMNS.items():
        if name not in existing:
            connection.execute(
                f"ALTER TABLE agent_lab_sessions ADD COLUMN {name} {declaration}")
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_agent_lab_sessions_user"
        " ON agent_lab_sessions(user_id, updated_at DESC)")


def _describe(definition: dict[str, Any]) -> str:
    parts: list[str] = []
    if definition.get("label"):
        parts.append(str(definition["label"]))
    unit = definition.get("unit")
    if unit and unit != "dimensionless":
        parts.append(f"单位 {unit}")
    if "default" in definition:
        parts.append(f"默认 {definition['default']}")
    if definition.get("step"):
        parts.append(f"步长 {definition['step']}")
    aliases = definition.get("aliases")
    if isinstance(aliases, list) and aliases:
        parts.append("别名 " + "、".join(str(item) for item in aliases))
    if definition.get("fixedByDefault"):
        parts.append("固定条件，不允许修改，不要为此调用 propose_setup")
    return "；".join(parts)


def _schema(definition: Any) -> dict[str, Any]:
    if not isinstance(definition, dict):
        return {"type": "object"}
    kind = definition.get("type")
    types = {
        "number": "number", "integer": "integer", "string": "string",
        "boolean": "boolean", "object": "object", "array": "array",
    }
    schema: dict[str, Any] = {"type": types.get(kind, "string")}
    if isinstance(definition.get("enum"), list):
        schema["enum"] = list(definition["enum"])
    if kind in {"number", "integer"}:
        for source, target in (("min", "minimum"), ("max", "maximum")):
            value = definition.get(source)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                schema[target] = value
    if kind == "object":
        properties = definition.get("properties")
        if isinstance(properties, dict):
            schema["properties"] = {name: _schema(rule) for name, rule in properties.items()}
        if definition.get("additionalProperties") is False:
            schema["additionalProperties"] = False
    if kind == "array" and isinstance(definition.get("items"), dict):
        schema["items"] = _schema(definition["items"])
    description = _describe(definition)
    if description:
        schema["description"] = description
    return schema


def capability_summary(capability: dict[str, Any]) -> dict[str, Any]:
    parameters: dict[str, Any] = {}
    for name, definition in (capability.get("parameters") or {}).items():
        if not isinstance(definition, dict):
            continue
        item: dict[str, Any] = {
            "type": definition.get("type"),
            "label": definition.get("label"),
            "unit": definition.get("unit"),
            "description": definition.get("description"),
        }
        for key in ("default", "min", "max", "step", "enum"):
            if key in definition:
                item[key] = definition[key]
        if definition.get("fixedByDefault"):
            item["locked"] = True
        parameters[name] = item
    actions: dict[str, Any] = {}
    for name, definition in (capability.get("semanticActions") or {}).items():
        if not isinstance(definition, dict):
            continue
        actions[name] = {
            "actionType": definition.get("actionType"),
            "label": definition.get("label"),
            "argsSchema": definition.get("argsSchema") or {},
        }
    measurements: dict[str, Any] = {}
    for name, definition in (capability.get("measurements") or {}).items():
        measurements[name] = (
            {"label": definition.get("label"), "unit": definition.get("unit")}
            if isinstance(definition, dict) else {}
        )
    return {
        "experimentId": capability.get("experimentId"),
        "variantId": capability.get("variantId"),
        "title": capability.get("title"),
        "parameters": parameters,
        "semanticActions": actions,
        "measurements": measurements,
        "preferredMeasurements": capability.get("preferredMeasurements") or [],
    }


def tool_schemas(capability: dict[str, Any]) -> list[dict[str, Any]]:
    parameters = capability.get("parameters") or {}
    properties = {
        name: _schema(definition)
        for name, definition in parameters.items() if isinstance(definition, dict)
    }
    semantic = capability.get("semanticActions") or {}
    action_names = sorted(name for name, definition in semantic.items() if isinstance(definition, dict))
    tools: list[dict[str, Any]] = [
        {"type": "function", "function": {
            "name": "get_experiment_capability",
            "description": "读取当前实验的能力清单：可设参数、可用动作、可读测量。",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        }},
        {"type": "function", "function": {
            "name": "propose_setup",
            "description": "按能力清单提交一次配置并运行方案。只能填写能力清单声明的参数。"
                           "提交后等待浏览器执行，不要在没有运行回执时声称已经运行。",
            "parameters": {"type": "object", "properties": properties,
                            "additionalProperties": False},
        }},
    ]
    if action_names:
        tools.append({"type": "function", "function": {
            "name": "run_semantic_action",
            "description": "提交当前实验已声明的语义动作，例如重置、暂停、继续、单步、加载示例。"
                           "提交后等待浏览器执行回执。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": action_names,
                               "description": "动作名，必须来自能力清单"},
                    "args": {"type": "object",
                             "description": "动作参数，按该动作的 argsSchema 填写；没有参数时留空对象"},
                },
                "required": ["action"], "additionalProperties": False,
            },
        }})
    tools.extend([
        {"type": "function", "function": {
            "name": "read_measurements",
            "description": "读取当前实验最近一次成功保存运行的真实读数。",
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        }},
        {"type": "function", "function": {
            "name": "generate_practice",
            "description": "基于本次真实运行的参数和读数生成 AI 练习题。没有运行记录时不可编造数据题。",
            "parameters": {
                "type": "object",
                "properties": {
                    "question_count": {"type": "integer", "minimum": 1, "maximum": 8,
                                       "description": "题目数量，默认 3"},
                },
                "additionalProperties": False,
            },
        }},
    ])
    return tools


def system_prompt(capability: dict[str, Any], demo: bool) -> str:
    title = capability.get("title") or capability.get("experimentId")
    mode = (
        "学生明确要求自动演示：动作通过校验后系统会代为确认并交给浏览器执行；"
        "收到浏览器成功回执前，不得说实验已经完成。"
        if demo else
        "默认模式：只能创建待学生确认的方案，不得声称实验已经运行。"
    )
    return (
        "你是中学物理与化学实验的操作助手，只能通过提供的工具操作当前实验。"
        f"当前实验：{title}。"
        "规则：1) 只能填写能力清单声明的字段和取值，不要臆造字段或动作；"
        "2) 工具返回错误码时，据此改正参数或向学生提问，不要绕过；"
        "3) 学生没有给出明确数值且无法使用合法默认值时先提问，不要猜测；"
        "4) 解释只能引用运行记录或浏览器回执中的真实读数，缺失就说明缺失，不要编造；"
        "5) 读数来自浏览器端仿真，不是权威实测；"
        "6) 一次只提交一个需要浏览器执行的动作，然后等待回执。"
        f"{mode}"
        "最后用简洁中文说明你做了什么、读到什么、还差什么。"
    )


def _trim(value: Any) -> Any:
    text = json.dumps(value, ensure_ascii=False)
    if len(text) <= MAX_TOOL_RESULT_CHARS:
        return value
    return {"truncated": True, "preview": text[:MAX_TOOL_RESULT_CHARS]}


def _row(database, session_id: str, user_id: int | None = None):
    with database.connect() as connection:
        ensure_schema(connection)
        if user_id is None:
            row = connection.execute(
                "SELECT * FROM agent_lab_sessions WHERE id=?", (session_id,)).fetchone()
        else:
            row = connection.execute(
                "SELECT * FROM agent_lab_sessions WHERE id=? AND user_id=?",
                (session_id, user_id)).fetchone()
    if row is None:
        raise lab_runs.LabError(404, "AGENT_SESSION_NOT_FOUND", "Agent 实验会话不存在")
    return row


def _save(database, session_id: str, *, expected_status: str | None = None,
          expected_revision: int | None = None, **values) -> bool:
    values["updated_at"] = now()
    columns = ", ".join(f"{name}=?" for name in values)
    where = "id=?"
    parameters: list[Any] = [*values.values(), session_id]
    if expected_status is not None:
        where += " AND status=?"
        parameters.append(expected_status)
    if expected_revision is not None:
        where += " AND revision=?"
        parameters.append(expected_revision)
    columns += ", revision=revision+1"
    with database.connect() as connection:
        ensure_schema(connection)
        cursor = connection.execute(
            f"UPDATE agent_lab_sessions SET {columns} WHERE {where}", parameters)
        return cursor.rowcount == 1


def _latest_run(database, user_id: int, experiment_id: str, variant_id: str):
    with database.connect() as connection:
        lab_runs.ensure_schema(connection)
        row = connection.execute(
            """SELECT * FROM experiment_runs
               WHERE user_id=? AND experiment_id=?
                 AND (variant_id=? OR variant_id IS NULL OR variant_id='')
               ORDER BY created_at DESC LIMIT 1""",
            (user_id, experiment_id, variant_id),
        ).fetchone()
    return lab_runs.serialize_run(row) if row else None


def _run_payload(run: dict[str, Any]) -> dict[str, Any]:
    return {
        "run_id": run["run_id"], "params": run["params"],
        "measurements": run["measurements"], "status": run["status"],
        "created_at": run["created_at"], "authority": run["authority"],
    }


def _create(context: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    session = context["session"]
    action_seq = int(session["action_seq"] or 0) + 1
    with context["database"].connect() as connection:
        connection.execute(
            "UPDATE agent_lab_sessions SET action_seq=? WHERE id=?",
            (action_seq, session["id"]))
    request_base = session["client_request_id"] or session["id"]
    payload["client_request_id"] = f"{request_base}-tool-{action_seq}"
    try:
        action = lab_runs.create_action(
            context["database"], session["user_id"], payload, context["project_root"])
    except lab_runs.LabError as error:
        return {"ok": False, "code": error.code, "message": error.message,
                "details": error.details}
    action["autonomous_session_id"] = session["id"]
    action["auto_execute"] = False
    if session["auto_demo"]:
        try:
            action = lab_runs.confirm_action(
                context["database"], session["user_id"], action["id"],
                {"confirmed": True, "expected_revision": action.get("expected_revision")})
            action["autonomous_session_id"] = session["id"]
            action["auto_execute"] = action["state"] == "confirmed"
        except lab_runs.LabError as error:
            return {"ok": False, "code": error.code, "message": error.message,
                    "details": error.details, "action_id": action["id"]}
    return {
        "ok": True, "action_id": action["id"], "state": action["state"],
        "params": action["params"], "args": action["args"],
        "confirmation_required": action["confirmation_required"],
        "auto_execute": action["auto_execute"],
        "execution": "waiting_for_browser" if action["auto_execute"] else "waiting_for_student",
    }


def _practice(context: dict[str, Any], arguments: dict[str, Any]) -> dict[str, Any]:
    run = context.get("latest_run")
    if run is None:
        run = _latest_run(context["database"], context["session"]["user_id"],
                          context["experiment_id"], context["variant_id"])
    receipt = context.get("receipt") or {}
    stored = _latest_run(context["database"], context["session"]["user_id"],
                         context["experiment_id"], context["variant_id"])
    current_run = receipt.get("run_id") and receipt.get("saved") is True
    if current_run:
        if stored is None or stored.get("run_id") != receipt["run_id"] \
                or stored.get("action_id") != receipt.get("action_id") \
                or stored.get("status") != "succeeded":
            return {"ok": False, "code": "RUN_NOT_FOUND",
                    "message": "本次 runId 没有对应的已保存成功记录，不能据此出题。"}
    elif context.get("allow_history") and stored and stored.get("status") == "succeeded":
        # A new session may explicitly reference the latest saved run when
        # the student asks for "最近一次/上次".  It is labeled historical.
        receipt = {"run_id": stored["run_id"], "saved": True}
    else:
        return {"ok": False, "code": "RUN_NOT_SAVED",
                "message": "出题只能使用本次已成功保存的运行；若要引用历史运行，请明确说“根据最近一次已保存运行”。"}
    run = stored
    count = arguments.get("question_count", 3)
    if not isinstance(count, int) or isinstance(count, bool) or not 1 <= count <= 8:
        return {"ok": False, "code": "INVALID_QUESTION_COUNT",
                "message": "question_count 必须是 1-8 的整数。"}
    if context.get("generate_paper") is None:
        return {"ok": False, "code": "PRACTICE_UNAVAILABLE", "message": "出题功能未配置。"}
    capability = context["capability"]
    experiment_context = json.dumps({
        "run_id": run["run_id"], "params": run["params"],
        "measurements": run["measurements"],
        "note": "题目只能使用这些真实仿真参数与读数；数值计算保持一致，不得编造未出现的测量。",
    }, ensure_ascii=False)
    sources = []
    knowledge = context.get("knowledge")
    if knowledge is not None:
        sources = agent.retrieve_sources(
            knowledge, f"{capability.get('title')} 实验练习",
            experiment_id=context["experiment_id"], limit=4)
    paper = context["generate_paper"](
        topic=f"{capability.get('title') or context['experiment_id']} · 本次实验数据分析",
        experiment_id=context["experiment_id"], question_count=count,
        difficulty="medium", sources=sources, experiment_context=experiment_context)
    paper["ai_generated"] = True
    paper["practice_kind"] = "run_grounded"
    paper["run_id"] = run["run_id"]
    paper["historical"] = not current_run
    return {"ok": True, "paper": paper, "run_id": run["run_id"],
            "historical": not current_run,
            "notice": "AI 练习，不属于审核题库；请结合教材核对。"
                      + ("题目引用最近一次历史运行，不是本次刚执行的实验。" if not current_run else "")}


def _execute(name: Any, arguments: dict[str, Any], context: dict[str, Any]) -> dict[str, Any]:
    capability = context["capability"]
    session = context["session"]
    if name == "get_experiment_capability":
        return {"ok": True, "capability": capability_summary(capability)}
    if name == "propose_setup":
        if session["pending_action_id"]:
            return {"ok": False, "code": "ACTION_ALREADY_PENDING",
                    "message": "上一个动作还在等待学生确认或浏览器执行，完成后再提交新动作。"}
        if not arguments:
            return {"ok": False, "code": "EMPTY_PARAMETERS",
                    "message": "至少要提供一个能力清单里声明的参数。"}
        return _create(context, {**context["base"], "params": arguments,
                                "action_type": "configure_and_run"})
    if name == "run_semantic_action":
        if session["pending_action_id"]:
            return {"ok": False, "code": "ACTION_ALREADY_PENDING",
                    "message": "上一个动作还在等待学生确认或浏览器执行，完成后再提交新动作。"}
        semantic = capability.get("semanticActions") or {}
        action_name = arguments.get("action")
        definition = semantic.get(action_name) if isinstance(action_name, str) else None
        if not isinstance(definition, dict):
            return {"ok": False, "code": "UNKNOWN_SEMANTIC_ACTION",
                    "message": "该实验没有声明这个动作。"}
        action_type = definition.get("actionType")
        if action_type is None and action_name in lab_runs.ALLOWED_ACTION_TYPES:
            action_type = action_name
        args = arguments.get("args")
        return _create(context, {
            **context["base"], "action_type": action_type, "semantic_action": action_name,
            "args": args if isinstance(args, dict) else {},
        })
    if name == "read_measurements":
        receipt = context.get("receipt") or {}
        if receipt.get("run_id"):
            session = _row(context["database"], session["id"])
            stored = _latest_run(context["database"], session["user_id"],
                                 context["experiment_id"], context["variant_id"])
            if stored and stored.get("run_id") == receipt["run_id"] \
                    and stored.get("action_id") == receipt.get("action_id"):
                payload = _run_payload(stored)
                payload["saved"] = True
                return {"ok": True, "run": payload}
            return {"ok": True, "run": {
                "run_id": receipt["run_id"],
                "measurements": receipt.get("measurements") or {},
                "status": "succeeded", "saved": False,
                "warning": "本次浏览器运行尚未保存到账号；以下仅是执行回执读数，不能用于出题。",
                "authority": "client_simulation_report",
            }}
        if context.get("allow_history"):
            stored = _latest_run(context["database"], session["user_id"],
                                 context["experiment_id"], context["variant_id"])
            if stored and stored.get("status") == "succeeded":
                payload = _run_payload(stored)
                payload["historical"] = True
                payload["warning"] = "这是最近一次已保存的历史运行，不是本次新执行的实验。"
                return {"ok": True, "run": payload}
        return {"ok": True, "run": None,
                "message": "当前还没有本次运行回执。请先完成并保存实验；若要引用最近一次历史运行，请明确说明。"}
    if name == "generate_practice":
        return _practice(context, arguments)
    return {"ok": False, "code": "UNKNOWN_TOOL", "message": "没有这个工具。"}


def _response(database, session_id: str, user_id: int | None = None) -> dict[str, Any]:
    row = _row(database, session_id, user_id)
    action = None
    if row["pending_action_id"]:
        try:
            action = lab_runs.get_action(database, row["user_id"], row["pending_action_id"])
        except lab_runs.LabError:
            action = None
        if action:
            action["autonomous_session_id"] = session_id
            action["auto_execute"] = bool(row["auto_demo"]) and action["state"] == "confirmed"
    try:
        trace = json.loads(row["trace_json"])
    except json.JSONDecodeError:
        trace = []
    return {
        "kind": "autonomous", "session_id": session_id, "status": row["status"],
        "answer": row["answer"], "action": action,
        "actions": [action] if action else [], "trace": trace,
        "auto_demo": bool(row["auto_demo"]), "steps": row["steps"],
        "run_id": row["run_id"], "revision": row["revision"],
        "pending_action_id": row["pending_action_id"],
    }


def _advance(database, session_id: str, project_root, *, knowledge=None,
             generate_paper=None, receipt: dict[str, Any] | None = None,
             max_steps: int = MAX_STEPS) -> dict[str, Any]:
    row = _row(database, session_id)
    if row["status"] not in {"running"}:
        return _response(database, session_id)
    capability = lab_runs.get_capability(project_root, row["experiment_id"], row["variant_id"])
    messages = json.loads(row["messages_json"])
    trace = json.loads(row["trace_json"])
    steps = int(row["steps"] or 0)
    base = {
        "experiment_id": row["experiment_id"], "variant_id": row["variant_id"],
        "conversation_id": row["conversation_id"], "turn_id": row["turn_id"],
    }
    # The initial revision only guards the first proposal.  Later actions may
    # legitimately build on the revision produced by the previous configure.
    base["expected_revision"] = row["expected_revision"]
    context = {
        "database": database, "project_root": project_root, "capability": capability,
        "experiment_id": row["experiment_id"], "variant_id": row["variant_id"],
        "base": base, "knowledge": knowledge, "generate_paper": generate_paper,
        "receipt": receipt, "practice_calls": 0,
        "allow_history": bool(receipt is None and any(
            word in str(messages[1].get("content") if len(messages) > 1 else "")
            for word in ("最近一次", "最近的", "上一次", "上次"))),
    }
    tools = tool_schemas(capability)
    for _ in range(max_steps):
        current = _row(database, session_id)
        if current["status"] != "running":
            return _response(database, session_id)
        if steps >= MAX_TOTAL_STEPS:
            _save(database, session_id, expected_status="running", status="stopped",
                  answer="已达到本轮自动操作总步数上限，已停止。请核对当前实验后继续。")
            return _response(database, session_id)
        try:
            reply = agent.chat_completion_message(messages, tools=tools)
        except Exception:
            _save(database, session_id, expected_status="running",
                  expected_revision=step_revision,
                  status="waiting_browser" if current["pending_action_id"] else "failed",
                  answer="模型调用失败，当前步骤未继续。可重新发送指令；已确认动作不会重复执行。")
            raise
        current = _row(database, session_id)
        if current["status"] == "cancelled":
            return _response(database, session_id, row["user_id"])
        # No state was persisted while the model was in flight, so the CAS
        # revision for this step is still the one read before the API call.
        step_revision = current["revision"]
        steps += 1
        calls = reply.get("tool_calls") or []
        assistant: dict[str, Any] = {"role": "assistant", "content": reply.get("content") or ""}
        if calls:
            assistant["tool_calls"] = calls
        messages.append(assistant)
        if not calls:
            answer = str(reply.get("content") or "").strip()
            if not answer:
                raise agent.AgentError(502, "AGENT_INVALID_RESPONSE", "AI 返回了空回复")
            current = _row(database, session_id)
            final_status = "waiting_student" if current["pending_action_id"] else "completed"
            if _save(database, session_id, expected_status="running",
                     expected_revision=step_revision,
                     status=final_status, answer=answer, steps=steps,
                     messages_json=json.dumps(messages, ensure_ascii=False),
                     trace_json=json.dumps(trace, ensure_ascii=False)):
                return _response(database, session_id)
            return _response(database, session_id)
        waiting_action = False
        last_action_id = None
        for call in calls:
            function = call.get("function") or {}
            name = function.get("name")
            try:
                arguments = json.loads(function.get("arguments") or "{}")
                if not isinstance(arguments, dict):
                    raise ValueError("tool arguments must be an object")
            except (ValueError, TypeError):
                arguments = {}
                result: dict[str, Any] = {
                    "ok": False, "code": "INVALID_TOOL_ARGUMENTS",
                    "message": "工具参数不是合法 JSON 对象。",
                }
            else:
                try:
                    if waiting_action:
                        result = {"ok": False, "code": "WAIT_FOR_BROWSER",
                                  "message": "请先等待当前动作的浏览器执行回执。"}
                    else:
                        context["session"] = _row(database, session_id)
                        if name == "generate_practice":
                            context["practice_calls"] += 1
                            if context["practice_calls"] > 1:
                                result = {"ok": False, "code": "PRACTICE_ALREADY_REQUESTED",
                                          "message": "本轮只能生成一次练习；请给出最终说明。"}
                            else:
                                result = _execute(name, arguments, context)
                        else:
                            result = _execute(name, arguments, context)
                except agent.AgentError as error:
                    result = {"ok": False, "code": error.code, "message": error.message}
            if result.get("action_id") and result.get("ok"):
                waiting_action = True
                last_action_id = result["action_id"]
            trace.append({"step": steps, "tool": name, "arguments": arguments,
                          "result": _trim(result)})
            messages.append({
                "role": "tool", "tool_call_id": call.get("id") or "", "name": name or "",
                "content": json.dumps(_trim(result), ensure_ascii=False)[:MAX_TOOL_RESULT_CHARS],
            })
        if waiting_action and last_action_id:
            current = _row(database, session_id)
            action = lab_runs.get_action(database, current["user_id"], last_action_id)
            if current["auto_demo"] and action["state"] == "confirmed":
                answer = str(reply.get("content") or "").strip() or "方案已通过校验，正在浏览器中执行。"
                if not _save(database, session_id, expected_status="running",
                             expected_revision=step_revision,
                             status="waiting_browser", pending_action_id=last_action_id,
                             answer=answer, steps=steps,
                             messages_json=json.dumps(messages, ensure_ascii=False),
                             trace_json=json.dumps(trace, ensure_ascii=False)):
                    # The student stopped the session while the model was
                    # running.  Do not leave a fresh confirmed action around
                    # that the browser could later execute automatically.
                    try:
                        with database.connect() as connection:
                            connection.execute(
                                "UPDATE lab_actions SET state='cancelled',updated_at=? "
                                "WHERE id=? AND user_id=? AND state='confirmed'",
                                (now(), last_action_id, current["user_id"]))
                    except Exception:
                        pass
                    return _response(database, session_id)
                return _response(database, session_id)
            # Manual mode: let the model summarize the proposal, but do not
            # allow another action until the student resolves this one.
            if not _save(database, session_id, expected_status="running",
                         expected_revision=step_revision,
                         status="waiting_student", pending_action_id=last_action_id, steps=steps,
                         messages_json=json.dumps(messages, ensure_ascii=False),
                         trace_json=json.dumps(trace, ensure_ascii=False)):
                return _response(database, session_id)
        else:
            # Read-only tool results are persisted by the next model step or
            # final response; do not bump the session revision twice here.
            pass
    _save(database, session_id, status="stopped", steps=steps,
          answer="已达到本轮工具调用上限，已停止。请核对方案或补充条件后继续。",
          messages_json=json.dumps(messages, ensure_ascii=False),
          trace_json=json.dumps(trace, ensure_ascii=False))
    return _response(database, session_id)


def start_autonomous(database, user_id: int, data: dict[str, Any], project_root, *,
                     knowledge=None, generate_paper=None,
                     max_steps: int = MAX_STEPS) -> dict[str, Any]:
    message_text = agent.validate_message(data.get("message"))
    experiment_id = str(data.get("experiment_id") or "")
    variant_id = str(data.get("variant_id") or "")
    capability = lab_runs.get_capability(project_root, experiment_id, variant_id)
    demo = demo_requested(message_text)
    session_id = uuid.uuid4().hex
    timestamp = now()
    messages = [
        {"role": "system", "content": system_prompt(capability, demo)},
        {"role": "user", "content": message_text},
    ]
    with database.connect() as connection:
        ensure_schema(connection)
        if data.get("client_request_id"):
            existing = connection.execute(
                "SELECT id FROM agent_lab_sessions WHERE user_id=? AND client_request_id=?",
                (user_id, data["client_request_id"])).fetchone()
            if existing:
                return _response(database, existing["id"], user_id)
        connection.execute(
            """INSERT INTO agent_lab_sessions(
                   id,user_id,experiment_id,variant_id,conversation_id,turn_id,
                   client_request_id,expected_revision,messages_json,trace_json,status,auto_demo,
                   steps,created_at,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?, 'running', ?,0,?,?)""",
            (session_id, user_id, experiment_id, variant_id,
             data.get("conversation_id"), data.get("turn_id"),
             data.get("client_request_id"), data.get("expected_revision"),
             json.dumps(messages, ensure_ascii=False), "[]", 1 if demo else 0,
             timestamp, timestamp))
    return _advance(database, session_id, project_root, knowledge=knowledge,
                    generate_paper=generate_paper, max_steps=max_steps)


def resume_autonomous(database, user_id: int, session_id: str, receipt: dict[str, Any],
                      project_root, *, knowledge=None, generate_paper=None,
                      max_steps: int = MAX_STEPS) -> dict[str, Any]:
    row = _row(database, session_id, user_id)
    if row["status"] == "cancelled":
        return _response(database, session_id, user_id)
    if row["status"] not in {"waiting_browser", "waiting_student"}:
        raise lab_runs.LabError(409, "AGENT_SESSION_NOT_WAITING",
                               "Agent 会话当前不在等待执行回执")
    pending = row["pending_action_id"]
    if receipt.get("session_revision") != row["revision"]:
        raise lab_runs.LabError(409, "AGENT_SESSION_REVISION_MISMATCH",
                               "Agent 会话已更新，请刷新当前方案后再执行")
    if not pending or receipt.get("action_id") != pending:
        raise lab_runs.LabError(409, "ACTION_RECEIPT_MISMATCH",
                               "执行回执与当前待执行动作不一致")
    success = receipt.get("success") is True
    try:
        receipt_measurements = lab_runs._finite_measurements(
            receipt.get("measurements") or {}, "measurements")
    except lab_runs.LabError:
        receipt_measurements = {}
    safe_receipt = {
        "action_id": pending, "success": success,
        "run_id": str(receipt.get("run_id") or "")[:160],
        "revision": receipt.get("revision"),
        "saved": receipt.get("saved") is not False,
        "measurements": _trim(receipt_measurements),
        "error": str(receipt.get("error") or "")[:300],
        "error_code": str(receipt.get("error_code") or "")[:80],
    }
    messages = json.loads(row["messages_json"])
    messages.append({"role": "user", "content": "浏览器执行回执（不是学生新指令）："
                     + json.dumps(safe_receipt, ensure_ascii=False)[:MAX_TOOL_RESULT_CHARS]})
    run_id = safe_receipt["run_id"] if success else None
    status = "running" if success else "stopped"
    answer = "" if success else "实验执行失败，已停止自动演示。请查看面板中的错误提示，修正后再试。"
    if not _save(database, session_id, expected_status=row["status"],
                 expected_revision=row["revision"],
                 status=status, pending_action_id=None, run_id=run_id,
                 answer=answer, messages_json=json.dumps(messages, ensure_ascii=False)):
        raise lab_runs.LabError(409, "AGENT_RECEIPT_ALREADY_CONSUMED",
                               "该执行回执已被处理或会话已停止")
    if not success:
        return _response(database, session_id)
    return _advance(database, session_id, project_root, knowledge=knowledge,
                    generate_paper=generate_paper, receipt=safe_receipt,
                    max_steps=max_steps)


def stop_autonomous(database, user_id: int, session_id: str) -> dict[str, Any]:
    row = _row(database, session_id, user_id)
    _save(database, session_id, expected_revision=row["revision"],
          status="cancelled", pending_action_id=None,
          answer="已停止自动演示。已完成的配置和运行记录仍保留。")
    if row["pending_action_id"]:
        with database.connect() as connection:
            connection.execute(
                "UPDATE lab_actions SET state='cancelled',updated_at=? "
                "WHERE id=? AND user_id=? AND state='confirmed'",
                (now(), row["pending_action_id"], user_id))
    return _response(database, session_id, user_id)


def get_autonomous(database, user_id: int, session_id: str) -> dict[str, Any]:
    return _response(database, session_id, user_id)


def run_autonomous(database, user_id: int, data: dict[str, Any], project_root,
                   *, max_steps: int = MAX_STEPS) -> dict[str, Any]:
    """Compatibility wrapper used by offline tests and one-shot acceptance."""
    return start_autonomous(database, user_id, data, project_root, max_steps=max_steps)
