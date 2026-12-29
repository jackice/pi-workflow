# Pi Workflow v3.2.0 H1 冻结契约

状态：**H1 契约冻结稿（红测阶段）**  
日期：2026-12-29  
基线：设计基线 `dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-design.md`、实施计划、TUI 专项规范；H0 取证见 `docs/v320/h0-report.md`。  
原则：实现可以修正，冻结契约不得静默弱化；变更须 ADR + 独立复审。

## 1. 不可违反原则（N01–N10）

| ID | 冻结约束 |
|---|---|
| N01 | Native 模式完全透传 Pi：无 workflow run、无额外 system prompt、无 guard、无路由模型调用、无 workflow widget/timer。 |
| N02 | Managed 不改变 Pi 原生工具注册与 Skill discovery；普通 Bash/未知扩展工具/Task/Skill 可用，不用工具名白名单替代权限与质量。 |
| N03 | 质量门禁独立于工具权限；完成必须有真实证据、真实用户审批和实际交付验证。 |
| N04 | 业务流由 YAML 声明（角色、stage、输入输出、条件、风险、预算、质量），不按 workflowId 硬编码 writing/coding。 |
| N05 | 角色由 pi-subagents 管理；主 Agent 与外部 Skill 共存；独立 reviewer 不得由 main 自评冒充。 |
| N06 | Code/Document/Report 采用适用质量规则；Document 不强制 Git、red-green、SDD worktree；Code 不降 Git/manifest/red-green。 |
| N07 | 用户自然语言交付意图是目标事实源；显式命令优先；目标可修订，旧审批/证据不得错误复用。 |
| N08 | 状态来自 journal/reducer；projection 是只读视图；TUI 不造第二状态、不作为流程正确性前提。 |
| N09 | 不修改 Pi 上游；不重写 pi-subagents/approval-gate/todo/LSP/DAP；不引入第二个流程引擎或 UI 框架。 |
| N10 | 验收以真实宿主、真实安装包、多个模型及失败路径为准，不接受仅 Engine happy path。 |

## 2. 模式、选择与激活状态机

### 2.1 选择策略与约束

- `SelectionPolicy = {kind:'native'} | {kind:'auto'} | {kind:'pinned', workflowId}`
- 单次 `explicit` 属于当前用户请求，不改写持久 mode。
- `ExecutionConstraint = 'default' | 'plan'` 独立于选择策略；`enabled=false` 为显式 off。
- **新 session 默认 `enabled=true + native + default`**；Native 是初始默认透传，不注入 workflow prompt/guard/run/UI。Auto 仅由用户显式 `/workflow auto` 或用户明确的默认配置启用，不能默默拦截所有会话。
- active run 仍是唯一非终态索引；同 session 重开可恢复已保存 pin/Plan 偏好，但不恢复执行；fork/new 不继承 active run 或既有授权。
- `activeRun` 存在时，用户 follow-up 继续属于该 run；不得因 Auto 再次另建新 run。
- 结束/取消后恢复基础模式（Native/用户已选偏好），不残留 workflow guard、widget 或 timer。

### 2.2 激活优先级

1. 显式 `/workflow use <id>`：仅对下一次有效任务生效；若携带明确目标/路径，先冻结 Goal/target/source/reason/requestedPaths。
2. 显式 `/workflow pin <id>`：持续绑定，直到 unpin/off；每次新任务重新冻结本次 Goal/target，不复用旧 G0/证据。
3. `auto`：低置信度保持 Native 或向用户澄清；只对满足强制工程任务条件的请求路由到推荐 workflow，不得由模型自行解除门禁。
4. 模型工具 `workflow` 不得在 Auto 中自行选择 Native 绕过质量门禁；用户主动使用 Native/off 的自由保留，但必须由真实用户命令触发。

### 2.3 状态转换（冻结）

