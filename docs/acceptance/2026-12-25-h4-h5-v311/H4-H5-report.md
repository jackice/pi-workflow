# Pi Workflow v3.1.1 — H4/H5 实施与独立审查修复报告

状态：**H4/H5 独立审查第三轮 PASS（可收口）。首轮 BLOCKED 的 P1-1..P1-4/P2-1..P2-6 与第二轮 BLOCKED 的 Finding 1-4 均已闭合；无剩余 P0/P1/P2；本地验证 121/121 PASS。**

## 首轮独立审查

- Reviewer：`H4H5Review`（只读）
- 结论：**BLOCKED**，H4/H5 不能直接收口
- P1：
  - P1-1 `reviseGoal` 绕过 inflight `RECONCILE_REQUIRED` 且可能先释放 lease
  - P1-2 `greenPassed` 在声明 expectedCase 时允许其他用例 skipped
  - P1-3 Red→Green 测试输入/断言弱化无检测，inline 无 RegressionBinding
  - P1-4 compaction/reload 未重新注入 goal/acceptance/证据/待决 finding，缺少测试
- P2：
  - P2-1 finalize 仅校验 changeset target，未覆盖 review-input 快照漂移
  - P2-2 acceptance ID trim 归一化不一致
  - P2-3 无 plan 变体/ Writing project-file acceptance 覆盖静默跳过
  - P2-4 fresh:false 未记录 rejected attempt，attempt 可重用
  - P2-5 host `/workflow revise` 拒绝仍输出 goal revised；reload blocked run 不可达
  - P2-6 负例测试与报告声明不一致

## 修复内容

### H4 Goal 契约

- `src/workflow/engine.ts`
  - `reviseGoal` 在任何变更/lease reconcile 前检查 `run.inflight`，返回 blocked `GOAL_REVISION_RECONCILE_REQUIRED:<kind>:<operationId>`；不释放 pendingLease，不污染新 revision。
  - `parsePlanTasks` 与 plan artifact 存储统一 `trim` 归一化 acceptance ID；覆盖比较使用归一化集合。
  - `requiredAcceptance` 在无 requirements 时回退到 spec.acceptance；Writing complex project-file 的 spec/plan 契约可覆盖。
  - finalize 对无 plan artifact 且 variant 存在 plan stage 的情况拒绝 `PLAN_ARTIFACT_MISSING`；无 plan stage 的 simple 变体按预定义 N/A 规则由 mandatory fresh review 覆盖完整 changeset（不静默跳过 plan-stage 期望）。
- `src/workflow/host.ts`
  - `/workflow revise` 拒绝时输出 error 原因并返回，不再伪报 goal revised。
  - reload 后可从本 session 最近非终态（含普通 blocked）run 恢复 revise 入口。
- 测试 `tests/e2e/goal.test.ts`：
  - unknown spec ID 精确断言、部分 plan acceptance 覆盖、重复/归一化 ID；
  - 取消/inflight/pendingLease 下 revise 拒绝且不释放保护；
  - host completed run revise 拒绝；
  - reload blocked run revise 成功。

### H5 质量门禁

- `src/workflow/check-report.ts`
  - `greenPassed` 拒绝所有非 passed case（包括额外 skipped/error/xfail）；cleanup unknown、timeout、signal、错误退出码均拒绝。
- `src/workflow/engine.ts`
  - Red 接受时持久化 `dispatchInputs` + `regression.testInputs` 的 `inputDigests` 到 `CheckRecord`；Green 前比对，变化返回 `REGRESSION_INPUT_CHANGED:<id>`，inline 与 serial-sdd 都回到 red 重新建立基线；finalize 再跑 drift 检查。
  - `fresh:false` review 在返回前记录 `rejectedReviewAttempts`（`REVIEW_NOT_FRESH`），不作为已接受 review；重试不能复用旧 attempt。
  - finalize 使用最后一个 review stage，并用 `reviewMatchesSnapshot` 绑定最终 snapshot：`changeset` 要求 packageDigest===`after.digest`，`review-input`/artifact target 按 snapshot+artifact 重新计算期望 digest；漂移返回 `FINAL_REVIEW_SNAPSHOT_DRIFT`（含 readonly report）。
