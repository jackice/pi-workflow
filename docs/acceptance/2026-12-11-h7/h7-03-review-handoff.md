# H7-03 Review Handoff (candidate dbd5703)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-02 全部证据绑定候选 `dbd5703`。
2. G4/G5 对 draft 审批与 writing complex 完成路径是否 fail-closed。
3. Validator 对 enforced evidence 是否拒绝非 JSON/非对象/未绑定/失败证据。
4. A22 gate busy 与 A27 long-check 原始样本/SLO 是否真实覆盖。
5. 是否存在阻断 P0/P1。

## 范围

- candidate gitHead：`dbd57038a9b004f4d4bda2a11225556eacc6e6a1`
- workflow tarball：`3491fc2d6b2a358864c3c34b16573619eaa567d17284ab5cbbf406ae2de0dddd`
- workflow bundle：`1ead827d07b60dd58dff6e484513bb0055dae65a4c39ea6260f18f728913ba48`
- subagents：`e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- 重点：`src/integrations/host.ts`、`src/core/gates.ts`、`src/release/validate.ts`、`probes/h7-02-packed-real-parent.mjs`、`probes/h7-02-long-check.mjs`、`probes/h7-02-host-conflict.mjs`
- 证据根：`docs/acceptance/2026-12-11-h7/`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-02/H7-03、§12.5 A32/V24、§13

## 实现摘要

本轮修复（`dbd5703` + subagents `0e26e9c`）：

- G4 在 `approval` 阶段 `target=draft` 要求 `draft` 审批且与 review digest 一致。
- G5 writing complex 要求 deliverable `approved` 且 `draft` 审批摘要匹配。
- writing `submit_artifact` 审批 kind 归一为 `draft`；`/workflow approve` 与 Annotate approve 同步调用 `drafts.approve`。
- Validator 对 H7-02/A21–A27 的非 JSON、非对象 JSON 直接报 blocker，不再跳过绑定/正向断言。
- Owner `release` 对同 token 重放幂等，修复 finalize 回执丢失重试的 `OWNER_TOKEN`。
- A22 packed probe 强制 complex 执行 gate busy 负测，并纳入 `ok`；A27 long-check 记录 `timing`/`usage`/`slo` 并输出独立 `evidence.json`。
- 新增 source-host `host-conflict` 探针：primary pass / independent fail → draft blocked。

## 验证证据

- pi-workflow `npm test`：230/230；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`。
- 冻结候选 dbd5703：
  - Feature/Bug/Complex：completed；Complex `a22GateBusyBlocked=true`
  - Routing：64/64 ×2（gpt5-proxy/gpt-6.1-sol、gpt5-proxy/gpt-6.1-terra）
  - Chat/Plan：allPassed
  - Managed Writing：completed，check evidence
  - Managed Investigation：completed，synthesize artifact + review
  - Abnormal：blocked 于 check，check evidence
  - Dual-Pass / Dual-Conflict / Host Dual-Pass / Host-Conflict：allPassed
  - Long-check：completed，check 305016ms，usage 14481 tokens，独立 `evidence.json`

## 已知限制

- Host Dual-Pass verdict 由 host 签发 reviewer 子进程产生；host 校验 reviewer、model、digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
- non-coding check 的 workspace claim 为显式 N/A，仅使用 Gate lease。
- `host-conflict` 使用 source host 注入 fixture review port，不是 packed bundle。
- H7-04 未授权。

## 候选与仓库 HEAD

候选源码冻结于 `dbd5703`；证据与 probe 修正随后单独提交（`c8db73e`）。