- **生命周期状态（Host 级）**：`native`（默认透传）、`idle`、`routing`、`awaiting-authorization`、`running`、`awaiting-approval`、`blocked`、`paused`、`recovering`、`completed`、`cancelled`、`failed`、`unknown`。
- **UI 节点状态（17 状态，TUI §4.2/§10 唯一字典）**：`pending`、`running`、`awaiting-approval`、`awaiting-authorization`、`waiting`、`passed`、`blocked`、`failed`、`paused`、`repairing`、`recovering`、`finalizing`、`completed`、`cancelled`、`skipped`、`invalidated`、`unknown`。
- **Engine RunStatus ↔ UI 映射（冻结）**：
  | Engine run.status | UI run/runtimeState | 说明 |
  |---|---|---|
  | `ready` | `waiting`（或实际 G0 `awaiting-authorization`） | 未开始正式执行；`pending` 表示已编译未开始，不混用 `waiting` |
  | `running` | `running` | active；子节点由真实 cursor/task 状态决定 |
  | `repairing` | `repairing` | review/check 修复轮次 |
  | `blocked` | `blocked` | 非终态，保留当前节点与原因 |
  | `finalizing` | `finalizing` | 等待交付/seal receipt |
  | `completed` | `completed` | 仅终态 seal 后 |
  | `cancelled` | `cancelled` | 用户取消/安全收尾后 |
  | 新增 `paused`/`recovering`/`failed`（H6） | 同名 UI 状态 | H1 先冻结映射；实现前不得伪造该状态 |
  | 无法核实/缺历史 | `unknown` | 不按位置推断 passed |
- **主转移（UI/生命周期）**：`native/idle → routing → awaiting-authorization → running → (awaiting-approval | waiting | repairing | recovering) → finalizing → completed`；其中等待 Task/外部结果映射 UI `waiting`，等待用户审批映射 `awaiting-approval`，review/verify 节点由真实节点状态表达（不引入未定义顶层 `waiting_subagent`/`verifying` 状态）。任意 active 可被真实用户取消至 `cancelled`；真实失败至 `failed`；缺证据/资源不明至 `blocked`；安全点可 `paused`；恢复中为 `recovering` 后返回 running 或 blocked。
- 任何写入/正式实施前必须完成 G0 授权与 scope 冻结；G0 未批准不得 dispatch。
- 目标/范围/风险变更触发 revision：重新评估 risk/variant/target、使旧 G0/下游证据失效或按影响分析复用（reused/invalidated/replayRequired），并重新取得需要的用户授权；旧 epoch 回执/租约/任务结果不得推进新 epoch。
- cancel/finalize 幂等；存在未知在途操作或未对账资源时不得进入 completed/cancelled 终态（可进入 `blocked/recovering` 或 reconcile_required）。
- replay 只按 journal 重建已提交状态；未提交/迟到/重复事件忽略并记录；paused 仅真实安全点，活动 Task 不伪暂停；恢复须核对 artifact/Task/lease/claim。

## 3. Goal、Target、Risk、Variant 与 Epoch

- Goal 冻结字段：`goal`（原始用户意图）、`intent`（deliver/verify 等意图分类）、`delivery`（code/document/report）、`target`（document 的 `response | project-file` 或对应交付形态）、`requestedPaths`、`acceptanceCriteria`、`scope`（root/allowedPaths/canonical 规则）、`source`、`reason`、`risk`、`revision`、`definitionDigest`。
- target 解析优先级：显式命令 > 清晰自然语言意图（中英文、否定、解释性 HTML 字样、多文件/越界、无路径）> 合法默认；含文件需求不得静默落为 response；歧义须澄清或提出候选批准。`workspace`/`report` 不是通用 Target 枚举；报告通过 report delivery 声明，写入必须走合法的 document project-file 或对应已声明 branch。
- 每个 run 有单调 `epoch` 与 `revision`；旧 epoch 的回执/租约/approval/review/check 结果不得推进新 epoch。
- 变体选择取当前 risk 与已冻结定义；目标/风险升级产生新有效 revision，不修改历史事件。

## 4. 能力、权限、质量（三分法）

- **Capability**：Pi 原生工具、Skills、Task、Bash、扩展工具；Managed 保持发现与默认注册不变，动态扩展可用；缺失能力明确显示。
- **Permission**：外部 approval-gate（真实副作用/危险命令）、Workflow G0/Gates（流程级授权与 scope）；外部 deny 必须保留，Workflow 不吞掉也不替代外部审批。
- **Quality**：证据要求、独立 review、验证命令、交付读回、完成 seal；质量门禁不得表现为全局工具白名单。
- 模板阶段提示方法，不限制 Skill 使用；正式推进只能由受信 Host/Engine 收取可信回执完成。

### 4.1 Gate/lease 交接

