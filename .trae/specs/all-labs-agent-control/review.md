# 全实验 Agent 控制 · 独立 Review 记录

> 状态：**AC-1/2/3/4/6/7/9 按声明范围通过，AC-8 达标；AC-5 部分通过（真实 DeepSeek 自主工具编排未验收）**。第四轮独立复审确认上一轮 Major 全部关闭、无新增 Major。不得把本结论扩大为任意实验装置/结构/路线或真实模型自主能力全部完成。

## 第二轮审查（2026-12-10）

### 已确认并修复

- **隐藏提案参数丢失（Blocker）**：面板从默认值重建参数，导致未渲染的 `th1=150` 被覆盖。PR #56 已合并；现在以 `lastParams` 为底，真实浏览器确认提案、表单和运行均为 150，`th2=-25` 保留。
- **旧库重复 action 绑定迁移（Major）**：唯一索引创建前保留最新 run 绑定，仅解除较旧重复指针，不删除 run/测量；回归测试通过。PR #56 已合并。
- **complete 请求体未消费（Major）**：HTTP/1.1 长连接残留 JSON 被解析为下一请求行，造成后续 POST 501。PR #57 已修复并新增同连接回归；生产临时副本测试通过。
- **语义 action 与 run 类型混用**：`/lab/runs` 拒绝 semantic action；used action 不可再次确认。PR #55 已合并。
- **AC-8 教学可用性**：独立复评物理 4/5、化学 4/5、结构化 4/5，总体 **4.0/5**，达到阈值。证据：`C:/Users/13882/Desktop/VEP-P3/teaching/`。该评分仅覆盖代表页面。
- **Pages 静态边界**：真实 `github.io` 最新抽测 0 `/api`、0 pageerror，不加载 Agent 面板，账号/云端入口隐藏。

### 第三轮整改关闭（2026-12-11）

1. **测量证据曾被名称/键存在冒充（Blocker）— 本地已关闭，待独立复核**：门禁只接受同一 target 运行报告中的逐项有效测量；object/array/string/boolean 按 schema 校验。全息 42 站、学生物理、太阳系、电路和化学均已补齐。化学增量合并改为保留旧有效参数/动作/测量；pilot 13 与 A 组重复目标已同步。最终严格门禁 **90/90 门户、139/139 子目标、0 partial**，合计 1035 参数、1190 动作、1775 测量。
2. **参数证据只看计数（Major）— 本地已关闭，待独立复核**：逐名称 expected/actual 或正式源码映射；B 组 19–27 已重新运行参数专用浏览器补验，不接受旧计数或 ACK。
3. **结构化测量协议（Major）— 已关闭**：object/array 测量经 JSON 校验，小车完整对象/数组与协议回归通过。
4. **化学模型/适配器缺陷（Major）— 已修复并复测**：布尔读数输出真实 boolean；34 号增加⑥号管催化动作并保留⑦号破坏对照，移除产气管不适用的硫浑浊时间；修复加液前先增加计数导致第二滴仅 0.1 mL 的顺序错误，以及导气管只传输当步新气体、反应结束后滞留气体不再进入量筒的问题。34 号真实 LabHost 报告 34/34，两个 10 mL 时间均由模型记录。
5. **AC-6 浏览器时序证据 — 本地通过**：`session-timing.json` 八项 PASS：重复 request 单次发送、旧 source/session 拒绝、双击单提交、快速切换无旧结果、换号后无旧进度写入、双标签事件幂等、空电路样例引导与回读后恢复。测试使用临时账号，已级联清理，测试库 integrity=ok。
6. **AC-7 最终生产验收未签署**：此前生产备份、`integrity_check=ok`、`zhanglin` 等真实数据保留仍有效；本轮代码与证据尚未合并/部署，最终生产全量回归待完成。公网曾出现未到达 nginx 的链路 502/超时，服务器本机服务正常，需与应用故障区分。

### 第四轮整改与复审结论（2026-12-11）

