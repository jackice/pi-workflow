# Pi Workflow v3.2.0 — H5 实施报告

日期：2026-12-29  
终态：**H5 独立复审 ACCEPTED（第二轮），见 `docs/v320/h5-review.md`，可进入 H6。**  
基线：H4 工作树（H4 独立复审 ACCEPTED，见 `docs/v320/h4-review.md`）。  
范围：H5-1 runtime adapter/Task 回执、H5-2 review 回执与上下文绑定、H5-3 check-runner 证据、H5-4 伪造/超时/预算测试；Gate A04/A09/A10/A11/A12/A15/A19。

## 1. 交付摘要

### H5-1 runtime adapter / Task 生命周期与预算

- `AgentResult` 增加可选 `role/epoch/agentDigest/state/attempt`；engine 在通用 agent、serial-sdd red/green、fanout 成员与 verifier 调用上统一校验：
  - role 必须匹配请求角色（`AGENT_RECEIPT_ROLE_MISMATCH`）
  - epoch 必须等于 run epoch（当前 1，H6 接入 revision） 
  - agentDigest 必须为 64 位 hex（`AGENT_RECEIPT_DIGEST_INVALID`）
  - `state !== succeeded`、缺失角色 `NOT_FOUND`、`TIMEOUT`、非法响应等 fatal 错误直接 `AGENT_FATAL:*` blocked，不进入无限 repair
  - attempt runId/attemptId 必须非空；成功回执持久化到 `run.taskReceipts` 与 `TASK_RECEIPT` journal 事件
- serial-sdd 任务成功执行后，`TaskBinding` 记录 role/attempt/agentDigest/epoch；green AgentResult 绑定到 task binding。
- fanout 按 `budget.maxParallel`（默认 4，硬上限 4）并发执行只读成员，保留索引顺序与失败聚合，全部结果到齐后调用 independent verifier；成员 + verifier 回执均记录；`maxDelegations` 超限在启动前 blocked。
- Host runtime adapter 使用 `waitRuntimeTerminal` 跟踪 `queued/starting/running/cancelling` 到 `succeeded/failed/cancelled/interrupted`；超时 `TIMEOUT:*`、未知状态 `INVALID_RESPONSE:*` fail-closed；delegate/wait 身份（runId/attemptId/agentId）与 digest 不一致抛出致命错误；返回 role/epoch/agentDigest/attempt 受信字段。
- 缺失角色、超时、非法回执在 engine 层直接 blocked；未修改用户自由 Task。

### H5-2 Review 回执与质量上下文

- `ReviewerResult` 增加可选 `role/epoch/reviewerDigest`；engine 校验 reviewer 角色必须等于 stage 声明的 reviewer、epoch 匹配、digest 为 64 位 hex、attempt 非空；非法回执 fatal blocked，不进入 repair/reviewer 伪造复用。
- `ReviewRecord` 与 `REVIEW_RECORDED` 事件持久化 reviewerRole/reviewerDigest/epoch/attempt。
- 审阅包 digest 绑定：actual snapshot/diff 摘要、目标制品、review inputs、allowedPaths scope、requirements/spec/plan 内容、以及稳定化的最新 check evidence（exit/cleanup/hashes/commandDigest/报告摘要/inputDigests）；dual-pass snapshot 仍基于 snapshot + target 制品。
- Host runtime reviewer prompt 注入 allowedPaths、acceptance、spec、plan、最近 check evidence 摘要（有界 16k），评审者不只看目标文件。
- complex serial-sdd 任务要求两次独立 pass 审阅（同 target changeset@taskId 的两次 fresh/pass 审阅），满足后记录 task binding；单 pass 不接受。

### H5-3 check-runner 证据

- `CheckRunEvidence` 增加 `commandDigest`（resolved executable/argv/cwd）与 `redactionApplied`；stdout/stderr 在计算 hash 前对显式 secret env 值替换 `[REDACTED]`，hash 基于脱敏输出。
- `CheckRecord` 对 red/green/integration 均记录 inputDigests；已有 red regression expectedFailure、report stale/empty/skipped/error 拒绝逻辑保留。
- 测试覆盖 Secret 脱敏、command digest、actual exit、时间、stdout hash。

### H5-4 伪造/过期/预算/恢复测试

- `tests/integration/v320-task-receipts.test.ts`：agent/review 伪造 role/epoch/digest/state、缺失角色、timeout、fanout maxParallel=2 并发上限与 4 条回执、delegation budget 耗尽、runtime wait queued→running→succeeded / timeout / unknown、secret 脱敏。
- 既有回归覆盖：review packageDigest 篡改、snapshot drift、attempt reuse、fresh=false、red→green 输入变化、stale check report、journal crash/recovery、Host same-batch 屏障、Gate lease 拒绝释放。
- complex Feature 测试新增 serial-sdd TaskBinding role/attempt/agentDigest/epoch 与 taskReceipts 断言，并断言两个任务各 >=2 次 pass review。

## 2. 验收映射

| 验收项 | 结果 | 证据 |
|---|---|---|
| A04 角色/独立 reviewer | PASS（H5 范围） | agent/reviewer 回执 role/digest/attempt 校验；Complex task 双 pass |
| A09 G0/scope/审批/same-batch/提前观测 | PASS（沿用 H3/H4 + 回归） | 回归 198/198；Host batch/lease/recovery 测试 |
| A10 Feature 3 risks 真实 TDD/SDD | PASS | workflows 14/14；complex dual pass + TaskBinding |
| A11 Bug reproduced/regression | PASS | workflows/readonly 既有回归通过 |
| A12 Refactoring/Perf 校验 | PASS（沿用既有 check-runner 报告契约） | 回归通过；red/green 证据 hash/commandDigest |
| A15 Investigation/Review/report 证据 | PASS | workflows 14/14；report delivery receipt 既有回归 |
| A19 forged/replayed/forged receipt | PASS（H5 范围） | 伪造 agent/review role/epoch/digest/state 拒绝；attempt reuse/drift 既有 |

## 3. 验证证据

- `docs/v320/h5-evidence/h5.log`：`tests/integration/v320-task-receipts.test.ts` **8 pass / 0 fail**
- `docs/v320/h5-evidence/workflows.log`：`tests/e2e/workflows.test.ts` **14 pass / 0 fail**
- `docs/v320/h5-evidence/regression.log`：除 `v320-invariants` 外全量 **200 pass / 0 fail**
- `docs/v320/h5-evidence/typecheck.log`：exit 0
- `docs/v320/h5-evidence/h4.log`：H4 单测 **10 pass / 0 fail**

## 4. 未完成/已知限制（待复审判断）

- serial-sdd 独立任务仍保守串行执行；已实现 fanout 按 maxParallel 并发，但未对复杂 serial-sdd 无依赖任务做并行调度。
- TDD 例外（真实用户批准具体原因与替代验证）尚未提供独立 schema/审批通道；当前 code task-loop 仍要求 red-green check。
- Task 取消通过外部 runtime failed/cancelled/unknown 状态 fail-closed 并被 blocked 处理；engine 尚未对 in-flight Task 发起主动 cancel 并等待对账（现有 P0-03 要求未知 inflight 不得直接 cancel）。
- 真实 Pi/pi-subagents CLI 的全生命周期 packed 证据（queued/running 等）未在本阶段运行；当前为 engine/adapter 契约与 fake transport 测试。
- H6 epoch/revision 字段尚未实现，回执 epoch 当前固定为 1（`v320-invariants` 仍 H6 red）。
