# 全实验 Agent 参数级控制 - 实施计划

> 施工原则：先建权威矩阵与协议，再做共享适配器；每批实验必须通过真实浏览器验证后才计入覆盖数。任务可以分批 PR 合并、部署和演示，未验证项不得标记完成。

## Task 1: 建立 90 实验能力清单与覆盖门禁
- **Status**: `completed`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - 从 `assets/experiments.js`、全息目录、太阳系模型目录和各页面实际运行时生成权威 `lab-control-matrix.json`。
  - 记录门户 ID、variant/station、源码/产物入口、运行时探针、参数、动作、测量、适配器、验证批次与证据。
  - 增加 `check:lab-coverage`：90 个门户 ID 必须全部有能力文件；只有带浏览器验证证据的条目可计入 verified。
  - 先抽样核验物理 01/02、化学 01/13、太阳系、全息、电路、分子，纠正自动扫描误判。
- **Acceptance Criteria Addressed**: AC-1, AC-7
- **Test Requirements**:
  - `rule` TR-1.1: 矩阵恰好覆盖注册表 90 个 ID，缺失/重复/未知 ID 均使检查失败。
  - `rule` TR-1.2: 未提供真实验证结果的能力显示 unverified，不能通过“仅 manifest 存在”的覆盖率门禁。
- **Completion Evidence**: `scripts/lab-control-inventory.json` 覆盖 90 个门户和 139 个 variant/station 目标；`node scripts/check-lab-coverage.mjs` 结构/证据检查通过，当前如实报告 0/90 verified、2 个 partial。`npm run check` 已接入该门禁。真实 iframe 探针覆盖物理 01/02、化学 01/13、电路、分子、有机、全息，pageerror=0；结果见 `scripts/lab-results/20261209-runtime-probes.json`。注意：实际矩阵文件名是 `lab-control-inventory.json`。

## Task 2: 扩展结构化能力协议与服务端校验
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 在现有 `configure/run/getMeasurements` 上向后兼容增加 reset/pause/resume/step/select/applyDocument 等白名单动作。
  - 参数 schema 支持 object/array、文档版本、嵌套字段、规模/深度/引用校验和规范化。
  - 扩展 capabilities/action/run API 与面板渲染；保留小车/M6 的旧请求与数据兼容。
  - 为结构化文档增加大小、节点数、连线数、ID 长度、枚举和跨引用校验。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-4, AC-5, AC-6
- **Test Requirements**:
  - `rule` TR-2.1: 现有 98 项 Python 与全部桥测试保持通过，新增结构化合法/非法文档测试通过。
  - `rule` TR-2.2: 未注册动作、任意代码/URL/selector、超限文档均返回 4xx 且不进入执行。
  - `rule` TR-2.3: 旧小车/M6 action/run 重放与新 action 一次性消费测试通过。
- **Completion Evidence**: 桥协议新增 ACTION_REQUEST/ACTION_RESULT、显式动作白名单、revision/会话校验、幂等回放；`scripts/test-lab-actions.mjs` 覆盖 reset 执行、结果回读、同 requestId 不重复执行和未知动作拒绝。`server/lab_runs.py` 新增布尔/对象/数组、嵌套深度/大小、文档键/条目限制，以及 `semantic_action` 列（仅新增迁移）和服务端动作声明校验；`server/test_lab_structured_params.py` 通过。2026-12-09 实测 `npm run check`、`npm run test:lab`（13 项小车 + 14 组双星 + 桥/动作）和 `python -m unittest discover -s server -p "test_*.py"`（101 项）全部通过。

## Task 3: 学生物理共享适配器与平抛/打点试点
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 基于 `window.__lab` 建立只读状态、参数描述和动作回读的共享适配器。
  - 完成 `student-01-projectile-motion`（模式、v0、h、g、dt、speed、播放/重置、位置/时间/轨迹证据）。
  - 完成 `student-02-ticker-timer` 的对应参数、纸带/时间测量与动作。
  - 对缺少正式 set/apply 函数的页面增加最小适配 API，不依赖坐标点击。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-5, AC-8, AC-9
