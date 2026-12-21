# H7 收敛 Exit 独立复审交接包（2026-12-21）

## Review Handoff

**目标**
- 验证 v2.5.1 §11.11 生产单一执行链收敛是否已具备恢复 H7 的前置条件：Simple/Standard 与 Complex 两条生产路径是否由同一 reducer/Gate/effect 链完成，生产 evidence 是否真实持久化，直接 `sdd_run` 旁路是否移除，负测是否覆盖 §11.11 要求。
- 只读复审，不修改代码、不运行真实模型、不恢复 H7-02/03。

**范围**
- 候选源码提交：`be7a714af31ab147128e39258fe0ec868f0af2ab`（证据提交 `9a4778c`）。
- 计划依据：`dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md` §11.11、§12.8（SHA-256 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`）。
- 参照基线：`docs/acceptance/2026-12-21-h7-convergence/reference.md`。
- 缺陷台账：`docs/acceptance/2026-12-21-h7-convergence/defects.md`（仍为完整台账，未宣布全部关闭）。
- 改动文件：
  - `index.ts`
  - `src/core/reducer.ts`、`src/core/gates.ts`
  - `src/execution/review-port.ts`
  - `src/integrations/host.ts`
  - `src/integrations/coding-loop.ts`（新增）
  - `src/integrations/production-evidence.ts`（新增）
  - `tests/unit/convergence.test.ts`、`tests/unit/host-sdd.test.ts`
  - `probes/h9-convergence-parent-probe.mjs`、`probes/h9-convergence-child-provider.mjs`、`probes/h9-convergence-packed-e2e.mjs`
- Out of scope：不重审完整 H7 矩阵（A01–A36/HC/ARC/UI/V），不要求生产安装/发布授权，不重跑真实模型。

**实现摘要**
- 改了什么：
  - 生产 `index.ts` 使用 `createProductionEvidence(agentDir)`，移除 `goal` 哈希伪造的 `entry`；开启 `enforceProductionGates: true`。
  - `host.ts`：`sdd_run` 不再执行 `runSddFromConfig` 或自行 finalize，只向 reducer 提交当前 `task-loop` handoff；`sdd_prepare` 退役；`create` 改为先 fsync durable run/intent 再产生 Runtime owner/workspace effect；coding 阶段新增真实 policy：scope 授权、G0/entry 真实 digest、check-manifest 冻结与审批、`task-loop` 阶段由 reducer cursor 触发 `runCodingTaskLoop`。
  - 新增 `coding-loop.ts`：串行任务实现（Red→Green 受管检查+回归绑定+fresh reviewer+integration+final review）、Gate lease→workspace claim→spawn、真实 snapshot/report 持久化、外部漂移校验；不直接判定最终 completed。
  - 新增 `production-evidence.ts`：从 run 目录真实持久文件读取 scope/plan/checks/regression/review/snapshot/report/handoff/approvals。
  - reducer 新增 `BEGIN_FINALIZE` 与 `FINALIZE_COMPLETE`：G5 后进入 `finalizing`，取得真实 retain/owner close receipt 后才 `completed`。
  - G0 不再要求 Simple 短计划（仅 Standard/Complex）；`review-port.ts` attemptId 改为内容派生摘要而非随机 UUID。
  - 单测新增 Simple/Standard 与 Complex 两 Task 全流程，以及旧 review 漂移、check manifest 替换、未确认 release、缺 G1 审批等负测。
- 没改什么/刻意边界：
  - 未恢复真实模型 H7-02/H7-03 全量重跑。
  - 未做生产安装、push、发布。
  - 未全部关闭 defects.md 中 P1/P2 项；本次只提交 §11.11 的生产单一执行链收敛基线。
  - 探针加载的是当前仓库 `bundle/index.js`（`be7a714` 重建）与相邻仓库 bundle/source extension，不是已发布 tarball；`sourceCommit`/`sourceDirty` 记录在 result.json。正式 §12.8 冻结仍需打包 tarball 复验。

**验证证据**
- `npx tsc --noEmit`：通过（EXIT 0）。
- `npm test`：249/249 通过（日志 `docs/acceptance/2026-12-21-h7-convergence/tests.log`）。
- `node probes/h9-convergence-packed-e2e.mjs`：`allPassed=true`，`sourceCommit=be7a714…`，`sourceDirty=false`；standard `completed`、complex `completed`；workflow bundle SHA-256 `a50427cf…c5a8e`；证据 `docs/acceptance/2026-12-21-h7-convergence/packed-e2e/result.json`。
- 已知风险/未证明：
  - packed 探针非 tarball 安装，且 workflow/subagents/gate 加载路径分别来自仓库 bundle/source；正式退出前需按 §12.8 用冻结 tarball 重跑。
  - 负测仅覆盖评审篡改/漂移、manifest 变更、release 未确认、G1 缺失；HC01/04/07 等完整负测矩阵、duplicate receipt、外部漂移全场景、真实模型 Simple/Complex 仍未闭环。
  - `coding-loop.ts` 的 final review 在 task loop 末尾执行，complex 的 `final-review` stage 复用其证据；与计划字面“verify 后 final review”的阶段顺序需 Reviewer 判定是否接受或需调整为在 final-review stage 执行。
  - `sdd-host.ts`/`e2e.ts` 仍在仓库中（生产不再 import `runH2E2E`/`runSddFromConfig`），是否满足“旧执行路径移除”请 Reviewer 核对。
  - 生产 review port 的本地 `pi -p` attemptId 为内容摘要派生（非 Runtime exact Attempt ID），coding-loop Task reviewer 为真实 Task ref；文档要求 exact Attempt 的边界请复核。
