# H7-03 Review Handoff (candidate 7dc213b)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-01 证据是否绑定候选包与全部 preflight 文件，测试日志是否在候选提交上重生成。
2. H7 manifest 候选分母是否完整，validator 是否 fail-closed，A23/A24/A27 是否指向候选分母记录。
3. HC01–HC10 分母是否由候选绑定证据支撑，历史可行性证据是否分离。
4. H7-02 全部表面是否绑定候选 `4e7fede`。
5. cleanup unknown 后 lease/claim 恢复路径与 restoreRun runtime 重建是否关闭 P1。
6. 是否存在阻断 P0/P1。

## 范围

- candidate gitHead：`7dc213bb34d0f0a542b3c7ff62fe7ff8d95e52ac`
- workflow tarball：`a3ea21de98ad0e7019dd43dc0f76db117ea3667f1d676aed267c1cda126c3655`
- workflow bundle：`c571f8c4f694945a65f8f40c722752940ea0c65ac5c690a4a70b54b334d209d8`
- subagents：`b634cafbc2a0547ea8a7013b798d9ca2beaca4de3f66febc35d232d059af2a75`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`
- 重点：`src/execution/managed-check.ts`、`src/integrations/host.ts`、`src/release/validate.ts`、`probes/h7-05-candidate-denominator.mjs`、`probes/h7-02-hc-host.mjs`、`probes/h7-02-hc05-check-runner.mjs`
- 证据根：`docs/acceptance/2026-12-11-h7/`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-01/H7-02/H7-03、§8.5、§9.2、§12.5 A30/A32/V24、§13

## 本轮修复（4e7fede）

- cleanup unknown 后保留 lease/claim，持久化 `requestId/workspaceRef/cleanupUnconfirmed`；host 新增 `reconcile` 动作，只有 `cleanupConfirmed:true` 时调用 `recoverRelease` 与 `recoverWorkspaceClaim` 并更新 evidence；未确认时拒绝并阻断后续工具。
- `create` 持久化 `runtime.json`；`restoreRun` 重新 `openOwner` 并校验 `inspectWorkspace === ready`；runtime 缺失时 coding `task` 被 `RUNTIME_WORKSPACE_REQUIRED` 阻断。
- 分母脚本移除 A21/A22/A23/A24/A27 的旧证据旁路，统一指向 `candidate/denominator/<ID>.json`。
- HC 分母改为候选绑定证据，历史证据移入 `feasibilityEvidence`，并强制校验 `binding.candidateHead`。
- 新增 `h7-02-hc-host.mjs`（16 个 H0 host 场景 + 独立会话 + 加载顺序）与 `h7-02-hc05-check-runner.mjs`（五语言 red/green/timeout/cleanup）。
- 重生成 workflow/subagents 测试与 tsc 日志并刷新 H7-01 binding。

## 验证证据

- pi-workflow `npm test`：237/237；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589；`tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN`、`V24:NOT_RUN`。
- H7-02（均绑定 `4e7fede`）：
  - Feature/Bug/Complex：completed
  - Routing：64/64 ×2（openai-codex/gpt-6-luna、openai-codex/gpt-6.1-sol）
  - Chat/Plan：allPassed
  - Managed Writing/Investigation：completed
  - Abnormal：blocked @ check，checkEvidence true
  - Dual-Pass / Dual-Conflict / Host Dual-Pass / Host-Conflict：allPassed
  - Long-check：completed，checkEvidence true
  - HC host：allPassed（16 场景 + 独立会话 + 加载顺序）
  - HC05 check-runner：allPassed（node/python/rust/java/timeout/cleanup）
- 分母：A01–A36/ARC/HC/UI/V 均为候选绑定记录；A23/A24/A27 指向 `candidate/denominator/*.json`。

## 已知限制

- H7-03 独立复审尚未完成；A32/V24 仍 NOT_RUN 直到本轮 review 收口。
- Host Dual-Pass verdict 由 host 签发 reviewer 子进程产生；host 校验 reviewer、model、digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
- non-coding check 的 workspace claim 为显式 N/A，仅使用 Gate lease。
- `host-conflict` 使用 source host 注入 fixture review port，不是 packed bundle。
- H7-04 未授权。

## 候选与仓库 HEAD

候选源码冻结于 `7dc213b`；证据与 probe 修正随后单独提交（`987685c`）。