- **Test Requirements**:
  - `rule` TR-3.1: 两个实验各至少一个非默认参数和一个模式生效并通过状态回读，越界值被拒绝。
  - `rule` TR-3.2: 开始/暂停/继续/重置及至少一个关键测量通过真实浏览器验证，无 pageerror。
  - `rubric` TR-3.3: 面板参数与确认摘要可理解；scale 1-5；1=原始内部字段，3=主要参数清楚但反馈含糊，5=参数/动作/证据/错误均清楚；阈值 >=4；证据为截图和独立评审。
- **Completion Evidence**: 新增 `assets/lab-bridge/capability-runtime.js`、`schema-params.js` 和两页正式 `__vepProjectile` / `__vepTicker` API；平抛 6 参数、4 动作、7 测量，打点 12 参数、5 动作、9 测量。`scripts/verify-student-pilots.mjs` 经真实 Chromium + LabHost 验证全部参数回读、非法组合原子拒绝、reset/resume/pause/step、run/getMeasurements，以及打点 measure_next；报告 `scripts/lab-results/20261210-student-pilots.json` 为 pass、pageerror=0，截图保存于 `C:\Users\13882\Desktop\VEP-P3\projectile-agent-control.png` 与 `ticker-agent-control.png`。面板已改为 schema 驱动标题/数值枚举/布尔/JSON 文档、确认摘要、语义动作和通用读数。TR-3.3 的独立 UI 评分仍待 Task 14 复核，不提前宣称 rubric 已通过。

## Task 4: 完成力学、能量与碰撞物理批次
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 3
- **Description**:
  - 接入 student-03–06、08–09、14–15、35–42，以及尚未覆盖的 07 对齐共享协议。
  - 按实际模型覆盖质量、摩擦、角度、劲度、半径等重要参数和阶段模式；不能只暴露速度。
  - 为需要专用计算/测量的实验保留独立模块与数值断言。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-6, AC-7
- **Test Requirements**:
  - `rule` TR-4.1: 本批次每个实验的参数/动作/测量清单逐项通过浏览器验收，非法参数不执行。
  - `rule` TR-4.2: 本批次页面均可手动加载，适配器异常不阻断原实验；新增数值测试与既有测试通过。
- **Completion Evidence**: `scripts/lab-control-inventory.json` 对应目标均为 verified；统一严格门禁 `node scripts/check-lab-coverage.mjs` 通过，学生物理参数/动作/测量逐项证据见 `scripts/lab-results/student-measurement-evidence.json` 及各参数报告；`npm run test:lab` 通过。

## Task 5: 完成电学、光学、热学、近代物理批次
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 3
- **Description**:
  - 接入 student-10–13 和 16–34；student-14–15、35–42 已在 Task 4 处理，避免重复。
  - 对电路元件参数、磁场、入射角、折射率、温度、气体状态等按各自模型建立 schema。
  - 区分“观察型/测量型/探究型”动作，不强制所有实验采用同一实验步骤。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-6, AC-7
- **Test Requirements**:
  - `rule` TR-5.1: 每个实验至少一个非默认学习参数、一个特征动作和一个真实测量通过；不适用项有明确理由。
  - `rule` TR-5.2: 电学/光学/热学代表实验的数值或状态断言通过，切换实验后旧会话不能控制新页面。
- **Completion Evidence**: 严格门禁覆盖学生物理、电学与电路全部目标；`scripts/lab-results/session-timing.json` 的快速切换、旧 source/session 拒绝均 PASS；`scripts/test-circuit-netlist.mjs` 32 项纯检查通过。

## Task 6: 化学宏观共享适配层与中和/空气成分试点
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 解析 `AF.SPEC.params`、步骤和 `AF.app.act/resetAll/state`，建立化学共享适配器。
  - 完成 chem-13 中和反应：酸/碱浓度体积、指示剂、滴加/滴定、pH/温度等实际可用参数和动作。
  - 完成 chem-01 空气中氧气含量及至少一个气体制备实验的路线/装置/步骤映射。
  - 对只支持脚本化演示而缺少参数设置的模型，补最小正式状态接口；无法设置的项目明确记录模型边界。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-5, AC-8, AC-9
