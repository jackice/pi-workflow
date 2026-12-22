# H7-03 独立复审交接包（最终候选 64d757f）

## 最终候选更新（2026-12-22）

- workflow gitHead：`64d757fba408101fb391e7d41e79d92023d90e42`
- workflow tarball：`docs/acceptance/2026-12-21-h7-convergence/candidate/packages/jackice-pi-workflow-0.2.0.tgz`（SHA-256 `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`）
- workflow bundle：`f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`
- subagents tarball：`e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`
- gate tarball：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- session-todo tarball：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 本轮修复：四路复审 P0/P1（scope/ownedPaths、paused/blocked 重入、Writing/Gate 绑定、fanout、fresh reviewer、final review、managed-check、finalize 回执/恢复、Red workspace、check-manifest、内部 Task 预算、Gate busy、accessBinding、reload owner 释放、autoInline 非 complex 风险）。
- 证据：H7-02 全部真实模型/宿主/专项探针、H2/H4/H5/H6 刷新证据、H7-01 预检均已在最终候选上重跑并绑定；`candidate validator` 当前仅剩 `H7-03/A32/V24: NOT_RUN: independent_review_pending`。
- 请四路独立 Reviewer 基于上述最终候选与证据重新审查并给出 `READY`/`NOT_READY`；不要修改仓库文件或运行付费模型。

## Review Handoff

**目标**
- 对冻结候选 `64d757fba408101fb391e7d41e79d92023d90e42` 完成 H7-03 四路独立复审：确认生产单一执行链收敛与最终候选证据满足计划 v2.5.1 §11.11、§12.8、§9.2 与 M1/M2 要求；
- 确认 P0/P1 缺陷关闭证据成立，判断遗留 P2 是否影响必做契约或需修复/批准延期；
- 产出可供 candidate validator 使用的四路原始审查记录与汇总（均需独立 READY 才允许签发候选通过）。

**范围**
- 候选源码与打包产物：
  - workflow gitHead `64d757fba408101fb391e7d41e79d92023d90e42`
  - workflow tarball `docs/acceptance/2026-12-21-h7-convergence/candidate/packages/jackice-pi-workflow-0.2.0.tgz`（SHA-256 `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`）
  - workflow bundle `f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`
  - subagents `0.3.15` tarball `e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`
  - gate `0.2.3` tarball `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
  - session-todo `0.1.4` tarball `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 关键文件：`index.ts`、`src/integrations/host.ts`、`src/integrations/coding-loop.ts`、`src/integrations/production-evidence.ts`、`src/execution/managed-check.ts`、`src/execution/review-port.ts`、`src/core/reducer.ts`、`src/core/gates.ts`、`src/release/validate.ts`、`probes/`、`tests/`。
- 最终证据：
  - `docs/acceptance/2026-12-21-h7-convergence/`（候选冻结、缺陷台账、packed E2E）
  - `docs/acceptance/2026-12-21-h7-02/`（最终候选 H7-02 真实模型与专项证据）
  - `docs/acceptance/2026-12-21-h7-03/refresh.md` 与 `refreshed/`（旧 H1–H6 证据在最终候选上的实际重跑）
  - `docs/acceptance/2026-12-11-h7/expected-evidence.json`、`candidate/denominator/`、`preflight/`
- Out of scope：不要求真实生产安装/发布/切换（H7-04），不要求额外付费模型调用；生产授权与 H7-04 必须在候选通过后由用户单独授权。

