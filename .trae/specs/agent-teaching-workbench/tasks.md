# Agent 教学工作台 - 实施计划

> 执行顺序按可独立合并的 PR 组织。P0 只做基线与夹具；P1 先学习闭环，P2 题库与 Word，P3 桥与两个试点，P4 截图映射。每项完成必须附命令/API/浏览器证据；失败保持 `in_progress`，不得用“理论上可以”标记完成。

## Task 1: P0 基线、分支与验收夹具
- **Status**: `completed`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - 记录 main/dev 差异、90/42/9/171 盘点、20 项 Python 与 npm check 结果；从最新 main 建立各阶段分支。
  - 建立本轮原创合成题库夹具、小车输入输出夹具、双星 M6 数值夹具和协议伪造消息样本；明确不将夹具当正式题库。
  - 确认服务器 Python `python-docx` 安装方式、生产库备份与迁移演练路径；不接触真实用户内容。
- **Acceptance Criteria Addressed**: AC-6, AC-9, AC-10, AC-13
- **Test Requirements**:
  - `rule` TR-1.1: `npm run check` 与 `python -B -m unittest discover -s server -p 'test_*.py'` 在干净基线上通过，版本和差异写入 PR。
  - `rule` TR-1.2: 夹具覆盖常规/0.8kg 越界/单位换算/阶段冲突/缺点数、双星标准与交换质量、题库不足与稀缺桶，且全部为合成可追踪内容。
- **Completion Evidence**: 14 道原创合成题、小车 13 项核心测试、双星 14 组断言已落地；题库不足/稀缺桶由 `test_question_bank.py` 覆盖。生产依赖与备份路径在 Task 6/10 记录；服务器 `python-docx==1.2.0` 安装与旧卷回读属于 Task 10 部署证据。
- **Notes**: 真实题源、真实题单和 WPS 可用性是外部待确认项，不阻塞夹具开发。

## Task 2: P1 数据库增量迁移与逐轮对话后端
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 新增 `conversation_messages`、`agent_turns` 及索引；保留旧 `messages_json`，实现可重复、带版本记录的旧消息导入。
  - 实现会话列表游标/搜索、消息详情、重命名、删除确认所需 API；实现 turns 提交、查询、重试、幂等指纹、活动轮约束和超时恢复。
  - 模型调用放在数据库事务外；保存学生消息和 pending turn 后调用，成功追加 Agent 消息，失败标记可重试。
- **Acceptance Criteria Addressed**: AC-3, AC-4, AC-13
- **Test Requirements**:
  - `rule` TR-2.1: 同 request ID 同体只产生一条学生消息和一个 turn，异体 409；并发/重放/重试/超时状态测试通过。
  - `rule` TR-2.2: 旧对话可重复导入且消息顺序/来源不变，旧接口兼容；两账号详情、列表、删除与重试均隔离，他人资源 404。
  - `rule` TR-2.3: 列表组合游标分页不重不漏，标题/最近问题/关联实验/更新时间正确；迁移在临时库执行两次结果一致。
- **Completion Evidence**: `server/turns.py` 与 `test_turns.py` 覆盖幂等/异体冲突/跨用户/失败重试/活动轮/legacy 重复导入；`app.py` 提供 turns 提交、查询、重试和游标搜索。生产迁移后 `conversation_messages=4` 且均为 `turn_id=legacy`，原 conversations 仍为 1，schema_migrations 含 1。PR #35 增加服务启动遗留活动轮恢复、锁内原子重试与 `_execute` 其他活动轮检查；新增崩溃恢复和并发重试测试。双标签浏览器压力仍属环境验收项，服务端并发路径已有线程测试。

## Task 3: P1 进度事件与游客合并 API
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 新增 `progress_events`、客户端事件幂等和聚合状态；保留/兼容现有 `progress` 表与 PUT 接口。
  - 支持 visited/run_succeeded/completion_confirmed/completion_reset、子模型 variant、完成依据、最近活动与继续链接元数据。
  - 提供登录后游客事件确认合并、较强状态保护和 reset 追溯；GET 补实验展示名和可用子项。