1. **AC-2 运行绑定（Major）**：PR #60 后独立复审指出顶层 expected/actual 仍可复制，且 variant 匹配可能接受同门户其他子目标。PR #61 将报告升级 v2：1035/1035 参数均绑定唯一 `runId`、`configuredRevision/revision` 和该次候选的 expected/actual/sourceActual；coverage/audit 必须匹配 `evidenceCandidate`，并精确匹配 targetId/variantId。全量合法路径已重跑，负向结果沿用同一 commit 的结构化拒绝证据。
2. **AC-7 生产证据**：生产 90/90、90 schemaLoaded、90 bridgeReady，0 pageerror/HTTP/requestfailed；`production-version-a99210e.json` 绑定 main `a99210e` 与资源 SHA-256；`production-db-a99210e.json` 记录 integrity ok、真实 `zhanglin`(id6) 及旧数据计数；生产摩擦系数 0.08、滴速 7、温度 300 与游客电路均真实回读，0 API 写。
3. **AC-9 手动操作**：`pages-a99210e.json` 与 `pages-manual-a99210e.json` 记录 0 `/api`、账号/Agent/面板隐藏，并在无 Agent 面板时点击学生07“接通电源”，仿真时钟 0→0.142675 s。
4. **独立复审结果**：上一轮 AC-2 Major、跨 variant 误匹配、AC-7/9 证据缺口均 **CLOSED**，无新增 Major；AC-2 PASS、AC-7 PASS、AC-9 代表抽测 PASS。Minor：电路仅声明范围内的拓扑与元件状态回读、Pages 为代表页抽测；`audit-parameter-evidence.mjs` 默认只读、`--write` 才更新报告，门禁只接受显式 `evidenceCandidate`，这两项已在最终收尾中处理。
5. **仍需保留的边界**：电路整份规范化文档回读不等于任意拓扑均被支持；分子/有机只支持已枚举结构与路线；AC-5 真实模型自主工具编排未验收。

## AC 状态快照

| AC | 当前结论 | 依据/缺口 |
|---|---|---|
| AC-1 | PASS（按声明范围） | 严格门禁 90/90、139/139、0 partial；生产 `a99210e` 90/90 加载与 schema 完成 |
| AC-2 | PASS（v2 运行绑定） | 1035 参数均绑定成功 runId/revision；1034 非默认 + 1 固定条件；1035 负向；0 缺口 |
| AC-3 | PASS（按声明范围） | 1190 动作与 1775 测量逐项证据；化学长流程和 34 号模型缺陷已闭环 |
| AC-4 | PASS（按声明的结构化模型边界） | 电路、分子/有机、太阳系、全息结构化样例及负向测试已有证据；不表示任意网表/合成路线 |
| AC-5 | **PARTIAL / BLOCKED（外部模型未验收）** | 确定性规划/澄清/越权与提示注入测试通过；真实 DeepSeek 自主工具编排未验收 |
| AC-6 | PASS（按声明范围） | Python 109 项、JS 协议/幂等与 `session-timing.json` 八项浏览器断言通过；临时账号已清理 |
| AC-7 | PASS（生产验收证据） | main `a99210e` 部署；90/90、health=139、备份/integrity/真实数据/版本哈希齐全 |
| AC-8 | **PASS 4.0/5** | 独立物理4/化学4/结构化4；仅代表页面 |
| AC-9 | PASS（Pages 代表抽测与手动播放） | Pages `a99210e` 0 API、0 pageerror、控件隐藏；学生07 手动播放成功 |

## 最终复审要求

- 全量 `node scripts/check-lab-coverage.mjs` 退出 0，且汇总数为本轮实际无错误 target，不再出现“失败但仍打印 verified=90/90”。
- `npm run check`、`npm run test:lab`、Python 全量、电路/物理/化学必要浏览器复测通过；pageerror 不隐瞒在历史字段中。
- 每个化学 target 的参数/动作/测量名称与能力清单一致，旧有效证据不因合并丢失，失败/运行中状态不能计入。
- 生产部署前备份，部署后核对 health=139、数据库完整性和真实用户数据；Pages 再测零 API。
- 所有 actionable finding 经独立复核关闭后，才可将本文件改为 **PASS**。
