# H7-03 独立复审交接包（最终候选 fd1e9ea）

## 最终候选身份

- workflow gitHead：`fd1e9ea309d633e4dad7faf82a392fcc782d9645`
- workflow tarball：`jackice-pi-workflow-0.2.0.tgz`（`1f1d4ceafe6e68c48e5013ebcb1d417e061ac5f2b871b11f4be006832a6bb3bf`）
- workflow bundle：`906f9768dbe822c967f120711a3047dc5f6142ae02030c6364e9b615ac8ddc13`
- subagents tarball：`jackice-pi-subagents-0.3.15.tgz`（`2f0c845d1213552a4673669ca65f94320f74c0bc8ff5c88587770e9f464c1f12`，gitHead `e3ab22cf6c714656218dd17cf10f200976b5dfc2`）
- gate tarball：`jackice-pi-approval-gate-0.2.3.tgz`（`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`，gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- session-todo tarball：`jackice-pi-session-todo-0.1.4.tgz`（`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`）
- candidate result：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`（sourceCommit=fd1e9ea309d633e4dad7faf82a392fcc782d9645，sourceDirty=false，fixtures=114）

## Review Handoff

**目标**
- 对最终候选 `fd1e9ea309d633e4dad7faf82a392fcc782d9645` 完成 H7-03 四路独立复审（spec/security/implementation/evidence）：确认 §11.11 单一生产执行链、§12.8 冻结证据、§9.2 门禁与 M1/M2 契约成立；确认 P0/P1 关闭或给出可关闭条件；判定 P2 是否需修复/延期。
- 仅只读审查，不修改仓库、不运行付费模型、不做生产安装/发布/切换。

**范围**
- 合同基线：`dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md` 的 §11.11、§12.8、§9.2 与验收矩阵。
- 最终候选包与产物：见上节身份；候选目录 `docs/acceptance/2026-12-21-h7-convergence/`。
- 产品源码与实现：`index.ts`、`src/integrations/host.ts`、`src/integrations/coding-loop.ts`、`src/integrations/production-evidence.ts`、`src/execution/managed-check.ts`、`src/execution/review-port.ts`、`src/core/reducer.ts`、`src/core/gates.ts`、`src/release/validate.ts`、相关 tests/probes。
- 最终证据：
  - `docs/acceptance/2026-12-21-h7-02/`：真实模型与专项/宿主证据，全部绑定最终候选。
  - `docs/acceptance/2026-12-21-h7-03/refreshed/`：旧 H2/H4/H5/H6 证据在最终候选上的实际重跑。
  - `docs/acceptance/2026-12-11-h7/preflight/`：最终候选 H7-01 预检（architecture/performance/tests/tsc/binding）。
  - `docs/acceptance/2026-12-11-h7/candidate/denominator/` 与 `expected-evidence.json`。
- Out of scope：不要求 H7-04 production 真实安装/发布/切换；不调用额外付费模型；不修改生产目录。

**本轮变更与修复（自上一审查 64d757f 后）**
- 产品源码修复记录见 `docs/acceptance/2026-12-21-h7-convergence/defects.md`：R-SEC-01..07/R-SEC-10..12、R-IMPL-01..11、R-SPEC-01..11、R-EV-01..07 的代码层修复与负测；包含生产 canonical workspace evidence、scope/ownedPaths 屏障、paused/blocked 重入、Writing/Gate 绑定、fresh reviewer、final review/snapshot、managed-check/finalize 恢复、check-manifest、内部 Task 预算、Gate busy/handoff、fanout 内部 Task 深度隔离、低风险 autoInline 结构化 scope 等。
- 探针/脚本修复：candidateBinding 仅在真实 loaded bundle 时声明 `workflowLoaded=true`；h6-03/h9 候选探针记录 loaded 路径与 SHA；h9 candidate freeze 覆盖全部 probes/scripts 哈希；h5-performance/h6-offline-close 使用冻结候选 loaded binding；V11 autoInline 以显式 simple 风险验证结构化 scope 自动批准。
- 最终候选在这批源码/探针提交后重新冻结；所有 H7-02 证据、刷新证据、preflight 与 denominator 已在最终候选上实际重跑，未手工改写旧绑定。

**验证证据**
- `node probes/h7-01-refresh.mjs`：architecture=true，performance=true，candidateHead=fd1e9ea309d633e4dad7faf82a392fcc782d9645。
- workflow tests：269/269 PASS；subagents tests：589/589 PASS；workflow/subagents tsc：exit 0（日志见 preflight）。
- `node --experimental-strip-types src/validate-cli.ts --phase preflight ...`：PASS。
- `node --experimental-strip-types src/validate-cli.ts --phase candidate ...`：110 PASS / 0 FAIL / 3 NOT_RUN（仅 H7-03、A32、V24 等待本次独立复审）。
- 最终候选上 H7-02 证据全部 `binding.candidateHead=fd1e9ea309d633e4dad7faf82a392fcc782d9645` 且 `workflowLoaded=true`，包含：真实模型 Feature/Bug/Complex、managed Writing/Investigation、chat-plan、long-check（checkMs≈305s）、host dual-pass、dual-pass/conflict（luna+sol）、routing 64/64×2、hc 系列、packed a23-pack、a30-candidate、a24-matrix、a23-scope、a27-slo/runtime/pi-slo、abnormal、complex-variant、host-conflict。
- 最终候选上 H2/H4/H5/H6 刷新证据全部通过并写入 `refreshed/`。

**Remaining risks / 待 Reviewer 判定**
- `defects.md` 中 C-16/C-17 仍为 P2 open（C-16 sdd-host 旧持久化字段；C-17 HC09 Pi 1.9.1 / 旧 attempt 负测残项）；请判定是否影响必做契约或需批准延期。
- 本轮对 V11 的显式 `--risk simple` 测试路径说明：autoInline 仍严格需要低风险 Bug Fix Inline + 显式结构化 scope + 受信 canonical root；未提交 scope 时不会被放行；程序自动批准来源记录为 `auto-inline`。请核对未弱化原始验收意图。
- H7-02 真实模型证据为已授权固定模型样本；未新增未授权模型调用。

**四路独立 Reviewer 分工**
1. spec：逐条核对 §11.11、§12.8、§9.2、验收 A/HC/V 覆盖、支持边界、缺陷关闭/延期。
2. security：核对生产单一执行链、Gate/workspace/claim/lease、scope/审批/写入口、reviewer 独立性、恢复/对账、旧执行旁路是否移除。
3. implementation：核对 host/coding-loop/production-evidence/managed-check/reducer/gates 与负测，避免自报采信、错误完成、重复执行或不安全恢复。
4. evidence：核对 tarball/bundle 身份、denominator/expected-evidence 绑定、H7-02 原始证据、旧证据刷新合法性、validator 输出与候选/生产分离。

每个 Reviewer 仅只读；发现按 `R-SPEC-*`/`R-SEC-*`/`R-IMPL-*`/`R-EV-*` 记录严重度/文件:行/证据/违反契约/关闭条件；最终 verdict 为 READY 或 NOT_READY。