- **Acceptance Criteria Addressed**: AC-5, AC-4
- **Test Requirements**:
  - `rule` TR-3.1: 重复 event ID 不新增次数，visited 不降级 completed，reset 保留事件历史，合并冲突按既定优先级处理。
  - `rule` TR-3.2: 跨用户事件、证据和运行记录不可读/不可写；旧 completed/in_progress 映射有来源且旧进度 API 测试保持通过。
- **Completion Evidence**: `test_progress_events.py` 3 项覆盖 visited/run/completion/reset/replay、游客合并和 variant 隔离；旧 `test_api.py` 进度用例保持通过。浏览器实测完成、撤销后回到已浏览，学习中心显示中文名、来源和继续入口。跨用户矩阵由 `test_api.py::test_user_isolation_for_all_resources` 覆盖。

## Task 4: P1 共享前端 API/会话层与学习首页
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 2
- **Description**:
  - 抽出 `assets/agent/` 共享 API、会话状态、错误与功能开关；`agent.js` 浮层复用同一控制器，避免双写。
  - 改造 `#/home` 为学习起点：问题输入、三个动作、新对话/我的学习/实验库入口；保留原物理/化学世界和目录路由。
  - 实现 `#/login`、回跳、草稿恢复确认、会话探测 loading/guest/offline、退出与换号清理；Pages 继续隐藏云端入口。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-12, AC-6
- **Test Requirements**:
  - `rule` TR-4.1: 首页关键文案/动作与旧深链回归通过；登录回跳、草稿取消/恢复、退出清理和换号无串线通过。
  - `rule` TR-4.2: API 离线时公共实验和目录可用并显示明确状态；输入法 Enter、Shift+Enter、焦点和减少动效通过键盘测试。
  - `rubric` TR-4.3: 首页学习导向与视觉质量；scale 1-5；anchors 1=旧营销页/入口混乱，3=清楚但普通，5=专注、可信、与平台统一且移动好用；阈值>=4；截图与独立评审。
- **Completion Evidence**: `assets/agent-client.js` 为共享会话/API 层，`#/home` 已改为学习起点并保留旧目录和深链；登录回跳、草稿确认、取消/恢复、退出清理已由 `%TEMP%\vep-smoke-p1*.mjs` 冒烟。390px 首页溢出修复为 0，截图 `Desktop/VEP-Agent-P1/home.png`、`home-mobile.png`。自评 4/5，最终视觉分留待独立 Review。共享层实际路径为 `assets/agent-client.js` 而非原计划目录，属于实现偏差。

## Task 5: P1 对话页、我的学习与实验页侧栏
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 3, Task 4
- **Description**:
  - 实现 `#/chat/<id>` 消息块、来源、pending/failed/retry、重命名、新建和轮询恢复；请求绑定发出时 conversationId，晚到响应不归错会话。
  - 实现 `#/learn`、对话/试卷/进度列表与详情第一版；试卷详情先兼容旧 AI 卷，下载按钮待 P2 接入。
  - 实验页提供“问 Agent”侧栏/移动抽屉，携带当前实验与可确认子 ID；路由切换解绑并保留返回实验入口。
- **Acceptance Criteria Addressed**: AC-3, AC-4, AC-5, AC-12
- **Test Requirements**:
  - `rule` TR-5.1: 提交后立即切对话、刷新、双击、两标签和模拟慢响应均无错归属/重复消息；失败重试恢复原轮。
  - `rule` TR-5.2: 学习列表搜索、分页、删除确认、继续实验、标记完成/撤销可用；试卷旧快照可预览，进度显示中文实验名和依据。
  - `rubric` TR-5.3: 对话/学习台清晰度与移动可用性；scale 1-5；anchors 1=状态混乱/遮挡实验，3=主流程可用但粗糙，5=来源、状态、操作层级清楚且窄屏顺手；阈值>=4；桌面/手机截图。
