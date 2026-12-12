# Agent 自主实验闭环 - 实施计划

## Task 1: 持久化自主会话与单动作推进
- **Status**: `in_progress`
- **Priority**: high
- **Depends On**: None
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-6
- **Test Requirements**:
  - `rule` TR-1.1: 模型多轮消息与 trace 持久化；归属错误用户返回 404；刷新后可用 session id 恢复。
  - `rule` TR-1.2: 每轮最多创建一个浏览器动作，后续并行动作返回顺序执行错误；动作仍经能力校验。
- **Completion Evidence**: Pending

## Task 2: 浏览器自动确认、执行与停止
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 1
- **Acceptance Criteria Addressed**: AC-1, AC-4
- **Test Requirements**:
  - `rule` TR-2.1: 自动演示模式下 confirmed 动作可直接 configure/run 或 host.action，不再要求第二次点击。
  - `rule` TR-2.2: 普通模式仍停在待确认；切换实验、登出、停止或 revision 变化不会把旧结果回传到新会话。
- **Completion Evidence**: Pending

## Task 3: 执行回执回喂与真实读数解释
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2
- **Acceptance Criteria Addressed**: AC-1, AC-3
- **Test Requirements**:
  - `rule` TR-3.1: runId/revision/measurements 或安全错误回传后，模型继续调用 read_measurements 并给最终回复。
  - `rule` TR-3.2: 无运行记录时明确说明；解释中的数值可绑定 runId；保存失败不伪称已保存。
- **Completion Evidence**: Pending

## Task 4: 基于本次参数与读数生成 AI 练习
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Task 3
- **Acceptance Criteria Addressed**: AC-3, AC-6
- **Test Requirements**:
  - `rule` TR-4.1: 练习工具必须读取当前用户最近成功运行；题目上下文包含 params、measurements、runId。
  - `rule` TR-4.2: 返回内容明确标为 AI 练习，不进入审核题库；无运行记录时拒绝凭空生成数据题。
- **Completion Evidence**: Pending

## Task 5: 139 目标工具契约回归与降级
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 1
- **Acceptance Criteria Addressed**: AC-2, AC-5, AC-6
- **Test Requirements**:
  - `rule` TR-5.1: 139/139 目标生成合法工具 schema；参数无遗漏；默认提案或结构化样例路径有明确结果。
  - `rule` TR-5.2: 模型异常时退回确定性规划；响应与 trace 不含密钥、上游鉴权头或完整上游响应。
- **Completion Evidence**: Pending

## Task 6: 真实模型与浏览器端到端验收
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 2, Task 3, Task 4
- **Acceptance Criteria Addressed**: AC-1, AC-3, AC-4, AC-5, AC-6
- **Test Requirements**:
  - `rule` TR-6.1: 至少物理、化学各一个代表实验完成“指令→自动执行→runId→读数→解释→AI 练习”。
  - `rule` TR-6.2: 非法参数、停止、失败回执、刷新恢复至少各验证一次；归档不含密钥和真实用户隐私。
  - `rubric` TR-6.3: 交互闭环质量；scale 1-5；1=频繁需手工救场，3=主流程可用但状态不清，5=进度/动作/错误/读数清晰且可停止；threshold >= 4；证据为截图与浏览器轨迹。
- **Completion Evidence**: Pending