- 适用组合：先获取 Gate quiescence lease，再获取 workspace claim，持久化 intent 后 spawn；结束时反序释放并确认回执。
- 无适用 Gate 入口的受支持组合记录 lease N/A 和对应静止条件；有入口但 acquire 失败不得 fallback 到 N/A。
- lease/claim 未知时停止新 effect，保留已有保护并进入 `reconcile_required`。

## 5. 声明式 YAML v3 契约

### 5.1 顶层

`version: 3` 必填。七种 stage kind 不变：`agent | approval | task-loop | verify | review | fanout | complete`。  
顶层字段冻结：`id/name/description/execution/access/delivery/risk/variants/targets?/ui?`。

### 5.2 可选扩展（H1 冻结）

- `ui.icon`：严格可选 schema，八个 semantic key，缺省 `workflow`；不按 workflowId 硬编码。非法图标定义拒绝，不影响质量/权限。
- `review.inputs`：只能引用已注册的既有产物，禁止前向/dangling 引用；角色在 activation 前校验。
- `targets`/`when: project-output`：document response 分支仅转换有效策略；code 不因 response 默认变 readonly。
- 内置与自定义定义共用 schema；未知字段、重复 ID、缺 complete、非法角色/strategy、风险降级、预算上限违规必须明确诊断，禁止静默 fallback。

### 5.3 Loader/Registry 优先级与快照

- 优先级：内置 < 全局 `<agentDir>/workflows` < 项目可信且 opt-in 的 `.pi/workflows`；同名覆盖记录来源；invalid 诊断不静默覆盖有效定义。
- 激活时冻结 compiled snapshot、definition digest、角色绑定的 agent digest；热编辑定义不影响 active run。
- 旧有效 v3 YAML 保持可读取；旧 journal 若不能安全恢复则显式 blocked 或由用户结束并新开，禁止伪转换。

### 5.4 Writing 冻结分支（3 风险 × 2 目标 = 6 分支）

统一每个分支必须包含 `research → outline → draft → independent review (editorial-review) → polish → verify → complete`；`project-output` 额外包含 `deliver-file`（task-loop），standard/complex 按设计增加 `outline-approval`/审批与 spec/plan 节点。所有 stage ID 以设计 §6.2 与 TUI V03（9 nodes: research, outline, outline-approval, draft, editorial-review, polish, deliver-file, verify, complete）为准。

| 分支 | 精确 stage 基线 | 适用要求 |
|---|---|---|
| simple-response | research → outline → draft → editorial-review → polish → verify → complete | 不强制 Git/TDD/workspace；事实/来源核验按需透明 |
| simple-project-file | research → outline → draft → editorial-review → polish → deliver-file → verify → complete | 非 Git 可用；实际读回路径/hash/非空/编码/HTML parser 校验 |
| standard-response | research → outline → outline-approval → draft → editorial-review → polish → verify → complete | 独立审阅；按复杂度审批 |
| standard-project-file | research → outline → outline-approval → draft → editorial-review → polish → deliver-file → verify → complete | 写入前 G0/scope；check manifest 仅真实工程验证，不要求 red-green |
| complex-response | research → outline → outline-approval → draft → editorial-review → spec → spec-review → spec-approval → polish → verify → final-review → complete | 多证据/来源约束；spec-review/approval 与 final-review 按声明出现（H2 ADR 0002 与 engine/schema 顺序对齐） |
| complex-project-file | research → outline → outline-approval → draft → editorial-review → spec → spec-review → spec-approval → plan → plan-review → plan-approval → polish → deliver-file → verify → final-review → complete | 真实文件/结构校验，不伪装代码 TDD；补全 spec-review/plan-review 以满足独立审阅契约（ADR 0002） |

## 6. Artifact、Receipt、Evidence 与交付

- Artifact 记录 `id/type/digest/producer(runId,epoch,stage,revision)/inputs/inputDigests/contentDigest/storageRef/timestamp`；下游只能引用已存在产物且校验 digest。
- Receipt 必须由受信适配器/真实宿主产生，字段冻结：
  - ApprovalReceipt：真实用户授权、artifactDigest、scopeDigest、runEpoch。
  - ReviewerReceipt：task/run/reviewer 身份、主制品 digest、inputs digest、findings、reviewer digest。
  - ValidatorReceipt：checker、输入 digest、实际退出状态、时间、输出摘要、失败原因。
  - DeliveryReceipt：response message ID 或 file path/hash/size、target、checker IDs。