- **Completion Evidence**: 对话详情、失败重试、重命名、列表搜索/分页/删除、试卷/进度列表已实现；P1 浏览器验证见 `Desktop/VEP-Agent-P1/learn.png`、`chat-unconfigured.png` 和 resume 冒烟。实验页“问 Agent”沿用既有右下角浮层并在 hashchange 关闭；独立侧栏/移动抽屉未新做，记录为范围偏差。PR #35 补发送锁、失败轮重试、pending/running 有界轮询、切路由停止轮询和账号切换私有视图清理。自评 4/5，最终以独立 Review 为准。

## Task 6: P1 回归、迁移演练与独立 PR
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 5
- **Description**:
  - 补齐 CI Python 测试与前端关键浏览器测试；备份生产数据库并在临时副本/测试库演练迁移、回读和回滚。
  - 以功能开关发布 P1，验证静态 Pages 无回归、服务器账号/旧试卷/旧进度保留；创建 PR 并记录偏差和回滚。
- **Acceptance Criteria Addressed**: AC-1 至 AC-5、AC-13
- **Test Requirements**:
  - `rule` TR-6.1: 新旧 API 测试全绿，两账号资源矩阵、三条 P1 浏览器路径和 390px 无横向溢出通过，控制台无未处理错误。
  - `rule` TR-6.2: 迁移前后用户/旧对话/旧试卷/进度数量与抽样内容一致，备份路径和回滚步骤有记录，密钥扫描无命中。
- **Completion Evidence**: PR #31 已合并 main `756d363d4a6c8daa1eace792c78afe8b9231d238`。生产备份 `/var/backups/vep-pre-p1-20261209-124001.db`（600）与 `/var/backups/chemlab-pre-p1-20261209-124001.tar.gz`；部署后 users=1、conversations=1、papers=1、progress=5，与迁移前一致，legacy 消息 4 条，健康接口 171 条知识且未泄露密钥。回滚：停止服务，恢复上述后端/静态备份并重启；新增表和旧列保留不妨碍回退。CI 已在 P2 变更中补 Python 测试；P1 当时未附自动化浏览器 CI，属证据偏差。

## Task 7: P2 题库 schema、导入 CLI 与审核夹具
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 6
- **Description**:
  - 新增 `questions/question_versions`（及必要资产/来源字段）、发布冻结和审核/许可状态；实现 JSONL/表格导入校验与新增/更新/跳过/失败逐行报告。
  - 建立仅用于测试的原创题源，不放入公开静态目录；提供 facets，不向学生返回答案索引。
- **Acceptance Criteria Addressed**: AC-6, AC-13
- **Test Requirements**:
  - `rule` TR-7.1: 合法/缺字段/重复 ID/非法难度/无许可/答案缺失样本逐行定位，重复导入不制造重复版本，已发布版本不可原地改写。
  - `rule` TR-7.2: facets 只含授权可用题目及计数，答案/解析/私有来源字段不泄漏。
- **Completion Evidence**: `server/question_bank.py` 实现稳定 ID、版本冻结触发器、审核/许可过滤、JSONL 逐行报告和 CLI；`server/fixtures/synthetic_questions.jsonl` 为 14 道明确标注的原创合成题。`python -B -m unittest discover -s server -p 'test_*.py'` 共 75 项通过；HTTP facets 断言无 answer/explanation/source 字段。真实授权题库仍未提供，本证据只覆盖夹具，不代表正式题源验收。

## Task 8: P2 选题引擎、成卷快照与幂等 API
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 7
- **Description**:
  - 新增 `paper_items` 与 papers 的 mode/version/request_fingerprint/total_score/conversation 等兼容字段。
  - 实现学科/知识点/题型/难度/分值/题量/近期重复等约束、稀缺桶优先、可重放种子、缺口详情和条件放宽。
  - 实现 `POST /api/papers/compose`、幂等与归属；旧 AI `/api/agent/paper` 独立保留并明确标识。
- **Acceptance Criteria Addressed**: AC-6, AC-4
- **Test Requirements**:
  - `rule` TR-8.1: 充足/不足/冲突/稀缺桶/近重复/同种子/不同种子测试通过；不足返回具体缺口且不写半份卷。
  - `rule` TR-8.2: 同幂等键重放返回同一卷，异体 409；题目快照、顺序、分值、题库版本和总分可重印；跨用户读取 404，旧 AI 卷接口与预览不回归。
