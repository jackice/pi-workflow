# H6 独立复审交接包

## Review Handoff

**目标**
- 只读复审 H6 实现是否满足 v3.2.0 实施计划 §9 H6-1..H6-4 与 Gate A16/A17/A24。
- 重点核查：revision 纯影响分析是否覆盖目标/范围/风险/定义/goal 变更与复用/invalidated/replayRequired；engine epoch/revision 单调与旧 epoch 拒绝；Host revision G0/拒绝保留/不静默删文件；crash/recovery 与 session switch/fork 不继承/不接管。

**范围**
- 实现：
  - `src/workflow/revision.ts`（新增）：纯 analyzeRevision
  - `src/workflow/engine.ts`：epoch/revision/revisions/RevisionRecord、reviseGoal target/scope/decision、epoch 写入 approval/check/review、旧 epoch 过滤、findArtifact epoch、acceptance check epoch
  - `src/workflow/host.ts`：sessionId 变更清空 activeRun/authorization 状态
  - `src/workflow/check-runner.ts`：H5 收口 P2（commandDigest/redaction/report）
  - `tests/integration/v320-revision.test.ts`（新增）
  - H5 收口 P2：reportPaths 归一化、nonGit excludePaths、旧 CheckRecord commandDigest 兼容、effectiveTarget targetRef 入 reviewDigest