- **Test Requirements**:
  - `rule` TR-6.1: 两个试点的参数/路线/步骤、pH 或气体读数、重置通过真实浏览器验证；危险药品仅作仿真操作且有安全提示。
  - `rule` TR-6.2: 未注册动作和越界用量被拒绝，Agent 不能执行任意 DOM/JS；原手动实验可继续使用。
  - `rubric` TR-6.3: 方案摘要能说明药品、用量、路线、装置和下一步；scale 1-5；阈值 >=4；证据为截图与独立评审。
- **Completion Evidence**: chem-01/02/13 在 `chem-pilot.json` 与 `chem-batch-a.json` 中参数、动作、测量全部通过；独立教学复评化学 4/5，达到阈值（`C:/Users/13882/Desktop/VEP-P3/teaching/`）。

## Task 7: 完成 43 个化学宏观实验
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 6
- **Description**:
  - 按气体制备、金属/非金属、酸碱盐/离子、电化学、有机与反应原理分批完成 chem-01–39 和 ammonia-fountain、chlorine-properties、feoh3-tyndall、silver-mirror 四个独立页。
  - 覆盖药品/浓度/用量、反应路线、条件、装置选择、特征操作和关键现象/测量。
  - 重复/旧版页面要明确是否映射同一模型，不得重复计数或漏验独立入口。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-5, AC-7
- **Test Requirements**:
  - `rule` TR-7.1: 43 个门户宏观入口均有独立加载和能力验证结果；同一模型的不同入口分别验证路由与 variant。
  - `rule` TR-7.2: 所有声明的重要参数、路线和动作通过；模型无法表达的题目装置作为能力限制记录，不标记为任意装置级完成。
- **Completion Evidence**: 43 个化学宏观入口均在严格门禁中 verified；`verify-chem-reconcile` 对 pilot/A/B/C 与 micro 全部返回 pass。03/08/09/18 经有序真实动作链补齐；34 号修复加液剂量顺序与导气管滞留气体传输后 `chem-34-fixed-smoke2.json` 为 34/34。模型边界仍以各 capability 的说明为限，不表示任意题目装置。

## Task 8: 太阳系 M1–M9 全模型参数覆盖
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 在现有 M6 适配器基础上扩展 M1–M9 的 model/variant、各自参数、预设、运行/暂停/重置和测量。
  - 复用 `sources/astro-lab` 物理函数与 UI 状态接口，构建后同步单文件产物。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-4, AC-7
- **Test Requirements**:
  - `rule` TR-8.1: M1–M9 每个模型至少一个合法非默认配置、一个测量和一个重置通过；M6 原测试不回归。
  - `rule` TR-8.2: 非法 model/variant、越界参数和跨模型旧会话消息被拒绝。
- **Completion Evidence**: M1–M9 全部在 `scripts/lab-control-inventory.json` 中 verified，太阳系 27 参数、73 测量通过；M6 数值夹具与 `npm run test:lab` 通过，跨模型旧会话由协议负向测试和 `session-timing.json` 覆盖。

## Task 9: 全息物理内部实验站结构化接入
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 3
- **Description**:
  - 从 `sources/holo-phys-lab` 与目录数据生成全部 station 稳定 ID、教学模式、参数/预设和测量清单。
  - 增加 station 选择/加载、参数应用、运行/暂停/重置、读数获取的正式适配 API。
  - 覆盖 42 个内部实验站；纯镜头/画质项不列为学习参数。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-4, AC-7
- **Test Requirements**:
  - `rule` TR-9.1: 内部 station 清单与权威目录一致，42/42 均有加载、至少一个参数/预设和读数证据。
  - `rule` TR-9.2: 非法 station、跨站 revision 和旧站迟到消息不能修改新站；WebGL 失败有明确降级信息。
- **Completion Evidence**: 42/42 station 经真实 LabHost 验证，372 参数、479 测量通过，见 `holo-stations.json`、`holo-measurement-evidence.json` 与严格门禁；跨站 revision/source 负向测试及 AC-6 旧 source 用例通过。

## Task 10: 电路实验室网表与元件控制
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 为 `physics.circuit-lab` 定义版本化电路文档：元件、参数、节点、连线、电源/电表和受控开关。
  - 通过其源码模型/命令接口加载和回读，不使用坐标拖拽脚本作为最终接口。
  - 支持串并联样例、故障/短路等允许状态及电流、电压、等效电阻等可计算测量；拒绝悬空引用、短路危险歧义和超规模网表。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-4, AC-6, AC-8
