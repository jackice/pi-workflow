# H5 独立复审交接包

## Review Handoff

**目标**
- 只读复审 H5 实现是否满足 v3.2.0 实施计划 §8 H5-1..H5-4 与 Gate A04/A09/A10/A11/A12/A15/A19。
- 重点核查：Task/Review 受信回执字段与伪造/超时/缺失角色失败分类；fanout 并发上限与预算硬消费；serial-sdd 双 pass review；review package digest 是否真实绑定 diff/spec/acceptance/scope/check evidence；check-runner commandDigest/secret redaction/inputDigests；runtime adapter 生命周期等待与 fatal 错误；既有回归是否弱化。

**范围**
- 实现：
  - `src/workflow/engine.ts`：AgentResult/ReviewerResult 回执字段与校验、TaskAttemptReceipt/taskReceipts、TaskBinding 扩展、fanout maxParallel 并发、fatal agent/review 阻断、complex serial-sdd 双 pass、reviewContext/packageDigest、check inputDigests
  - `src/workflow/host.ts`：runtime agent/reviewer adapter 受信字段、waitRuntimeTerminal 生命周期等待/超时、review prompt 注入 spec/acceptance/scope/check 上下文
  - `src/workflow/check-runner.ts`：commandDigest、secret 脱敏与 redaction flag
  - `tests/integration/v320-task-receipts.test.ts`（新增）
  - `tests/e2e/workflows.test.ts`：Complex Feature TaskBinding/taskReceipts 断言与双 pass 断言
  - `tests/unit/projection.test.ts`：fixture 增加 maxParallel