- **Completion Evidence**: 服务层 21 项题库测试 + `APITestCase.test_question_bank_http_compose_export_and_isolation` 覆盖充足/缺口/稀缺桶/近重复/种子/幂等冲突/快照/旧卷/越权。真实 HTTP 验证：首次 201、重放 200 且同 paper id、同键异体 409、99 题缺口 422 且带 gaps；跨用户详情/导出/删除均 404。实现选择把模式、指纹、总分和会话关联存入既有 `payload_json`，未对旧 papers 表加列，属于兼容性偏差。

## Task 9: P2 Word 导出、试卷详情与下载 UI
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 8
- **Description**:
  - 固定 `python-docx` 版本与依赖部署；实现 A4 学生/教师模板、题型分节、连续编号、分值、答题区、答案解析和受控图片。
  - 实现归属校验的 export.docx、UTF-8 文件名、私有 no-store；学习中心试卷详情显示模式/来源/题数/总分并支持两种下载。
  - 对话成卷卡可返回原对话；模型不可用时表单组卷和导出仍可用。
- **Acceptance Criteria Addressed**: AC-7, AC-4, AC-11
- **Test Requirements**:
  - `rule` TR-9.1: 解包 XML 验证顺序/题号/总分，学生卷无答案/解析，教师卷答案对齐；跨用户 404、variant 非法 400、响应头与中文文件名正确。
  - `rule` TR-9.2: 含中文/上下标/图片/跨页题干样本在 Word 打开成功；WPS 若可用则同样验收，不可用记录为环境待办而非伪造通过。
  - `rubric` TR-9.3: 试卷版式专业、清晰、适合打印；scale 1-5；anchors 1=错位/答案泄漏，3=可读但粗糙，5=A4 层级清楚、答题空间合理、师生版本一致；阈值>=4；导出 PDF/截图或人工记录。
- **Completion Evidence**: 9 项 DOCX 测试通过；新增关系完整性与 python-docx 重开测试。修复删除 customXml 后遗留 relationship/content-type 导致 Word 报损坏的问题。Microsoft Word 16.0 实际打开 `student-fixed.docx`/`teacher-fixed.docx` 并各导出 1 页 A4 PDF；PDF 文本核对学生卷 0 个答案/解析标记，教师卷 3 题各 1 组答案解析且编号一致。版式自评 4/5：分节、分值、答题区和中文字体清晰；当前图片为受控资产占位符、复杂公式为文本，未达到完整图文出版级。WPS 未安装，TR-9.2 的 WPS 部分仍是外部环境待办，不能标记双软件验收。

## Task 10: P2 发布与真实题源开关
- **Status**: `completed`
- **Priority**: medium
- **Depends On**: Task 9
- **Description**:
  - 在测试环境部署固定依赖并演练旧卷迁移；题库模式默认仅测试/管理员可用，真实题库经许可与审核后再开放。
  - 创建独立 PR，记录模型不可用降级、缺口错误、Word 兼容性与回滚。
- **Acceptance Criteria Addressed**: AC-6, AC-7, AC-13
- **Test Requirements**:
  - `rule` TR-10.1: 模型关闭时仍可登录、题库组卷、预览和导出；旧 AI 卷可读；静态 Pages 不显示题库云端入口。
  - `rule` TR-10.2: 生产备份、依赖版本、服务重启、健康检查和私有题库不可静态访问均有证据。
- **Completion Evidence**: PR #32 合并 main `cd1446d34de2dedb7d510120eb40eb45266eb465`；服务器 `/opt/vep/venv` 安装 `python-docx==1.2.0` 并切换 systemd ExecStart，旧服务单元备份 `/var/backups/vep-agent-pre-p2.service`。数据库/静态备份 `/var/backups/vep-pre-p2-20261209-152913.db`、`/var/backups/chemlab-pre-p2-20261209-152913.tar.gz`。迁移后 users=1/conversations=1/papers=1/progress=5、legacy 消息 4；questions=0，题库默认关闭，fixture 与 DB 静态 URL 均 404。真实题源导入与正式开放仍需授权材料。