- `src/workflow/projection.ts` + `src/workflow/host.ts`
  - active run 的 `before_agent_start` 注入 bounded context（4096 bytes），包含 goal、acceptance、cursor、check/review/artifact 摘要与待决 finding；保留原有 run/stage/step 前缀。
- 测试：
  - `tests/unit/quality-gates.test.ts`：额外 skipped/error/xfail/stale/cleanup unknown/timeout/signal/错误退出码/合法 Red/Green 与伪 PASS 矛盾。
  - `tests/e2e/simple.test.ts`：Red→Green 改写测试文件/弱化断言被拒并回到 red；fresh:false 被拒且 attempt 不可重用。
  - `tests/e2e/readonly.test.ts`：review-input 最终 review 快照漂移阻断（`FINAL_REVIEW_SNAPSHOT_DRIFT`）。
  - `tests/unit/projection.test.ts`：bounded context 含 goal/acceptance/evidence/findings。
  - `tests/e2e/integrations.test.ts`：compaction/reload/模型切换后重新注入 goal/acceptance/审批上下文，保留 run 与审批且无重复派发。
  - `tests/e2e/workflows.test.ts`：spec acceptance 作为 canonical 集合、plan 未覆盖拒绝；fixture 改为实现文件驱动以符合 Red→Green 输入锁定，不再靠修改测试脚本从失败改通过。
  - `tests/e2e/goal.test.ts` 与 `tests/e2e/complex.test.ts` 同样改为实现文件驱动或补充负例。

## 修复后本地验证（新鲜证据）

- `npm run typecheck`：PASS
- `npm test`：**121/121 PASS**（0 fail）
- `npm run build`：PASS
- bundle SHA-256：`c4c70d73be1cc03ac8064cf8dd21b2b491fc744ba3e58d0246c566b7b82dc497`
- 第二轮复审后新增测试后总数：121/121 PASS
- 相关测试套件：
  - `tests/e2e/goal.test.ts` 7/7 PASS
  - `tests/e2e/integrations.test.ts` 8/8 PASS
  - `tests/e2e/readonly.test.ts` 4/4 PASS
  - `tests/e2e/workflows.test.ts` 13/13 PASS
  - `tests/e2e/simple.test.ts`、`tests/unit/quality-gates.test.ts`、`tests/unit/projection.test.ts` 全部 PASS

## 未完成

- 等待第二轮独立 Reviewer 复查并对 H4/H5 收口。
- H6/H7 证据与 candidate freeze 在本轮源码/bundle 变更后需按流程刷新并绑定最新候选；生产/真实模型授权仍另需用户批准。

## 第二轮复审 findings 修复

- Finding 1：`runChecks` Green 预检仅对 `check.phase === 'red-green'` 执行，独立 `phase:'green'` 检查不再要求 Red 记录；`simple.test.ts` 补 phase:green 正例。
- Finding 2：`regressionInputDrift` 按 `(stageId, checkId)` 只校验最新 passed Red；重建 Red 字节变化后可正常 completion；`simple.test.ts` 补不同字节重建 Red 测试，`complex.test.ts` 补 serial Green 输入变化回 red 测试。
- Finding 3：`buildContextSummary` 将 goal 截断到 240 字符，保证 acceptance/evidence/findings 在 4096-byte 预算内不被挤掉；`projection.test.ts` 补长 goal 测试。
- Finding 4：finalize 绑定最后一个 target 为 `changeset`/`review-input` 的 review stage（readonly report 回退最后 review stage），末尾 artifact review 不再绕过 changeset 快照绑定；`simple.test.ts` 补 trailing artifact review 漂移负例。