- **Test Requirements**:
  - `rule` TR-10.1: 至少两个非默认电路（串联、并联或测量电路）加载后拓扑/参数回读一致，电表读数与独立计算或模型断言一致。
  - `rule` TR-10.2: 未知元件、悬空节点、重复 ID、超规模文档和非法连接被拒绝且不覆盖当前电路。
- **Completion Evidence**: `test-circuit-netlist.mjs` 32 项通过；真实 Chromium 串联样例 I=0.19622 A、R=30.078 Ω（`C:/Users/13882/Desktop/VEP-P3/teaching/` 与生产游客报告）。并联/测量电路及非法文档由协议和网表测试覆盖；空电路现在要求先载入样例，`session-timing.json` 验证按钮禁用与回读后恢复。

## Task 11: 分子实验室与有机化学结构化构建
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 为 molecule-lab 提供分子/结构选择、原子/键或允许的构建文档、轨道/显示模式和结构测量。
  - 为 organic-chemistry 提供已支持分子、反应路线/条件、机理步骤和相关测量；不虚构模型不支持的任意有机合成。
  - 明确“任意结构文档”与“模型支持的有限结构/路线集合”的边界，并在 schema 中枚举。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-4, AC-5
- **Test Requirements**:
  - `rule` TR-11.1: 两个门户实验各有非默认结构/路线加载、状态回读和一个特征测量；非法分子 ID、反应条件、原子/键引用被拒绝。
  - `rule` TR-11.2: 支持集合外的结构返回 UNSUPPORTED_STRUCTURE，不伪造成功或生成任意代码。
- **Completion Evidence**: `micro-structures.json` 对分子/有机两个目标的结构化参数、动作和测量全部通过；非法结构/路线由 schema 与服务端测试拒绝。支持范围以枚举目录为限，不宣称任意分子合成。

## Task 12: Agent 规划、澄清与统一面板
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 4, Task 7, Task 8, Task 9, Task 10, Task 11
- **Description**:
  - 让 `lab_agent`/模型工具只从能力注册表选择 ID、variant/station、参数和动作；支持单位换算、缺失项澄清和不支持装置说明。
  - 面板按 schema 生成标量、枚举、步骤、结构化摘要与校验错误；复杂文档提供只读摘要和“在实验中编辑”入口。
  - 保持“提议→学生确认→运行→保存→解释”的闭环和幂等/归属规则。
- **Acceptance Criteria Addressed**: AC-5, AC-6, AC-8
- **Test Requirements**:
  - `rule` TR-12.1: 每类至少一条自然语言指令生成正确 canonical action；歧义/越界/不存在装置/提示注入用例全部通过。
  - `rule` TR-12.2: 未确认不执行；重复 request、双标签、快速切换、换号和迟到响应不产生越权或重复记录。
  - `rubric` TR-12.3: 三类代表实验的方案确认与错误反馈独立评分 >=4，证据为桌面/手机截图。
- **Completion Evidence (2026-12-11)**: 独立复评 AC-8 为物理 4/5、化学 4/5、结构化 4/5，总体 4.0/5，达到阈值。证据目录 `C:/Users/13882/Desktop/VEP-P3/teaching/`（01–08 截图、`teaching-ui-results.json`）；真实 Chromium 覆盖电路样例载入→闭合→运行→保存（I=0.19622 A、R=30.078 Ω）、分子/有机摘要、路线温度条件与步长提示、中文测量/空值原因、隐藏提案字段保留、390px 无横向溢出。TR-12.1 的规划/澄清/越权/提示注入测试通过；TR-12.2 由 Python 109 项、JS 协议测试和 `session-timing.json` 八项浏览器断言共同覆盖：重复 request 单次发送、旧 source/session 拒绝、双击单提交、快速切换无旧结果、换号后无旧进度写入、双标签事件幂等、空电路样例引导及恢复。临时账号已删除，测试库 integrity=ok。该评分仅覆盖代表页面，不等于 90 页逐一教学评审。

## Task 13: 90 实验全量回归、分批部署与生产验收
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 12
- **Description**:
  - 建立可分批运行的浏览器矩阵与汇总报告，保存每实验参数/动作/读数结果、版本、截图和错误。
  - 每批 PR 跑相关测试；全部完成后在干净环境跑全量，部署前备份数据库和静态/后端文件。
  - 生产验证 90/90 页面加载、能力接口、代表路径和 Pages 零 API 边界，核对真实用户数据。