## Task 11: P3 能力文件、注册表与实验桥核心
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 1
- **Description**:
  - 扩展 experiment.json 可选 capability 引用及构建校验/公开字段；先写小车与 M6 `capabilities.v1.json`，不向其他实验宣称可控。
  - 新增 `assets/lab-bridge/` 协议、schema 校验、当前 iframe/source/origin 绑定、session/request/revision、超时、取消和旧会话失效。
  - 服务端增加能力读取/参数校验与运行回执持久化基础，明确客户端仿真来源。
- **Acceptance Criteria Addressed**: AC-8, AC-11, AC-13
- **Test Requirements**:
  - `rule` TR-11.1: 无 capability 旧实验注册表不变；非法参数/重复字段/未知 variant/越界默认值构建失败；服务端与前端协议版本一致。
  - `rule` TR-11.2: 伪造 source/origin、旧 iframe 迟到消息、版本不匹配、STALE_STATE、重复 request、超时和取消均被拒绝/清理；无任意代码或 URL 执行通道。
- **Completion Evidence**: 构建脚本验证能力路径、参数、默认值、variant 和阶段规则，注册表仅 2 个 capability；`scripts/test-lab-bridge.mjs` 覆盖超时、伪造 origin/source、session/version、request 幂等冲突和 detach；真实浏览器验证 READY、配置、运行、测量和离开清理。无任意 JS/URL/DOM selector 通道。完整旧 iframe 替换与取消时序仍应由独立 Review 继续核对。

## Task 12: P3 小车共享计算与完整教学链
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 11
- **Description**:
  - 从学生07页面提取同源纯计算模块，UI 与适配器共用；按契约暴露 kg、度、固定条件和种子。
  - 实现 configure/run/getMeasurements、模型/逐差/拟合加速度、计数点、时间步长、停止原因与错误码。
  - 接入“应用并运行”、读数卡、近似/来源说明、run_succeeded 进度和 Agent 解释；补老师可审阅实验指南到知识索引。
- **Acceptance Criteria Addressed**: AC-8, AC-9, AC-11, AC-5
- **Test Requirements**:
  - `rule` TR-12.1: 固定种子数值夹具在约定容差内通过；0.8kg 不被 clamp，g→kg、阶段冲突、缺计数点、停止原因和单位测试通过。
  - `rule` TR-12.2: 浏览器完成确认→配置→运行→读数→解释→进度；重复 request 返回同一 run，离开页面后迟到结果不写入当前会话。
  - `rubric` TR-12.3: 实验解释与证据可读性；scale 1-5；anchors 1=只给公式/误导结论，3=有读数但边界不清，5=先证据后思路，明确误差、近似、单位和下一步；阈值>=4；独立评审。
- **Completion Evidence**: 13 项 Node 数值测试通过，常规 200g/50g 得模型 1.488、逐差 1.49222、拟合 1.492，7 点/T=0.1s/block；0.8kg 结构化拒绝且不 clamp。本地与生产 Chromium 均完成配置→运行→测量→保存，run_count=1；面板显示槽码重力近似与客户端仿真。解释由 `lab_agent.explain(run)` 基于已保存数值生成。自评 4/5，最终独立评分待 Review。

## Task 13: P3 双星 M6 与协议复用
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 11
- **Description**:
  - 从 `sources/astro-lab/src/models/m6.js` 提取共享数值函数并重建天体产物；适配器映射 m1/m2/distance→d，保留 M6 深链和视角。
  - 实现立即完成的纯计算 run、r1/r2/period/angularVelocity/radiusRatio 与物理时间单位；记录 variant=M6 的运行和继续链接。
- **Acceptance Criteria Addressed**: AC-10, AC-8, AC-5
- **Test Requirements**:
  - `rule` TR-13.1: 1.5/1.0/1.2 得 0.48/0.72 au，交换质量半径对调且周期不变；非法距离/单位不明/轨道半径含混返回澄清或字段错误。
  - `rule` TR-13.2: 浏览器经同一桥接完成 M6 配置和读数，不等待动画结束，重复配置不重置视角，学习中心可回到 M6。