- 模型文本、工具参数、旧 epoch 回执、未 journal 的早到结果不得作为完成证据。
- 交付：
  - `response`：完整 draft/verification 后真实用户可见消息回执，seal complete；不得虚报发送或重复发送正文。
  - `project-file`：真实路径读取、存在/非空/hash/编码/格式（HTML 使用 parser）检查；写后修改/过期稿阻断。
  - `report`：同样有实际内容与验证 receipt。
- 验收契约映射：Acceptance Requirement → Verification Method → Actual Evidence → Current Snapshot → Verified Result；缺失任一项不得完成。
- HTML parser 选型：`parse5`（最小可靠 parser，H1 决策；H4 实现并锁定版本/证据；禁止正则冒充完整 parser）。

## 7. 预算与性能

- Budget schema 与设计一致：`maxParallel`、`maxDelegations`、`maxRepairRounds`（不得新增未声明的 `maxAgentAttempts`）；由 journal 派生并持久硬消费，耗尽即 blocked，不静默重试。运行级重试上限如需要必须在 Contract/ADR 中显式定义，不在 H1 偷加。
- 性能阈值沿用既有 `performance-budget.json` 并全部保留（H0-01 benchmark 已实测）；新增 v3.2 阈值见 `performance-budget-v320.json`，其中 HUD coalescing/RSS/active latency 为 H1 暂定上限（`provisional_pending_H8_measurement`），H0 未冒充已实测；H8 按冻结 protocol（平台/版本/热身/样本/RSS/handles）验证，只能收紧或经 ADR 修订，不得放宽旧阈值。

## 8. Projection v2 兼容与订阅契约（H0-08/H1 冻结）

- 保留现有 `workflow:projection:v2` 顶层字段与类型，包括 `goal:string`、`tasks:{completed,current}`、`revision:number`、`generation` 等（H0 快照键集合）。
- 追加可选嵌套 `flowV320`（仅供 v3.2 TUI），逐字段与 TUI 专项 §10 对齐冻结（字段清单见 `docs/v320/flow-v320-contract.json`，H7 实现测试必须匹配，不得省略必需字段）：
  `FlowNodeState = 'pending'|'running'|'awaiting-approval'|'awaiting-authorization'|'waiting'|'passed'|'blocked'|'failed'|'paused'|'repairing'|'recovering'|'finalizing'|'completed'|'cancelled'|'skipped'|'invalidated'|'unknown'`（17 状态）
  `FlowNodeView = { id:string; stageId:string; kind:string; label:string; state:FlowNodeState; active:boolean; agent?:string; model?:string; taskId?:string; startedAt?:number; endedAt?:number; evidenceRefs:readonly string[]; reason?:{code:string;summary:string;source?:string}; reused?:boolean; children?:readonly FlowNodeView[] }`
  `FlowV320 = { runId:string; epoch:number; seq:number; definitionDigest:string; name:string; icon:string; target?:string; risk:string; goalSummary:string; scopeSummary?:string; runtimeState:FlowNodeState; stageIds:readonly string[]; nodes:readonly FlowNodeView[]; edges:readonly {from:string;to:string;kind:'next'|'branch'|'join'}[]; activeIds:readonly string[]; progress?:{passed:number;total:number}; taskProgress?:{active:number;total:number}; startedAt?:number; endedAt?:number; currentGate?:{kind:'g0'|'approval'|'review'|'verify'|'delivery';stageId?:string;receiptStatus:'pending'|'valid'|'invalid'|'unknown';artifactDigest?:string;reason?:string} }`
  规则：`model` 只显示实际值，配置默认不得冒充实际；`evidenceRefs` 仅引用授权 receipt/store；`reason` 不装 raw 日志/secrets；`nodes` 包含声明式 skipped 节点；`edges` 只指向本 epoch 真实节点且无真实分支不创建；`progress` 只统计有效顶层 stage（skipped/invalidated 不计通过，0/0 不显示百分比）；`taskProgress` 只统计真实 task；未知/无历史事实时显示 unknown，不得按位置推断 ✓；不得用旧 taskBindings 计算 stage progress。