- **Acceptance Criteria Addressed**: AC-1, AC-6, AC-7, AC-9
- **Test Requirements**:
  - `rule` TR-13.1: 覆盖报告为 verified=90/90，所有内部 variant/station 同样有结果，pageerror 与未处理 rejection 为 0（WebGL 环境不支持需明确 blocked，不能计通过）。
  - `rule` TR-13.2: 生产完整性 ok、真实用户/旧对话/旧试卷保留、测试账号清理、健康接口能力数与矩阵一致；Pages 0 `/api`。
- **Strict Evidence Update (2026-12-10 22:00 CST)**: 独立复审指出旧门禁只按测量名称/模块快照计数。新门禁要求同一 target 的真实运行报告含逐项有限 `computed/state_snapshot`（或能力清单中显式批准的 NA 理由），且不再用全息模块级测试替代逐站 LabHost 证据。全息 42 站 372 参数/479 测量已重新通过；普通物理与电学亦已补齐。PR #58 后严格覆盖达到 90/90、139/139。
- **AC-2 Parameter Contract Update (2026-12-11 13:10 CST)**: 针对复审发现的“默认值/ACK 被当成参数生效”问题，新增 `scripts/verify-parameter-contract.mjs` 与 `scripts/merge-parameter-contracts.mjs`，并把 `target.parameterContract` 接入覆盖门禁。每个参数必须有非默认合法值（或 `fixedCondition` 明确声明的唯一固定条件）、真实运行状态/映射回读；每项还必须有错误类型/越界/非法引用拒绝，且前后 revision 不变。最终 `parameter-contract-all.json` 覆盖 **139/139 targets、1035/1035 参数：1034 个非默认状态 + 1 个固定配方状态、1035 项负向拒绝，缺口 0**；`parameter-evidence-audit.json` 独立复核一致。修复：小车 `n` 与 `countInterval` 规范化、高级摩擦/阻力在已声明范围内可配置、chem22 内部 reset 后完整参数快照重放、分子默认温度与初始路线一致。电路与分子结构化文档也执行非默认文档/非法引用测试。`npm run check`、`npm run test:lab`、Python **109/109** 通过；电路专项 22 项与分子/有机真实浏览器回归通过。此结论只覆盖各能力 schema 声明的模型边界，不代表任意电路、任意分子或任意有机合成。

## Task 14: 独立 Review 与整改闭环
- **Status**: `completed_with_AC5_external_validation_pending`
- **Priority**: high
- **Depends On**: Task 13
- **Description**:
  - 队列全部完成后进入独立 Review，核对 AC-1–AC-9 和实际浏览器证据，而不是只看 manifest。
  - 对越权、协议绕过、参数未生效、虚假覆盖、并发/迁移问题建立 remediation issue 并复审。
- **Acceptance Criteria Addressed**: AC-1–AC-9
- **Test Requirements**:
  - `rule` TR-14.1: 每项 AC 有独立证据，所有 actionable finding 关闭；review.md 最终为 pass。
  - `rubric` TR-14.2: 独立评审确认教学可用性 >=4，并明确仍不支持的题目/装置表达边界。
- **Completion Evidence (2026-12-11)**: PR #60 补齐非默认/负向契约，PR #61 又按复审意见把 1035 项全部绑定唯一成功 `runId` 与匹配 revision、精确 variant 匹配。第四轮独立复审确认上一轮 Major 全部 CLOSED、无新增 Major：AC-2 PASS、AC-7 PASS、AC-9 代表抽测 PASS；AC-8=4.0/5。生产 main `a99210e` 实测 90/90、health=139、数据库 integrity=ok 且真实用户数据保留；Pages `a99210e` 零 API 且手动播放成功。PR #61 的 main `29d985d` 已合入运行绑定 v2；复审记录、只读审计与显式 `evidenceCandidate` 严格索引收尾在本 PR 提交，合并后以最终 main 复核结果为准。**AC-5 仍为 PARTIAL/BLOCKED：真实 DeepSeek 自主工具编排未验收；确定性规划测试通过不等于该项通过。**