- **Completion Evidence**: 14 组 Node 断言通过；本地与生产浏览器经同一 LabHost/LabRuntime 获得 r1=0.48、r2=0.72 au、T=26237034.97s、ω=2.3947772e-7 rad/s，且无需等待动画结束。配置调用现有 shell.set 同步控件，不重新打开模型或重置视角；学习中心继续链接 `?exp=M6`。交换质量周期不变由 Node 夹具覆盖。

## Task 14: P3 Agent 受控编排、真实模型开关与发布
- **Status**: `completed`
- **Priority**: high
- **Depends On**: Task 12, Task 13
- **Description**:
  - 服务端接入白名单 search/capabilities/propose_setup/compose_paper 与动作持久化；浏览器动作需确认，回执绑定 turn/action/run。
  - 先用确定性 mock/受控意图跑通，再以最少真实请求验证模型结构化能力；弱工具模型走预定流程。
  - 增加实验控制功能开关、超时/降级提示、部署备份与独立 PR；更新知识指南。
- **Acceptance Criteria Addressed**: AC-11, AC-12, AC-13
- **Test Requirements**:
  - `rule` TR-14.1: 无浏览器、未确认、过期/跨用户 action、重复 observation、模型超时和提示词注入样本均不能扩大权限；失败可转理论/手工链接。
  - `rule` TR-14.2: A/B 两条端到端路径在 mock 下通过；真实模型能力若不可用则明确记录阻塞，不伪称已验证，题库/Word/公共目录仍可用。
- **Completion Evidence**: `lab_agent.py` 实现白名单确定性意图，`lab_actions` 状态 proposed→confirmed→used，run 绑定 user/conversation/turn/action/session/revision/params；HTTP 测试验证无模型时小车提议保存到正确 turn、0.8kg 只澄清不建动作、跨用户 404、重复 run 与参数/会话冲突。PR #33 合并 main `efed36d7a1ed1fad233fa38e476b88bdac88e1d7`，生产备份 `/var/backups/vep-pre-p3-20261209-165110.db` 与静态 tar；线上两实验冒烟通过并清理测试账号。PR #35 修复 used action 二次复用、完整默认参数、turn↔conversation 一致性/不可改绑、并发 action 消费、request/action 唯一索引和换号代次；本地及生产 Chromium 均完成同账号小车连续两次运行，两个 action/run 均成功且 run_count=2。**真实 DeepSeek 工具/结构化输出未验证**；本轮不是真实模型自动编排验收，弱模型走预定工作流。无活动浏览器与过期 action 由服务端测试覆盖，完整双标签人工时序仍可作为补充验收。

## Task 15: P4 题目截图与确定性映射（后续独立阶段）
- **Status**: `blocked`
- **Priority**: low
- **Depends On**: Task 12, Task 14, 真实题源与上传策略确认
- **Description**:
  - 在文本链稳定后实现有限图片上传、EXIF 清理、大小/像素/并发限制和临时保留策略。
  - 输出 subject/topic/quantity/givens/apparatus/ambiguities；LLM 只识别原文，代码负责单位、范围、步长与约束；覆盖常规/改装/含混/化学结构样本。
- **Acceptance Criteria Addressed**: AC-9, AC-11, AC-13
- **Test Requirements**:
  - `rule` TR-15.1: 超限/伪造图片/EXIF/并发与日志脱敏测试通过；0.8kg 改装和含混距离不会被静默执行，必须报错或请求确认。
  - `rubric` TR-15.2: 5–10 道物理与 5–10 道化学授权样本的映射准确率经教师验收；scale 1-5；阈值>=4；逐题证据与误报记录。
- **Blocked By**: 真实授权题样例、教师验收样本，以及原图保存期限/发送方/是否持久化的产品与隐私决策均未提供。
- **Unblock Condition**: 收到至少 5–10 道物理与 5–10 道化学授权样本、明确上传保留策略和视觉模型可用性；届时先做上传/解析夹具，再由教师逐题验收。
- **Notes**: 真实题样例和题源许可未提供，未满足前本项只能开发上传/解析夹具，不能宣称正式题目验收完成。当前未实现图片上传，也未宣称 P4 完成。