- 计划依据：
  - `../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §9 H6、§13 Gate A16/A17/A24
  - Design §6 Goal/Revision、§7 生命周期；`docs/v320/contract.md` §3/§6/§8；`docs/v320/h1-receipt-signature.md`
- 文档/证据：
  - `docs/v320/h6-report.md`
  - `docs/v320/h6-evidence/*`
- 基线：H5 工作树（H5 复审 ACCEPTED）；H6 变更在工作树未提交。

**验证证据**
- Run: `npm run typecheck` → PASS
- Run: `node --test tests/integration/v320-revision.test.ts` → 3 pass / 0 fail
- Run: `node --test tests/contracts/v320-invariants.test.ts` → 9 pass / 0 fail
- Run: `node --test tests/e2e/goal.test.ts` → 12 pass / 0 fail
- Run: 全量测试（含 invariants）→ 212 pass / 0 fail

**Reviewer 请重点核查**
- `analyzeRevision` 是否满足保守失效/复用/replayRequired 语义；engine reviseGoal 的 target/scope/risk/definition 校验与原子持久化。
- epoch/revision 是否所有回执路径被绑定并拒绝旧 epoch（approval/check/review/artifact/task binding）。
- Host revision 拒绝/批准、G0/workspace、旧 workspace 保留与不静默删除；session switch/fork 清空是否彻底。
- revision 后 artifacts 清空与 replayRequired 决策不一致、双向 A→B→A 复用缺失、Host target/scope 命令缺口、revision crash injection 缺失是否构成 P1。
- 全量回归是否未弱化；旧 v1 journal/legacy run 兼容性。

**产出要求**
- 只读复审；按 P0/P1/P2 列出文件:行号、证据、建议；若无 P0/P1 阻断，请明确写出 `H6 ACCEPTED — OK TO ENTER H7` 并列出非阻断限制。
- 不要修改文件；不要运行完整 suite（单文件测试或只读检查可按需少量执行）。

## 首轮复审发现处理（二次复审依据）

- P1-1 target/scope/requestedPaths：`reviseGoal` 增加 `requestedPaths` 输入，从新 goal（extractRequestedPaths + normalizeProjectPath）解析并在 project-file 目标下强制非空（`GOAL_REVISION_PATH_REQUIRED`）；Host `/workflow revise` 调用 resolveTarget，解析新 target/requestedPaths/allowedPaths（target 改变时合并 requested 路径），变化时重新 G0/preauth 校验，并把 target/scope/requestedPaths 传给 engine；新增 response→project-file 完整交付回归（`v320-revision.test.ts`）及 Host impact 通知。
- P1-2 baseline：revision commit 前按新 target/allowedPaths/requestedPaths 用 `captureRunBaseline` 重建并持久化 `run.base`，同时记录 `residualPaths`（旧 epoch 变更残留，不删除）；新增 ignored 预存文件 response→file 与 file→response 不误报 SCOPE/写回归。
- P1-3 reuse/replayRequired：`RevisionRecord` 归档旧快照与 artifacts；修订到历史匹配快照（同 goal/target/allowed/requested/risk/definition）时复用首个 review stage 之前且依赖闭包完整的旧 artifacts，克隆到新 epoch 并标记 `reusedFromEpoch`，cursor 定位到复用来源后的 stage；impact decision 对应更新 reuse/invalidated/replayRequired，并在 Host 通知展示 reuse/invalidated/replayRequired/new target/requestedPaths；新增 A→B→A 复用回归。
- P1-4 inflight crash：Engine `advance`/`submit` 入口对 `run.inflight` 直接阻断 `RECONCILE_REQUIRED:*`；Host `session_start` 对 running+inflight/pendingLease 先调用 engine.recover；新增 inflight running 不能 advance/submit 重复派发回归。
- P2 部分：goalSnapshot 在 revision 时更新 goal/target/requestedPaths/risk/revision/scope；Host revise preauth 校验 allowedPaths 覆盖。
- 保留限制：Host 风险升级 approval 尚未生成独立新 G0Receipt 字段（仍记录 revision decision/requiresG0 与 G0 prompt/preauth）；workspace-intents 启动恢复对账未实现；revision prepare/commit 二分崩溃夹具未新增；TDD 例外/cancel 等 H5 既有范围限制不变。

**更新验证证据**
- `h6.log`：7 pass / 0 fail
- `invariants.log`：9 pass / 0 fail
- `goal.log`：12 pass / 0 fail
- `regression.log`：全量 216 pass / 0 fail
- `typecheck.log`：exit 0

**二次复审请求**
- 只读复审；重点验证 P1-1/P1-2/P1-3/P1-4；按 P0/P1/P2 列文件:行号、证据、建议；若无 P0/P1 阻断请写 `H6 ACCEPTED — OK TO ENTER H7`。

## 二次复审发现处理（第三次复审依据）

- P1 复用跳过审批：复用 cursor 定位前扫描 `0..maxReusedIndex` 中 `kind==='approval'` 且 target 属于复用 artifacts 的 stage，cursor 落到最早此类 approval；新 epoch 无 approval 回执必须重新批准；`advance` 对当前 epoch 已有复用 artifact 的 agent stage 自动跳过（记录 `REUSED_ARTIFACT`），批准后直接继续 review/polish，不重写已复用 draft。新增 writing standard A→B→A 回归：落点 outline-approval，approve 后继续，approval epoch=3。
- P2 修复：
  - appliedImpact.artifactDecisions 以 impact + reused 并集构建，复用条目显式 `{decision:'reuse', reason:'history_reuse'}`。
  - Host revise 对 project-file requestedPaths 归一化失败直接 `GOAL_REVISION_PATH_OUTSIDE_ROOT`，与 create 一致。
  - Host revise 仅在 `!preauthorized` 时触发交互 UI，并统一走 `withUiTimeout(..., g0TimeoutMs())`，preauth 不再被 UI 覆盖/挂起。
  - Host revise no-op 仅通知 `no revision changes`，不再复用旧 revision 摘要。
  - revision 时更新 goalSnapshot 的 goal/target/requestedPaths/risk/revision/scope。
- 保留 P2/限制：response→project-file 首次 target 变更仍全量重跑（仅历史快照精确匹配时复用）；活动态 `/workflow target` 未进入 revision 事务；Host revision 未生成独立新 G0Receipt/planDigest；workspace-intents 启动恢复对账与 Host running+inflight 独立回归未补；inflight 无自动 reconcile 清除路径。

**更新验证证据**
- `h6.log`：8 pass / 0 fail
- `invariants.log`：9 pass / 0 fail
- `goal.log`：12 pass / 0 fail
- `regression.log`：全量 217 pass / 0 fail
- `typecheck.log`：exit 0

**第三次复审请求**
- 只读复审；重点验证 P1 approval gate 不再被复用跳过与 P2 修复；按 P0/P1/P2 列文件:行号、证据、建议；若无 P0/P1 阻断请写 `H6 ACCEPTED — OK TO ENTER H7`。
