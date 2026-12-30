# Pi Workflow v3.2.0 — H6 实施报告

日期：2026-12-29  
基线：H5 工作树（H5 独立复审 ACCEPTED，见 `docs/v320/h5-review.md`）。  
范围：H6-1 revision 影响分析、H6-2 Host revision transaction、H6-3 crash injection/recovery、H6-4 continuation；Gate A16/A17/A24。  
独立复审：`docs/v320/h6-review.md`（`H6 ACCEPTED — OK TO ENTER H7`）。

## 1. 交付摘要

### H6-1 revision 影响分析

- `src/workflow/revision.ts` 纯函数 `analyzeRevision`：按 goal/target/scope/risk/definition 输出 changed、requiresG0、artifact/approval/review/check 决策；保守失效与 replayRequired 判定。
- Engine `reviseGoal` 支持 goal/target/allowedPaths/requestedPaths/risk/definition 变更：单调递增 `epoch`/`revision`；`GOAL_REVISED` 持久化 decision；旧 epoch approval/review/check/artifact 不进入新 epoch。
- requestedPaths 在 project-file 目标下从 goal 解析或显式传入，必须存在且位于 root 内，越界返回 `GOAL_REVISION_PATH_OUTSIDE_ROOT`。
- 目标/责任范围变化时重新计算 baseline（排除预存 ignored/已追踪文件，仅追踪 revision 期间变化），不误报预存文件。
- 历史 revision 复用（A→B→A）：精确匹配历史 goal/target/risk/definition 时，在首个 review 前且依赖闭包完整的 artifacts 克隆到新 epoch（记录 `reusedFromEpoch`），cursor 定位：
  - 若复用路径上存在 approval stage 且其 target 属于复用 artifacts，cursor 落到最早此类 approval，新 epoch 必须重新批准；
  - 批准后，`advance` 对当前 epoch 已有复用 artifact 的 agent stage 记录 `REUSED_ARTIFACT` 并跳过，继续后续 review/polish。
- 复用决策 `artifactDecisions` 合并 impact 与 reused 集合；重复相同 revise 请求为 no-op。

### H6-2 Host revision transaction

- Host `/workflow revise` 解析新 goal 的 target/requestedPaths/allowedPaths：project-file 路径越界或缺失直接阻断；会触发 G0：
  - 非 preauth 走交互 UI 且带 `withUiTimeout(..., g0TimeoutMs())`；
  - preauth 仅在归一化后的 allowedPaths/risk 覆盖新 scope 时通过，不被 UI 覆盖；
  - 拒绝保留原 run 状态与 epoch/revision。
- 成功后更新 activeRun 投影、stagePrompt、goalSnapshot；通知包含 revision 与 reuse/invalidated/replayRequired 摘要；no-op 仅通知且不覆盖 stagePrompt。
- response→project-file revision 可完成后续研究/起草/审阅/deliver-file/verify 交付流程。

### H6-3 Crash / recovery

- 沿用 journal 持久化、尾部修复、checkpoint 落后恢复、inflight reconcile、finalize/cancel/lease 恢复回归（T12/lifecycle/recovery/lease）。
- `advance`/`submit` 对 inflight 运行直接 `RECONCILE_REQUIRED` 拒绝派发；Host `session_start` 对 running+inflight/pendingLease 先 recover，blocked+inflight 保持同步恢复保护。
- 未新增 revision prepare/commit 二分崩溃注入夹具（非阻断限制）。

### H6-4 Continuation

- Host session switch/fork 清空 activeRun/stagePrompt/pendingUse/pendingGoal/selectedTarget/selectedRisk/explicitUseGuard；同 session reload 恢复未完成 run。
- compaction/reload/model switch 的 Goal/acceptance/approval 注入沿用既有 T13 回归。

## 2. 验收映射

| 验收项 | 结果 | 证据 |
|---|---|---|
| A16 双向 revision/审批门禁/旧 epoch 拒绝/历史复用 | PASS（独立复审确认） | `v320-revision.test.ts` 8/8、`v320-invariants.test.ts` 9/9、`goal.test.ts` 12/12 |
| A17 cancel/finalize/恢复/资源对账 | PASS（沿用 H4/H5 回归） | 全量 217/217 |
| A18 scope/path/dirty/权限 | PASS（沿用 H3/H4 回归） | 全量 217/217 |
| A24 Goal continuation/compaction/session switch | PASS（session switch/reload/compaction 回归；真实跨进程 fork 由 H7/H8 验证） | `v320-revision.test.ts`、T13 回归 |

## 3. 验证证据

- `docs/v320/h6-evidence/h6.log`：`tests/integration/v320-revision.test.ts` **8 pass / 0 fail**
- `docs/v320/h6-evidence/invariants.log`：`tests/contracts/v320-invariants.test.ts` **9 pass / 0 fail**
- `docs/v320/h6-evidence/goal.log`：`tests/e2e/goal.test.ts` **12 pass / 0 fail**
- `docs/v320/h6-evidence/regression.log`：全量测试 **217 pass / 0 fail**
- `docs/v320/h6-evidence/typecheck.log`：exit 0

## 4. 已知限制

- response→project-file 首次 target 变化仍全量重跑（仅历史快照精确匹配时复用）。
- Host revision 未生成独立新 G0Receipt/planDigest，`goalSnapshot.intent` 在 revision 后保持创建值；当前无运行时门禁消费这些字段。
- 活动态 `/workflow target` 未进入 revision 事务。
- workspace-intents 启动恢复对账、revision prepare/commit 二分崩溃夹具、Host running+inflight 独立回归未补。
- inflight 崩溃后无自动 reconcile 清除路径，保持 blocked 与 formal-action guard；脱困难需人工入口（H7 评估显式 reconcile/abandon）。
- 真实 Pi 跨进程 fork/compaction 实机由 H7/H8 验证。
