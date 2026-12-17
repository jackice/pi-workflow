# H7-03 Review Handoff (candidate e834524)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-01 证据是否绑定候选包与全部 preflight 文件。
2. H7 manifest 候选分母是否完整，validator 是否 fail-closed。
3. A27 SLO 是否具备 A/B 配对、idle/worker/轮询 0/0/0、默认 Chat token 与 §13 预算原始样本。
4. H7-02 全部表面是否绑定候选 `e834524`。
5. 是否存在阻断 P0/P1。

## 范围

- candidate gitHead：`e8345243d92fe00669c1a65eea6eba3aa24b1277`
- workflow tarball：`5747eb8f83b881ee4229ab19adbd6971b057378bd345510c30e9b89c08c37d49`
- workflow bundle：`5c906bd4c45a53523f832a9c73eecf2d7a16dbc494257c2e5045a5be43d8cef4`
- subagents：`e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- 重点：`src/release/validate.ts`、`src/performance/benchmark.ts`、`probes/h7-01-refresh.mjs`、`probes/h7-02-a27-slo.mjs`、`probes/h7-05-candidate-denominator.mjs`
- 证据根：`docs/acceptance/2026-12-11-h7/`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-01/H7-02/H7-03、§12.5 A30/A32/V24、§13

## 本轮修复（e834524）

- `probes/h7-01-refresh.mjs` 写入 `preflight/h7-01-binding.json`，绑定 candidate head/tarball/bundle/subagents/gate，并列出全部 preflight 证据哈希；architecture/performance 也带 binding。
- `src/release/validate.ts`：
  - H7-01 强制 binding 与全部证据 artifact 覆盖校验。
  - 候选分母强制覆盖 `A01–A36`、`ARC01–ARC25`、`HC09`、`UI01–UI15`、`V01–V24`、`H7-01/02/03`。
  - `environment.bundles.gate` 强制。
  - H7-03/H7-04 及所有候选 ID evidence 走 bound positive JSON 校验。
- `probes/h7-05-candidate-denominator.mjs` 生成 `candidate/denominator/<ID>.json` 并重绑 H7 manifest 与 H0 expected-evidence。
- `src/performance/benchmark.ts` 预算对齐 §13：replay 250ms、reduce100Tasks 10ms、durableTransitionP95 50ms。
- `probes/h7-02-a27-slo.mjs` 生成 `h7-02/a27-slo.json`：20 对 cold start、5 次完整 benchmark、60s idle 0/0/0、默认 Chat token 估算（标记 tokenizer）、RSS。

## 验证证据

- pi-workflow `npm test`：231/231；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589；`tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN`、`V24:NOT_RUN`。
- H7-02（均绑定 `e834524`）：
  - Feature/Bug/Complex：completed；Complex `a22GateBusyBlocked=true`
  - Routing：64/64 ×2（openai-codex/gpt-6-luna、openai-codex/gpt-6.1-sol）
  - Chat/Plan：allPassed
  - Managed Writing/Investigation：completed
  - Abnormal：blocked @ check，checkEvidence true
  - Dual-Pass / Dual-Conflict / Host Dual-Pass / Host-Conflict：allPassed
  - Long-check：completed，check 305049ms，usage 9417 tokens，原始 checkRecord 绑定
- A27：`h7-02/a27-slo.json` 全部 checks true（coldStartP95 0.107ms、idle 0/0/0、maxExtraTokens 65）。

## 已知限制

- H7-03 独立复审尚未完成；A32/V24 仍 NOT_RUN 直到本轮 review 收口。
- Host Dual-Pass verdict 由 host 签发 reviewer 子进程产生；host 校验 reviewer、model、digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
- non-coding check 的 workspace claim 为显式 N/A，仅使用 Gate lease。
- `host-conflict` 使用 source host 注入 fixture review port，不是 packed bundle。
- H7-04 未授权。

## 候选与仓库 HEAD

候选源码冻结于 `e834524`；证据与 probe 修正随后单独提交。