**计划依据**
- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`（含 §11.11 收敛补充与 §12.8 冻结证据/有界审查，计划 SHA-256 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`）
- 候选冻结结果：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`
- 参照基线：`docs/acceptance/2026-12-21-h7-convergence/reference.md`
- 缺陷台账：`docs/acceptance/2026-12-21-h7-convergence/defects.md`
- 旧证据刷新记录：`docs/acceptance/2026-12-21-h7-03/refresh.md`

**实现摘要**
- 本轮候选对应 §11.11 收敛交付：生产 `index.ts` 构造真实持久化 evidence；`sdd_run` 不再直接执行旧 SDD，仅提交 reducer task-loop handoff；coding 阶段由 reducer/Gate 驱动 `coding-loop.ts`，G5 后经 `finalizing` 取得真实 retain/owner close receipt 才 `completed`；C-01–C-15 的修复与证据见 `defects.md` 及对应测试/探针。
- 本轮 H7-03 准备变更仅限证据与探针，不改产品源码、bundle、tarball：
  - 最终候选上实际重跑旧 H2/H4/H5/H6 证据并写入 `2026-12-21-h7-03/refreshed/`；H1/H3 受影响表面通过 H5 crash（h1-parent-crash/managed-check）与 H2/H4/H5/H6 场景覆盖，未单独重建旧 H1/H3 目录；旧证据原文件与旧 candidate/hash 保持不动。
  - 最终候选上补齐 `a23-pack`、`a23-scope`、`a24-matrix`、`a27-pi-slo`、`a30-candidate`、`complex-variant`、`hc-*` 到 `2026-12-21-h7-02/`。
  - 探针适配（详见 `refresh.md`）：旧探针写入 `binding`；V10/V11/V13 提示与当前确定性路由对齐；V11 接受当前 `CODING_NATIVE_WRITE_BLOCKED`；managed-check 探针返回 Gate release 确认；a24/hc05 Red 夹具补 JSON/JUnit 报告契约（C-05）；H5 crash A23 场景改用收敛 packed E2E。
  - 重新生成 candidate denominator 与 `expected-evidence.json`，更新 H7-01 preflight 绑定到 `64d757f`，并在探针/证据刷新后重跑 H7-01 preflight 与测试。
- 有意不做：生产安装/发布/切换；不重跑未受影响的旧历史记录以保留原始 candidate/hash；H7-04 production 证据保持 NOT_RUN。

**验证证据**
- Run: `node --experimental-strip-types src/validate-cli.ts --phase preflight --manifest docs/acceptance/2026-12-11-h7/expected-evidence.json --docs-root docs/acceptance`
  - Result: PASS（ok=true）。
- Run: `node --experimental-strip-types src/validate-cli.ts --phase candidate --manifest docs/acceptance/2026-12-11-h7/expected-evidence.json --docs-root docs/acceptance`
  - Result: 110 PASS / 0 FAIL / 3 NOT_RUN；剩余 blockers 仅 `H7-03:NOT_RUN`、`A32:NOT_RUN`、`V24:NOT_RUN`（等待本次独立复审）。
- Run: `npx tsc --noEmit`
  - Result: EXIT 0。
- Run: `node --test tests/unit/release-validate.test.ts`
  - Result: 12/12 PASS。
- 已归档 H7-02 最终候选证据（全部 `binding.candidateHead=64d757f…`）：
  - Real model（deepseek/luna/sol 授权范围内）：`d2-feature`、`d2-bug`、`d2-complex`（均 completed）、`managed-writing`、`managed-investigation`、`chat-plan`、`long-check`（checkMs≈305s）、`hc03-payload`、`routing/*`（64/64 ×2）。
  - 专项/宿主：`abnormal`、`dual-pass`、`dual-conflict`、`host-dual-pass`、`host-conflict`、`hc-host`、`hc-gate-negatives`、`hc02-controls`、`hc05-check-runner`、`hc09-version`、`a24-matrix`、`a23-scope`、`a23-pack`（review fail→repair→fresh review 观察）、`a27-slo`、`a27-runtime`、`a27-pi-slo`、`a30-candidate`、`complex-variant`。
  - 刷新旧证据：H2 A34/V10–V13/V20、H4 fanout、H5 paired-bench/performance/projection/UI/crash 8 场景、H6 preflight/packed/rollback/inspect/offline-close 全部通过并带 `binding`；`offline-close` 在临时 agentDir（由 2026-12-11 旧备份构造 7 run/3 owner/3 workspace）运行 `--apply`，未触碰生产目录。
- Remaining risks / 待 Reviewer 判定：
  - 产品源码自候选 `64d757f` 后未变，但本轮修改了探针与证据；请核对旧探针适配（V10/V11/V13 提示、V11 断言、h3-managed-check release 返回、a24/hc05 报告契约、H5 A23 场景）是否保持原验收意图、未弱化契约。
  - `defects.md` 中 C-16/C-17 仍为 P2 `open`（C-16 sdd-host 旧持久化证据字段；C-17 HC09 仅 Pi 1.9.1、旧 attemptId/负测残余）；请判定是否影响必做契约、是否需在本轮修复或明确延期批准。
  - H7-02 真实模型证据为本机固定授权模型样本；`h7-02` 证据 manifest 已绑定最终候选，但模型调用为单次固定 fixture（按计划 §12.8 授权范围执行）。
  - 旧 H2/H4/H5/H6 与 H1/H3 受影响场景刷新是实际重跑而非只改绑定；原始历史证据未改写，若对刷新路径/命令有疑问请以 `refresh.md` 与刷新结果中的 `generatedAt` 为核对依据。

## 四路独立 Reviewer 分工

1. **spec / 验收（spec）**：逐条核对计划 §11.11、§12.8、§9.2、A/HC/V 验收与候选证据覆盖；检查支持边界、延期与缺陷关闭。
2. **架构 / 安全（security）**：检查生产单一执行链、Gate/workspace/claim/lease、scope/审批/写入口边界、reviewer 独立性、恢复/对账与旧执行旁路是否真正移除。
3. **实现 / 正确性（implementation）**：检查 `index.ts`、`host.ts`、`coding-loop.ts`、`production-evidence.ts`、`managed-check.ts`、`reducer/gates` 与测试负测；核对是否有自报采信、错误完成、重复执行或不安全恢复。
4. **证据 / 发布（evidence）**：检查最终候选 tarball/bundle/identity、denominator 与 expected-evidence 绑定、H7-02 真实模型/宿主证据原始性、旧证据刷新合法性、候选/生产状态分离与 validator 输出。

每个 Reviewer 仅只读审查，不修改代码、不运行付费模型；发现请给出稳定 ID（`R-SPEC-*` / `R-SEC-*` / `R-IMPL-*` / `R-EV-*`）、严重度、文件:行、复现/证据路径、违反契约/验收 ID、关闭条件；最终 verdict 为 `READY` 或 `NOT_READY`。
