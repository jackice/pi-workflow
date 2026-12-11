# H7-03 Review Handoff

## 目标

复审 H7 候选是否具备进入 H7-03 独立审查通过的条件，重点验证：

1. H7-02 全部证据是否绑定同一冻结候选。
2. managed Writing/Investigation 与 host Dual-Pass 是否真实经过宿主路径。
3. 新增 Host check 执行、Gate 证据合并、非 coding 完成路径是否安全且一致。
4. 是否存在阻断候选的 P0/P1。

## 范围

- 候选工作流 commit：`3c9a86d`（源码 head `99ec144`，候选包在 `3c9a86d` 记录）。
- 候选包：
  - workflow `7232c532fa61128381c341352c8218d84ce120808f2ce59ebc447309799218c9`
  - subagents `ccb276fda6133614c990ea555b72ab1308a55f1a41650eb7f7d55ee00bf5b349`
  - gate `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
  - todo `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 重点文件：
  - `src/integrations/host.ts`
  - `src/core/gates.ts`
  - `src/core/reducer.ts`
  - `probes/h7-02-managed-writing.mjs`
  - `probes/h7-02-managed-investigation.mjs`
  - `probes/h7-02-host-dual-pass.mjs`
  - `docs/acceptance/2026-12-11-h7/expected-evidence.json`
  - `docs/acceptance/2026-12-11-h7/h7-02-final-frozen.md`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
  - H7-02、H7-03、§12.5 A32/V24、§13
- 当前 H7 证据根：`docs/acceptance/2026-12-11-h7/`

## 实现摘要

本轮新增：

- `workflow run_check` + `checkId`，从 `<agentDir>/workflows/checks.json` 读取已批准 check。
- Host 执行 check，持久化 `<runDir>/check-evidence/<id>.json`。
- Writing verify 阶段自动执行 integration check。
- Investigation 完成前自动执行 integration check。
- GateContext 合并 check evidence，并把最新 integration check 作为 `integration`。
- Writing/Plan 的 G3/G5 适配。
- 非 coding `COMPLETE` 路径。
- 冻结候选重跑 Feature/Bug/Routing/Chat/Plan/Writing/Investigation/Dual-Pass。

未改动：

- subagents runtime 协议。
- approval-gate 源码。
- Pi 上游。

## 验证证据

- `npm test`：222/222 通过。
- `npx tsc -p tsconfig.json --noEmit`：通过。
- `validate --phase preflight`：`ok=true`，blockers 为空。
- 冻结候选：
  - Feature simple/complex：completed
  - Bug Fix simple：completed
  - Routing：luna 61/61，sol 61/61
  - Chat/Plan：allPassed
  - Managed Writing：completed，check evidence 存在
  - Managed Investigation：completed，check evidence 存在
  - Host Dual-Pass：两个真实 reviewer 均经 host 记录，artifact 因两个 fail 判为 blocked
- 证据位于 `docs/acceptance/2026-12-11-h7/h7-02/`。

## 已知限制

- Host Dual-Pass 的 verdict 由两个独立 reviewer 子进程产生，再由宿主父模型写入 `workflow review_artifact`；宿主当前校验 reviewer 名称和 artifact digest，但不能密码学证明 verdict 来源。
- Managed Writing/Investigation 的 integration check fixture 是 `node -e "process.exit(0)"`，用于证明执行与证据链，不证明真实文档质量。
- H7-03 尚未通过，H7-04 未授权。
