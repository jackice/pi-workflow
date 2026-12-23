> 历史收敛复审交接（64d757f 时期）；最终候选 H7-03 复审以 `docs/acceptance/2026-12-21-h7-03/review-handoff.md` 为准。

# H7 收敛 Exit 独立复审交接包（2026-12-21）

## Review Handoff

**目标**
- 验证 v2.5.1 §11.11 生产单一执行链收敛是否已具备恢复 H7 的前置条件：Simple/Standard 与 Complex 两条生产路径是否由同一 reducer/Gate/effect 链完成，生产 evidence 是否真实持久化，直接 `sdd_run` 旁路是否移除，负测是否覆盖 §11.11 要求。
- 只读复审，不修改代码、不运行真实模型、不恢复 H7-02/03。

**范围**
- 候选源码提交：`64d757f`（含 finalize receipt 校验、host 内部 Task 深度隔离与 packed 首次审查失败重修证据）。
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
  - G0 不再要求 Simple 短计划（仅 Standard/Complex）；生产不再注入本地自报 `review-port`，Review 必须消费 Task exact attemptRunId。
  - 单测新增 Simple/Standard 与 Complex 两 Task 全流程，以及旧 review 漂移、check manifest 替换、未确认 release、缺 G1 审批等负测。
- 没改什么/刻意边界：
  - 未恢复真实模型 H7-02/H7-03 全量重跑。
  - 未做生产安装、push、发布。
  - 未全部关闭 defects.md 中 P1/P2 项；本次只提交 §11.11 的生产单一执行链收敛基线。
  - packed 探针已改为从冻结候选 tarball 解包加载，记录 loaded bundle 路径与 SHA-256；`sourceCommit=64d757f…`、`sourceDirty=false`。

**验证证据**
- `npx tsc --noEmit`：通过（EXIT 0）。
- `npx tsc --noEmit`：通过；定向 host/convergence/finalize 64/64、performance 单测 3/3 通过；全量 `npm test` 265 tests 中仅 performance 单测偶发 10s 阈值抖动（10.05s），单跑通过（日志见 tests.log）。
- `node probes/h9-convergence-packed-e2e.mjs`：`allPassed=true`，`sourceCommit=64d757f…`，`sourceDirty=false`；standard `completed`、complex `completed`；tarball 与 bundle SHA-256 绑定记录于 `packed-e2e/result.json`。
  - 本轮新增修复：C-04 entry evidence 必须经 ApprovalStore 审批并绑定内容摘要，complex spec/plan 使用审批 targetDigest；C-06 移除生产自报本地 review 端口并强制 Task exact attemptRunId；C-07 模型直接 Task 在 production coding 全阶段阻断，仅 host 内部 Task 通道放行且必须通过只读角色定义校验，coding 全状态未知工具阻断；C-08 真实 activation-intent operationId 对账；C-10 releaseBinding 缺失 fail-closed、最新证据选择、全 Task evidence 必填、多 integration G5 全量校验；C-11 sourcePositive 拒绝非对象、嵌套 sourceEvidence 必须逐项绑定候选；C-15 Writing complex 完整路径、统一 writing scope/entry；coding-loop 多 checkIds/多 integration checks、pending 未清理保留。
  - 本轮新增：finalize 已有 receipt 与本次 delivery report 严格比对（伪造/旧 receipt fail closed）；host 内部 Task 深度隔离（模型直接 read-only Task 在 production coding 全阶段阻断）；packed standard 首次 reviewer fail→repair→再次 review→completed 证据（reviewFailures=1/reviewPasses=2/reviewRepairObserved=true）；缺 accessBinding pending 对账返回 RECONCILE_BINDING_MISSING 且不假报 reconciled。
  - 仍待独立复核：真实模型 Simple/Complex（按 §11.11 冻结候选后执行）；HC01/04/07 的 Gate user_bash 外部证据已绑定 `gate-activity-evidence.json`（pi-approval-gate `bb4af819…`，`npm test` 140/140，含文件与输出 SHA-256）。C-04 的真实 `EquivalenceBinding`/`BenchmarkBinding` 由 H4-01/A24/H7-02 承接，已登记于 defects.md 范围边界。
  - `coding-loop.ts` 的 final review 在 task loop 末尾执行，complex 的 `final-review` stage 复用其证据；与计划字面“verify 后 final review”的阶段顺序需 Reviewer 判定是否接受或需调整为在 final-review stage 执行。
  - `sdd-host.ts`/`e2e.ts` 仍在仓库中（生产不再 import `runH2E2E`/`runSddFromConfig`），是否满足“旧执行路径移除”请 Reviewer 核对。
  - 生产已移除本地 `pi -p` review port；Review 只消费 Task exact attemptRunId，缺失/无效时 fail closed。
