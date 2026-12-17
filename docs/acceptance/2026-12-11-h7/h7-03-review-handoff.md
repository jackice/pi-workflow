# H7-03 Review Handoff (candidate 77a5c01)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-02 全部证据绑定候选 `77a5c01`。
2. G4/G5 对 draft 审批与 writing complex（含默认 Annotate 路径）是否 fail-closed。
3. Validator 对 enforced evidence 是否拒绝非 JSON/非对象/未绑定/失败证据。
4. A22 gate busy、A27 long-check 原始样本/SLO、owner release 幂等与 host conflict 是否真实覆盖。
5. 是否存在阻断 P0/P1。

## 范围

- candidate gitHead：`77a5c01f924b125cffcc5e696ff9ded4158e5ae9`
- workflow tarball：`d5ebfa45d715027dd9aca47d576f792ac6378e5d9bd8d00716ddb4c9a0520017`
- workflow bundle：`5c906bd4c45a53523f832a9c73eecf2d7a16dbc494257c2e5045a5be43d8cef4`
- subagents：`e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- 重点：`src/integrations/host.ts`、`src/core/gates.ts`、`src/release/validate.ts`、`probes/h7-02-packed-real-parent.mjs`、`probes/h7-02-long-check.mjs`、`probes/h7-02-host-conflict.mjs`
- 证据根：`docs/acceptance/2026-12-11-h7/`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-02/H7-03、§12.5 A32/V24、§13

## 实现摘要

本轮修复（`77a5c01` + subagents `0e26e9c`）：

- G4 在 `approval` 阶段 `target=draft` 要求存在匹配当前 review digest 的 `draft` 审批；支持多 draft 审批中匹配当前摘要。
- G5 writing complex 要求 deliverable `approved` 且存在匹配摘要的 `draft` 审批。
- writing `submit_artifact` 在 native 与默认 Annotate 分支均将审批 kind 归一为 `draft`；`/workflow approve` 与 Annotate approve 同步调用 `drafts.approve`。
- Validator 对 H7-02/A21–A27 的非 JSON、非对象 JSON 直接报 blocker，不再跳过绑定/正向断言。
- Owner `release` 对同 token 重放幂等，修复 finalize 回执丢失重试的 `OWNER_TOKEN`。
- A22 packed probe 强制 complex 执行 gate busy 负测并纳入 `ok`；A27 long-check 记录 `timing`/`usage`/`slo`/原始 `checkRecord` 并输出独立 `evidence.json`。
- `host-conflict` 使用 source host 注入 fixture review port，验证 primary pass / independent fail → `DRAFT_REVIEW_FAILED`。

## 验证证据

- pi-workflow `npm test`：231/231；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`。
- 冻结候选 77a5c01：
  - Feature/Bug/Complex：completed；Complex `a22GateBusyBlocked=true`
  - Routing：64/64 ×2（gpt5-proxy/gpt-6.1-sol、zkdn-ds-proxy/deepseek-v4.1-flash）
  - Chat/Plan：allPassed
  - Managed Writing：completed，check evidence
  - Managed Investigation：completed，synthesize artifact + review
  - Abnormal：blocked 于 check，check evidence
  - Dual-Pass / Dual-Conflict / Host Dual-Pass / Host-Conflict：allPassed
  - Long-check：completed，check 305081ms，usage 11949 tokens，原始 checkRecord 绑定

## 已知限制

- Host Dual-Pass verdict 由 host 签发 reviewer 子进程产生；host 校验 reviewer、model、digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
- non-coding check 的 workspace claim 为显式 N/A，仅使用 Gate lease。
- `host-conflict` 使用 source host 注入 fixture review port，不是 packed bundle。
- H7-04 未授权。

## 候选与仓库 HEAD

候选源码冻结于 `77a5c01`；证据与 probe 修正随后单独提交（`dbad3ce`）。
