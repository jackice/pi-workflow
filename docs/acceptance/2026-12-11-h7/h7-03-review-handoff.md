# H7-03 Review Handoff (candidate 249be5c)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-02 全部证据绑定候选 `249be5c`。
2. G4 对 draft 状态与 review kind 的判定是否安全。
3. routing 探针是否只把 `stopReason:"stop"` 且 usage > 0 的真实模型调用记为 PASS。
4. H7/H0 manifest 是否全部重绑到当前候选与证据哈希。
5. 是否存在阻断 P0/P1。

## 范围

- candidate gitHead：`249be5c39124199ec76037ef8da5ef5582449dbd`
- workflow tarball：`0032ef05ba13e1f5280e80476f2afe58ae990428a0f5de35bb95f04c313fe9fe`
- workflow bundle：`f02a174d85d72b0e310784933d9fd3a0a5ac7215206564f56cc8fad40045b5d3`
- subagents：`ccb276fda6133614c990ea555b72ab1308a55f1a41650eb7f7d55ee00bf5b349`
- gate：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- 重点：`src/integrations/host.ts`、`src/core/gates.ts`、`src/release/validate.ts`、`probes/h7-02-routing-run.mjs`、`probes/h7-02-packed-real-parent.mjs`
- 证据根：`docs/acceptance/2026-12-11-h7/`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-02/H7-03、§12.5 A32/V24、§13

## 实现摘要

本轮修复（`249be5c`）：

- G4 按 `review.kind` 判定 code/document；spec 文档评审允许 `quality:"not_applicable"`，coding run 不再误拒。
- `derivedReview` 仅在 draft 状态为 `reviewed`/`approved` 时生效；pass+fail 的 blocked draft 不再通过 G4。
- routing 探针要求 `stopReason:"stop"` 且 `usage.totalTokens > 0`，并记录 `modelOk`/`errorMessage`/`attempts`；瞬时模型错误有界重试，并发降为 2。
- `h7-02-packed-real-parent.mjs` 报告写入 `candidateBinding`（candidateHead/tarball/bundle/gate）。
- H7 expected-evidence 重绑到候选 `249be5c` 与全部新证据哈希；H0 expected-evidence A21–A27 同步重绑。
- 新增 G4 kind 与 blocked draft 回归测试。

## 验证证据

- `npm test`：228/228。
- `tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`。
- 冻结候选 249be5c：
  - Feature/Bug/Complex：completed
  - Routing：64/64 ×2（openai-codex/gpt-6-luna、openai-codex/gpt-6.1-terra；64/64 modelOk，attempts max 1）
  - Chat/Plan：allPassed
  - Managed Writing：completed，check evidence
  - Managed Investigation：completed，synthesize artifact + review
  - Abnormal：blocked 于 check，check evidence
  - Dual-Pass / Dual-Conflict / Host Dual-Pass：allPassed
  - Long-check：completed，check evidence（305s check）

## 已知限制

- Host Dual-Pass verdict 由 host 签发 reviewer 子进程产生；host 校验 reviewer、model、digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
- non-coding check 的 workspace claim 为显式 N/A，仅使用 Gate lease。
- H7-04 未授权。

## 候选与仓库 HEAD

候选源码冻结于 `249be5c`；证据与 probe 修正随后单独提交。