## Task 16: 全量独立 Review 与最终交付
- **Status**: `completed_with_external_acceptance_gaps`
- **Priority**: high
- **Depends On**: Task 6, Task 10, Task 14
- **Description**:
  - 队列完成后由全新上下文只读审查需求覆盖、鉴权/迁移/并发/数值/协议安全和部署卫生；问题物化为 remediation issue 后复审。
  - 汇总三条主验收路径、测试覆盖、已知偏差、真实题源/WPS/模型能力外部阻塞、PR 和回滚记录。
- **Acceptance Criteria Addressed**: AC-1 至 AC-13
- **Test Requirements**:
  - `rule` TR-16.1: 每个 AC 有独立证据，所有 rule 通过，无 actionable finding；敏感路径、密钥、越权和数据库备份检查通过。
  - `rubric` TR-16.2: 教学工作台整体体验；scale 1-5；阈值>=4；独立评审结合三条路径与桌面/手机证据。
- **Completion Evidence**:
  - PR #34/#35/#37/#38/#39/#41 已合并；最终运行时 main `9f7052acf7107426b36a7a0501dea171eceb0497`。remediation issue #36 记录首轮发现、修复和证据；PR #41 进一步闭环旧 completed 继承、confirmed action 复用、空 request ID、旧重复键迁移和乱序重试边界。
  - Python **98 项通过**，`npm run check` 与 `npm run test:lab` 通过；标准库 trace 行执行率 turns 89%、lab_runs 89%、learning_progress 93%、lab_agent 84%、question_bank 80%、paper_export 92%（行覆盖，非分支覆盖）。
  - 本地与生产 Chromium 验证小车/M6 配置、运行、读数、保存；小车连续两次运行使用不同 action，run 均绑定原 conversation/turn，run_count=2；换号不显示旧对话；Pages 真实环境 0 `/api`、0 pageerror、无云端入口，390px 无横向溢出。
  - 生产备份 `/var/backups/vep-pre-review-fix-20261209-180341.db`（600）、`/var/backups/vep-pre-final-edge-20261209-204155.db`（600）及静态/后端 tar；`PRAGMA integrity_check=ok`，索引 `idx_runs_action_once`、`idx_lab_actions_user_request` 已建立。最终仅保留真实用户 `zhanglin`，conversations=1、papers=1、progress=5、legacy messages=4，测试账号及 run/action 已清理。
  - 敏感静态路径 404，私有导出未登录 401，密钥模式扫描 0 命中；health 仅含 `ai_configured:true` 与 `capabilities:2`。真实 DeepSeek **普通问答**线上验证 completed、6 sources 并持久化；不代表结构化工具编排已验证。
  - 独立视觉评审首轮 3/5，整改后复评 **4/5**，达到 AC-12 阈值；截图在 `Desktop/VEP-P3/`，P1 在 `Desktop/VEP-Agent-P1/`。
- **External Acceptance Gaps**:
  - AC-7 的 WPS 打开未验证（本机无 WPS）；Microsoft Word 16.0 已打开并导出 PDF。
  - AC-11/Open Questions 的真实 DeepSeek 结构化输出/工具调用未验证；当前使用白名单确定性意图与受控工作流。
  - 真实授权题库、正式题单与教师选题验收未提供；生产题库保持关闭，14 道合成题仅为夹具。
  - 完整双标签人工压力、键盘/输入法全矩阵未录屏；已有服务端并发测试、组合输入法保护和既有冒烟，不能等同全部人工验收。
  - P4/Task 15 仍 blocked，未实现图片上传；不得宣称 AC-9 的截图映射或教师读图准确率通过。
- **Notes**: 代码、测试、部署与可在本环境完成的 Review 已闭环；上述外部条件未满足前，AC-1–AC-13 不能全部签字为“无任何待验项”。后续收到真实题源/WPS/模型工具能力后，应补对应证据再关闭这些差距。