- 兼容锁：
  - 发布者：每个 run/revision emit 完整 snapshot；订阅者可用 `pi.events.on('workflow:projection:v2', handler)`，返回 unsubscribe；attach 时可请求/读取当前 snapshot（若宿主无请求通道则从最后一次事件恢复，并在无 snapshot 时显示 unknown/headless 文本）。
  - 订阅者：必须过滤旧 runId/sessionId/revision/seq 事件；session switch/dispose 清理订阅；无双状态。
  - 有效顶层 `passed/total`：skipped/invalidated 不计通过；complete 仅在 seal 后通过。
  - 无 TTY/headless 输出纯文本或 JSON projection；渲染异常不得阻塞 run。
- 现有消费者检索：H0 未发现外部消费者（`pi-prompt`/`pi-session-todo`/`pi-tool-ui`/`pi-subagents`/`pi-approval-gate`/`pi-ui`）；H7 实现仍须保守兼容旧字段。

## 9. TUI 状态、动作与快照（H1 冻结接口，H7 实现）

- 状态集合：`native`（0 行/0 timer）、`pending`（Use/Pin 一行）、`active`（HUD 固定行数、按宽度）、`paused/blocked`、`approval`、`terminal`（一次性通知并清 widget）、`headless`。
- 动作：`/workflow show [runId]`、`history [runId]`、inspect、follow、tab/focus、折叠/滚动、help、Esc 退出；Enter 不授权；审批动作必须走 Host actual commands 与真实用户，不重用外部 ApprovalView 作为 G0/spec/plan。
- V01–V15 fixtures 与 UI01–UI15 映射按 TUI 专项 §12–13 冻结；快照包含 W/H/theme/icon profile/focus/selection/scroll/固定时间；不自行更新 snapshot 规避差异。
- H1 冻结产物：
  - `tests/fixtures/ui/v320/v01.json` … `v15.json`（15 个，`fixture:true`，含 compiledPlan/journal/receipts/task/approval 与固定 W/H/profile/theme/focus/selection/collapse/scroll/time）。
  - `tests/fixtures/ui/v320/*.snap`（V01 empty、V02 pending、V03 120/80/30/ascii30、V04–V15；含 V15 headless/no-active/unavailable）。
  - `tests/fixtures/ui/v320/tokens.json`（17 状态 glyph/tone/Inspector 映射、8 identity icon semantic key、spacing/layout/sizes、ui.icon 可选 schema 冻结）。
  - 生成器：`scripts/v320-h1-fixtures.mjs`；护栏测试：`tests/contracts/v320-h1-fixtures.test.ts`。
- UI01–UI15 映射冻结在 TUI 专项 §12（V01/V02→UI01，V03→UI02，全部状态→UI03，V07→UI04，V08/V09→UI05，V04/V05→UI06，V06/V10→UI07，V11/V12/V14→UI08，V07–V14→UI09，边界→UI10，共装→UI11，V15→UI12，真实主题→UI13，流式/性能→UI14，独立视觉→UI15）。
- `docs/v320/contract.md` + fixtures/snapshots 进入独立视觉审核；真实终端（tmux/Ghostty）证据在 H7/H8 补齐。

## 10. Acceptance 映射（A01–A28 冻结）