- 计划依据：
  - `../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §8 H5、§13 Gate A04/A09–A12/A15/A19
  - Design §5/§6 Task、Review、Check、Receipt；`docs/v320/contract.md` §6/§7/§8；`docs/v320/h1-receipt-signature.md`
- 文档/证据：
  - `docs/v320/h5-report.md`
  - `docs/v320/h5-evidence/*`（h5/workflows/regression/typecheck/h4）
- 基线：H4 工作树（H4 复审 ACCEPTED，见 `docs/v320/h4-review.md`）；H5 变更在工作树未提交。

**实现摘要**
- Agent 回执：validate role/epoch/digest/state/attempt；runtime fatal 错误（NOT_FOUND/TIMEOUT/AGENT_STATE/非法响应等）直接 blocked；成功回执写 taskReceipts + TASK_RECEIPT journal；serial-sdd TaskBinding 带 role/attempt/agentDigest/epoch。
- 并发与预算：fanout 按 run.maxParallel（budget 字段持久化，默认 4，上限 4）并发执行成员，结果按索引聚合，全部到齐后 verifier；delegations 在启动前检查并消耗，预算不够直接 blocked。complex serial-sdd 任务要求两次 fresh/pass review（changeset@task）。
- Review：ReviewerResult role/epoch/reviewerDigest 校验；ReviewRecord 持久化；reviewPackageDigest 绑定 target/snapshot/inputs/allowedPaths/acceptance/requirements/spec/plan/压缩 check evidence；dual-pass snapshotDigest 保持 snapshot+target；Host runtime reviewer prompt 注入上下文。
- Check：commandDigest、stdout/stderr secret 脱敏后 hash、redactionApplied；CheckRecord red/green/integration 均保存 inputDigests；既有 report stale/empty/skipped/error/regression 校验保留。
- Runtime wait：queued/starting/running/cancelling 轮询至 succeeded/failed/cancelled/interrupted；超时 TIMEOUT、未知状态 INVALID_RESPONSE、身份/digest 不匹配 fatal。
- 测试：`v320-task-receipts.test.ts` 6 项；Complex Feature 断言 taskBindings/taskReceipts 与每任务 >=2 pass；全量回归 198/198（除 H6 red）。

**验证证据**
- Run: `npm run typecheck` → PASS
- Run: `node --test tests/integration/v320-task-receipts.test.ts` → 6 pass / 0 fail（`docs/v320/h5-evidence/h5.log`）
- Run: `node --test tests/e2e/workflows.test.ts` → 14 pass / 0 fail（`docs/v320/h5-evidence/workflows.log`）
- Run: 全量除 `v320-invariants` → 198 pass / 0 fail（`docs/v320/h5-evidence/regression.log`）
- Run: `node --test tests/unit/v320-h4.test.ts` → 10 pass / 0 fail（`docs/v320/h5-evidence/h4.log`）

**Reviewer 请重点核查**
- 回执伪造/缺失/超时/角色/epoch/digest/state 是否能在所有 agent/review/fanout/serial task 路径 fail-closed，而不是退回 repair 绕过后成功。
- fanout maxParallel 并发是否真实且不超过上限、结果顺序/verifier 覆盖/预算扣除是否存在竞态；serial-sdd 双 pass 是否可被复用/同 attempt 绕过。
- reviewContext/packageDigest 是否绑定 actual diff/spec/acceptance/scope/check evidence，同时未破坏 dual-pass snapshot 与既有 G5/review 回归。
- check-runner secret 脱敏是否覆盖 env 值，hash 是否基于脱敏输出；red/green/integration inputDigests 与 commandDigest 是否完整。
- runtime wait 对 queued/running/failed/cancelled/interrupted/unknown/timeout 的处理及身份绑定。
- 已知限制：serial-sdd 独立任务未并行；TDD 例外未实现；engine 主动 cancel in-flight Task 未实现（保留 P0-03 未知 inflight 禁止 cancel）；真实 Pi/pi-subagents packed 生命周期未执行；H6 epoch/revision 仍 red。请判断是否构成 H5 P1 阻断。

**产出要求**
- 只读复审；按 P0/P1/P2 列出文件:行号、证据、建议；若无 P0/P1 阻断，请明确写出 `H5 ACCEPTED — OK TO ENTER H6` 并列出非阻断限制。
- 不要修改文件；不要运行完整 suite（单文件测试或只读检查可按需少量执行）。

## 首轮复审发现处理（二次复审依据）

- P1-1 volatile check evidence：`reviewContext` 不再绑定 `stdoutHash`/`stderrHash`/report digest；只绑定稳定语义（checkId/phase/passed/exit/signal/timedOut/cleanup/commandDigest/inputDigests/report stale/parseError/case name+status）。`captureGitBaseline` 支持 excludePaths，engine 基线/重建排除 check reportPaths（diff pathspec 与 status 过滤），避免报告文件时间戳进入 snapshot digest。`tapScript` 现输出动态 stdout 与 TAP 注释时间戳作为回归，workflows 14/14 通过。
- P1-2 review 预算/无限重试：`DELEGATION_BUDGET_EXHAUSTED` 纳入 review fatal 直接 block；`repairOrBlock` 对 budget 立即 block；`repairOrBlock` 仅选择当前 stage 之前的 task-loop；`invokeAgent` 统一检查并消耗 maxDelegations（fanout 预检查保留，不再重复预扣）；`handleReviewFailure` 回 producer 计 repairs 并受 maxRepairRounds 限制。新增 review budget exhaustion 回归（writer 调用 1 次、review 0 次、blocked）。未声明预算默认 maxDelegations 提升至 32（硬上限 64；schema 显式配置仍 1..16）。
- P2-1 严格回执：runtime port 标记 `requiresReceiptFields`，engine 对 runtime 缺失 role/epoch/agentDigest/state/attempt 或 reviewer 缺 role/epoch/reviewerDigest 直接 fatal；serial-sdd 验收要求 binding 含 role/attempt/agentDigest/epoch（strict port 时）。新增 strict missing fields 回归。
- P2-2 恢复回填：TaskAttemptReceipt 记录 phase（red/green），TaskBinding 在本轮无 greenAgentResult 时从持久化最新 green receipt 回填 attempt/agentDigest。
- P2-3 双 pass 同快照：首 pass snapshotDigest 固定为 reference，后续 pass 必须相同否则 `DUAL_PASS_SNAPSHOT_MISMATCH`；serial-sdd 验收要求 complex 最近两次 pass 同 snapshot（单次 task 一次）。
- P2-4 secret 脱敏：所有显式 env 值（除 PATH）按长度降序脱敏；report cases name/message 与 parseError 同样脱敏；redactionApplied 覆盖 report；新增 report 泄露 secret 与 DATABASE_URL 回归。
- P2-5 fatal 分类/畸形结果：`fatalAgentReason` 纳入 `INVALID_REQUEST` 与 RuntimeContractError code；validateAgentResult 对 null/非 object attempt 直接 `AGENT_RECEIPT_ATTEMPT_INVALID`。
- P2-6 Host runtime 身份：校验 listAgents[0].agentId 等于请求 role；waitRuntimeTerminal 在所有 terminal 结果校验 runId/attemptId；failed/cancelled 也先校验身份再分类；succeeded 要求 agentId 精确匹配。

**更新验证证据**
- `h5.log`：8 pass / 0 fail
- `workflows.log`：14 pass / 0 fail
- `complex.log`：5 pass / 0 fail
- `regression.log`：除 `v320-invariants` 外 200 pass / 0 fail
- `h4.log`：10 pass / 0 fail
- `typecheck.log`：exit 0

**二次复审请求**
- 只读复审；重点验证 P1-1/P1-2 与 P2 修复；按 P0/P1/P2 列文件:行号、证据、建议；若无 P0/P1 阻断请写 `H5 ACCEPTED — OK TO ENTER H6`。