| ID | 契约归属 | 主要验证阶段 |
|---|---|---|
| A01 | N01 Native 等价 100 请求 | H3/H5/H8 |
| A02 | N02 Managed 原生能力 + 外部 deny | H3/H5 |
| A03 | Skill/last30days/Surf 真实或等价执行 | H5/H9 |
| A04 | Task/role registry + custom role + reviewer 独立 | H5 |
| A05 | Plan 语义与真实权限不混淆 | H3/H7 |
| A06 | Auto/Native/Use/Pin/去重/自然语言目标 | H3 |
| A07 | 七 kind、writing 6 分支、内置/非法定义 | H2 |
| A08 | 全局/项目覆盖、snapshot、无需改 TS | H2 |
| A09 | G0/scope/审批 digest/same-batch 竞态/提前观测 | H3/H4/H5 |
| A10 | Feature simple/standard/complex 真实 TDD/SDD | H4/H5 |
| A11 | Bug 复现/regression/失败路径 | H4/H5 |
| A12 | Refactoring equivalence/Performance benchmark | H5 |
| A13 | Writing 自然语言 HTML 真实文件核查 | H3/H4/H8 |
| A14 | Writing 3×2、非 Git、错误/空/坏 HTML/过期阻断 | H4/H8 |
| A15 | Investigation/Review/自定义流程证据 | H4/H5 |
| A16 | 双向 revision 复用/重新审批/旧 epoch 拒绝 | H6 |
| A17 | Cancel/finalize/恢复/资源对账/不误取消外部任务 | H6 |
| A18 | scope/path/symlink/dirty/权限拒绝/不删用户文件 | H4/H6 |
| A19 | validator/审批/review receipt 伪造/回放/缺失阻断 | H5/H8 |
| A20 | Projection 与 journal 一致；UI03–05/UI08 | H7/H8 |
| A21 | HUD/图/详情/审批/焦点/键盘；UI01/02/04/06/07/09/15 | H7/H8 |
| A22 | 30–160 列、CJK/主题/resize/stream；UI03/10/13/14 | H7/H8 |
| A23 | 多扩展共装/RPC/降级/无直接 pi-tui；UI11/12/13 | H7/H8 |
| A24 | Goal continuation/compaction/restore/fork 不降门禁 | H6 |
| A25 | npm pack 实装/真实 Pi CLI 七流程回归 | H8 |
| A26 | 性能预算 + UI 刷新/泄漏；UI14 | H8 |
| A27 | 多模型 Native/Managed 对照质量评估 | H9 |
| A28 | 独立审阅/freeze/授权发布/生产 smoke/回滚 | H9 |

## 11. H1 Red-first 清单与当前证据

- Red 测试：`tests/contracts/v320-invariants.test.ts`，当前 9 项：1 pass / 8 预期 fail（`docs/v320/h1-evidence/red.log`）。
- H1 契约回归：`tests/contracts/v320-h1-contract.test.ts`，10/10 pass（loader 优先级/旧 journal/角色/Plan/同批 barrier/旧 epoch 清理）。
- Fixtures 护栏：`tests/contracts/v320-h1-fixtures.test.ts`，3/3 pass（`docs/v320/h1-evidence/fixtures.log`）。
- 证据 manifest：`docs/v320/h1-evidence-manifest.json`；校验：`tests/contracts/v320-h1-manifest.test.ts` 3/3 pass（哈希/命令/性能阈值）。
- 场景矩阵：`docs/v320/h1-scenario-matrix.md`；回执签名：`docs/v320/h1-receipt-signature.md`；性能冻结：`docs/v320/performance-budget-v320.json`；ADR：`docs/v320/adr/0001-h1-contract-freeze.md`。
- 独立复审交接包：`docs/v320/h1-rereview-handoff.md`；最终复审结论：`docs/v320/h1-rereview.md`。

- 红测文件：`tests/contracts/v320-invariants.test.ts`。
- 已复现旧缺陷（H0/H1 red，仍是 H2–H6 实现输入）：
  - 上述 red 测试是基线证据，不代表实现通过；首轮 review 发现与修复见 `docs/v320/h1-review.md`，最终独立复审见 `docs/v320/h1-rereview.md`。
  1. `use writing` + 自然语言保存 HTML 默认 `target=response`，research 阶段 Bash/未知工具被 guard 阻断（H0-02）。
  2. document project-file 在非 Git/无 check manifest 下失败（H0-02 `CHECK_MANIFEST_REQUIRED`；H0-09 非 Git baseline fatal）。
  3. `captureGitBaseline` 非 Git 直接抛错（H0-09）。
  4. Native 100 请求当前基线已可用（红测作为回归护栏）。
  5. `ui.icon` 与 `review.inputs` 尚未在 schema 支持（`v320-invariants` red），留 H2 实现。
- H1 缺口关闭状态见 `docs/v320/h1-evidence-map.md`；H1-6 最终结论需独立复审确认后冻结，不能以本文件自评替代复审。

## 12. 未验证/限制记录

- Grok Bot 无公开可核实 API/源码，不作为依赖。
- H0-03 本机 localhost provider 下 follow_up 返回 schema 校验失败（真实 receipt 已记录，未伪造成功）；真实模型 reconnect 仍在 H9/实装复核。
- H0-07 resize/stream/focus 深度交互留 H7；H0-05 真实网络研究留 H9；H0-09 HTML parser 实装留 H4。
