H7-03 实现/正确性独立复审报告（最终候选 64d757f）

复审范围：`index.ts`、`src/integrations/host.ts`、`src/integrations/coding-loop.ts`、`src/integrations/production-evidence.ts`、`src/execution/managed-check.ts`、`src/core/reducer.ts`、`src/core/gates.ts`、相关测试与探针/证据绑定。只读审查，未修改仓库文件，未调用模型。

结论：NOT_READY

发现：

R-IMPL-01 — P0 — Host 草稿/规格/计划 review 仍采信自报 fresh/reused，未校验权威状态与 Attempt 独立性
文件:行：`src/integrations/host.ts:1373-1390`、`src/integrations/host.ts:1404-1407`、`src/integrations/host.ts:1943-1961`；`src/core/gates.ts:138-149`
证据：`action === 'review'` 走 `executeHostTask` 路径时只检查 `outcome.ref`、`isError`、`cleanup` 与 JSON 输出，完全不读取 `outcome.state` 或 `reusedFrom`，随后直接构造 `fresh: true, reused: false, schemaValid: true`；`existingRoles` 只比较 `reviewer` 字符串的 role 前缀（primary/independent），不比较 attemptId 是否与主审、实现 Attempt 或此前 Task 尝试重复。`executeHostTask`（`host.ts:721-735`）也未返回 `reusedFrom`/`reuseKey`，仅透传可选 `state`。因此当上游返回同一 `ref`、状态非 `succeeded` 的复用结果或 `reusedFrom` 标记时，primary/independent 仍会被记录为 fresh 通过；`reviewForDraft` 只核验已写入的 `fresh/reused/auth` 字段，G1/G2 规格、计划审批与 G4/G5 草稿/交付审批都会接受。现有负测 `tests/unit/host.test.ts:1777` 仅覆盖缺失 `attemptRunId`，没有覆盖复用、同 Attempt 或非 succeeded 状态。
违反契约/验收：§9.3（fresh=新 AgentSession、非 reuse/resume/followUp、非自审）、§11.11 步骤2/3（生产单一委托/可信 exact Attempt 回执）、C-06、V17、A15/A36、HC02；延续 H7-03-IR-02 关闭条件。
关闭条件：host 仅消费 facade 权威状态，要求 `state === 'succeeded'`、无 `reusedFrom`/`reuseKey`/reuse/resume/followUp 标记；校验 reviewer Attempt 与实现 Attempt、同产物此前 primary/independent 及其他 review Attempt 均不同；状态缺失/未知/复用/同 Attempt 一律 blocked；补充对应产品入口负测（复用/同 Attempt 不可通过任一 review Gate）。

R-IMPL-02 — P1 — Gate/最终收尾仍采信 task-evidence 自报，先前 H7-03-IR-06 绑定篡改复现未关闭
文件:行：`src/core/gates.ts:161-190`（尤其 170-174）、`src/integrations/coding-loop.ts:471-494`、`src/integrations/host.ts:2012-2024`、`src/evidence/regression.ts:35-118`
证据：`task-evidence.json` 同时写入 `verification.valid`、`bindings`（摘要数组）与 `bindingDetails`。Gate 的 `taskEvidenceReasons` 只检查 `entry.verification.valid` 布尔值、`bindings` 长度与非空字符串，不调用 `verifyRegressionBinding`，不比较 `bindings` 与 `bindingDetails`，也不把 `redEvidenceIds`/`greenEvidenceIds` 绑定到该 Task 的 `checkIds`/checkDigest/Red 执行身份/red snapshot。host 在最终收尾时只复核 `bindingDetails`（`host.ts:2016-2024`），且 `greenDefinition = definitions[binding.checkId]` 不校验该 checkId 属于当前 task.checkIds；Gate 消费的 `bindings` 被改写成任意 64hex 时 host 仍通过。`RegressionBinding` 仍缺 §9.2.1 要求的 `redExecutionIdentityDigest`/`redSnapshotDigest`/`redEvidenceId`/`checkDigest`/`dispatchInputs`/`scope/taskId` 等绑定。负测 `tests/unit/gates.test.ts:143` 仅修改 `verification.valid:false`（仍是自报字段），未覆盖 `bindings` 数组篡改、跨 Task 借用 Red 证据、换 check 或 Red 后弱化测试输入。
违反契约/验收：§9.2/§9.2.1（Red/Green 身份与证据绑定、Gate 不得只信任 `verification.valid`）、§11.11 步骤3、C-05/C-09、A12/A13/A22/A23；延续 H7-03-IR-06 关闭条件。
关闭条件：在 Red 执行前冻结完整回归/分派输入与 check/scope/task 绑定；Red/Green evidence 各自绑定其执行身份、snapshot、redEvidenceId/checkDigest；Gate 与 host 对实际消费的 `bindings`/`bindingDetails` 重新执行 `verifyRegressionBinding`，核对 red/green evidence 与本 Task `checkIds` 的对应关系、长度与摘要，失败一律阻断；补充上述篡改/借用负测。

R-IMPL-03 — P1 — Final review 的 packageRef/workspaceDigest 仍为持久 JSON 自报，无法证明被审包对应最终 snapshot/工作区
文件:行：`src/integrations/host.ts:2041-2045`、`src/core/gates.ts:138-149`、`src/integrations/coding-loop.ts:261-276`
证据：host 收尾读取 `final-review.json`，仅调用 `verifyReviewPackage(finalReview.packageRef, finalReview.packageDigest)` 自洽校验包内 manifest/files，并比较自报的 `finalReview.workspaceDigest === snapshot.workspaceDigest`；Gate `reviewValid` 只比较同一 JSON 中 `packageDigest === currentPackageDigest`。两者均未把 review package manifest 的 snapshot/files/diff/status/headOid 与最终 `snapshot.json`/当前工作区重算绑定。复现路径：将 `final-review.json` 的 `packageRef/packageDigest/currentPackageDigest` 改为本 run 中此前已存在的 Task review 包（其 manifest 自洽且 digest 有效），并把 `workspaceDigest` 改为 `snapshot.workspaceDigest`；`verifyReviewPackage` 仍 valid，Gate G4/G5 仍 pass，host 仍可完成。现有 `tests/unit/convergence.test.ts` 仅篡改单个 `currentPackageDigest` 字段触发 `REVIEW_PACKAGE_DRIFT`，未覆盖替换为另一有效包或双字段/三字段同时伪造。
违反契约/验收：§9.3/§9.4 G4/G5（review 绑定当前 digest/最终 snapshot）、§11.11 步骤3、C-06、A15/A22/A36、V17；延续 H7-03-IR-03 关闭条件。
关闭条件：final review 必须绑定不可变 package manifest 与最终交付 snapshot/当前 workspace 的严格摘要关系；Gate/G4/G5 与 host finalize 重新计算/校验包 manifest 与最终 snapshot/当前工作区一致，拒绝 packageRef 替换与伪造 workspaceDigest；补 package 替换、双字段伪造与 review 后漂移负测。

R-IMPL-04 — P1 — CheckAccessBinding 仍缺 §9.2 必要字段，Host 丢弃 operationIds/checkExecutionId，Gate 只验 releaseConfirmed 布尔，对账未用原 release operationId
文件:行：`src/integrations/host.ts:175-181`、`src/integrations/host.ts:210-213`、`src/integrations/host.ts:627-653`（638）、`src/integrations/coding-loop.ts:191-218`、`src/execution/serial-sdd.ts:91-98`、`src/execution/managed-check.ts:73-88`、`src/core/gates.ts:109-126`
证据：`serial-sdd` 的 `runCheckPort` 调用 `runManagedCheck` 时未传 `ownerRef`、`authorizationRef`、`executionIdentityDigest`、`controllerGeneration`、`operationIds`、`checkExecutionId`，因此 binding 中上述字段缺失；host `executeHostCheck` 的 `persist`/`writePendingRecord` 只写入 leaseRef/claimRef/mode/ownerRef/releaseConfirmed/pendingId/requestId/workspaceRef/cleanupUnconfirmed，直接丢弃 `checkExecutionId`、`operationIds`（以及未提供的 authorization/executionIdentity/canonicalRoot/cwd/controllerGeneration/lease generation/claimReceipt）。Gate `releaseConfirmed` 只校验 `releaseConfirmed===true`、`cleanupUnconfirmed`、`claimRef!=='non-coding'`、mode 与 claim/workspace/owner 的有限字段；writing/plan 没有 runtime workspace，host 不传 `accessExpectation`，任意 `{mode:'inline-collaboration', releaseConfirmed:true}`（无 lease/owner/authorization/operationIds/checkExecutionId）加 exit 0 即可通过 G5。`reconcileRetainedChecks` 使用新的 `operationId: reconcile-${evidenceId}`（`host.ts:638`），未使用持久化的原 release operationId/token；在真实 subagents `recoverClaim` 中 operationId 被忽略，替换绑定/旧 op 无法按契约验真。
违反契约/验收：§9.2（CheckAccessBinding 全字段、acquire/spawn/release operation IDs、Inline 协作目标/cwd/授权、释放回执与对账原 op）、§11.11、C-10/C-15、A09/A13/A16；延续 H7-03-AS-07 关闭条件。
关闭条件：在 pending/evidence 中完整记录 §9.2 CheckAccessBinding（workspaceRef/generation、claimReceipt/claimRef、lease/request/generation、owner/controller generation、canonicalRoot/cwd、authorizationRef/digest、executionIdentityDigest、acquire/spawn/release operationIds、checkExecutionId）；Gate 按当前 run/workspace/owner/审批验真所有字段，Inline 校验目标/cwd/授权边界且拒绝伪造/缺失字段；对账使用原 release operationId/token 并对旧/重复/错绑定拒绝；补篡改 workspace/owner/lease/op 与伪造 inline 绑定负测。

R-IMPL-05 — P1 — 后继 Red 重建在未知 cleanup/保留 claim/lease 时仍强制关闭临时 workspace
文件:行：`src/integrations/coding-loop.ts:418-435`、`src/execution/serial-sdd.ts:141-144`
证据：后继 Task 的 `rebuildSuccessorRed` 使用 `runManagedCheck` + 独立临时 workspace/claim；当 `runManagedCheck` 因 spawn 失败、cleanup unknown 或 claim/lease 释放未确认抛出时，它按契约保留 claim/lease 与 pending/reconcile 证据，但 `rebuildSuccessorRed` 的 `finally` 无条件调用 `runtime.closeWorkspace({operationId:'red-close-...', ref: temp.ref})`，不检查 cleanup 是否 confirmed、claim/lease 是否已释放或关闭回执。若 runtime 在 active claim 下接受关闭，保留的 claim/lease 引用指向已关闭 workspace，无法按原资源对账；若拒绝，仍发起关闭尝试且未记入 reconcile。现有测试没有覆盖“cleanup unknown/claim release failure 时不得 closeWorkspace”的负测。
违反契约/验收：§9.2（未知 cleanup 保留保护、释放顺序与回执、未知/失败停止与转 reconcile）、§11.11、A16、C-10；延续 H7-03-AS-06 关闭条件。
关闭条件：仅在 cleanup confirmed 且 temp claim/lease 释放回执均确认后才关闭临时 workspace；任一未知/失败必须保留临时树、claim、lease 并持久化 reconcile 元数据，返回 blocked 而非关闭；补 cleanup unknown、claim release failure、close 未知负测。

R-IMPL-06 — P1 — finalizing 崩溃/home恢复路径绕过 Gate quiescence lease；Gate busy 后 reload 可直接 finalize
文件:行：`src/integrations/host.ts:571-608`（尤其 582）、`src/integrations/host.ts:2069-2077`
证据：正常收尾路径在 `BEGIN_FINALIZE` 后获取 Gate lease（`2069-2077`），若 `tryAcquire` 返回 busy/denied 会抛错，catch 设 `state.reconcileRequired = true` 但 run 留在 `finalizing`；下次 session_start 的恢复分支（`571-608`）检测到 `run.status === 'finalizing'` 后直接调用 `finalizeManaged`（retainWorkspace 执行 `runtime.closeWorkspace`、closeOwner 执行 `runtime.closeOwner`），既不 `deps.gate.tryAcquire`/查询 busy，也不校验 lease owner/request 与释放回执，因此首次遇到 Gate busy 的 finalize 可在 reload 时无 lease 直接执行并完成。收尾全过程（含 finalize 与崩溃恢复）未持有 Gate quiescence lease，违反 AS-04/AS-05 关闭条件。
违反契约/验收：§8.5/§9.2（保护/静止与回执）、§11.11 步骤2/3、C-03/C-10、A11/A16/A34；延续 H7-03-AS-04/AS-05 关闭条件。
关闭条件：恢复路径同样先获取并校验 Gate lease（绑定当前 owner/report/run），持有至 retain/closeOwner 回执 durable 并确认释放；Gate busy/lease 不可得时保持 finalizing/reconcile_required 且零 workspace/owner 关闭副作用；补 reload finalizing + Gate busy 负测。

R-IMPL-07 — P1 — 未对账/未确认 release 的 check 不阻断 writing/plan 新检查与完成；G5 未消费 handoff/pending
文件:行：`src/integrations/host.ts:1237-1248`、`src/integrations/host.ts:1712-1714`、`src/integrations/host.ts:1895-1908`、`src/integrations/host.ts:2160-2194`、`src/core/gates.ts:284-303`、`src/integrations/host.ts:1984,2029`
证据：`production-evidence` 通过 `pendingEvidenceFiles` 计算出 `handoff.permitted:false`，但 writing/plan G5 只检查未赋值的 `pendingHandoffs`/`unknownExecutions`，从不读取 `context.handoff`；host 的两处 gate context（1984/2029）从不填充 `pendingHandoffs`/`unknownExecutions`。tool_call 守卫只阻断非 `WORKFLOW_TOOL` 工具（1712），而 `run_check` action 只检查 scope/status（1237-1248），不检查 `pendingReconcileFiles`/`state.reconcileRequired`；`advance` 与 onAgentSettled 也不检查 pending。writing 遇到一次 cleanup unknown（证据 `releaseConfirmed:false` + pending 文件未清）后，模型可再次调用 `run_check` 生成新的 passing check，并在 writing complete 首段选择 latest passing check、G5 看到 latest new check 且 pendingHandoffs 缺省为 0 而通过并 `COMPLETE`，旧 pending 保护仍未对账。现有 `product check cleanup unknown` 测试只断言 edit 被 `RECONCILE_REQUIRED` 阻断，未覆盖新的 run_check/advance 或完成路径。
违反契约/验收：§9.2（unknown cleanup 停止推进与新授权、原资源对账后重新验收）、§9.4 G5（无 pending/unknown）、§11.11、C-10/C-14、A23/HC01/HC04。
关闭条件：G5 所有模式拒绝未对账 pending/unconfirmed 证据（消费 `handoff.permitted` 或显式从 `pendingEvidenceFiles` 填 pending/unknown 计数）；`run_check`、`advance`、onAgentSettled 在存在 pending 保护或 reconcileRequired 时拒绝新检查与新推进并进入/保持 reconcile；补 cleanup unknown 后不得新 run_check/完成、必须先 reconcile 的负测。

R-IMPL-08 — P1 — fanout 激活后 tool_call 守卫允许模型直接调用只读 Task，绕过 reducer intent/receipt/预算与 paused 禁入
文件:行：`src/integrations/host.ts:1744-1747`、`src/integrations/host.ts:1445-1473`
证据：`if (state.fanout !== undefined && payload.toolName === 'task')` 只要模型提供的 tasks 全为 `readOnlyTaskAgent` 就直接 `return undefined` 放行，无法区分 host `fanout_dispatch` 内部的嵌套 `ctx.executeTool('task',...)` 与模型直接发起的 Task 工具调用；`fanout_dispatch` 本身也未像 `executeHostTask` 那样标记 `hostTaskDepth`/内部标志。因此 plan run 执行 `fanout_start` 后，模型可直接发起任意只读 Task（无 fanout member 问题绑定、无 `apply DISPATCH/BIND_RECEIPT/SETTLE`、无预算准入），且该放行位于 guarded 块之前，paused/blocked plan run 只要 `state.fanout` 仍存在也可执行；与 IR-01 关闭条件“所有 fanout dispatch 必须进入同一 reducer/effect 链”不符。
违反契约/验收：§11.11 步骤2（生产单一执行链/durable intent/预算）、§9.5（有界只读 fanout）、C-02/C-07、V12/V13/V18、HC01；延续 H7-03-IR-01 关闭条件。
关闭条件：为 fanout 内部嵌套 Task 设置仅 dispatch 期间有效的内部标记（或复用 hostTaskDepth），tool_call 只在该内部路径放行；模型直接 `task` 调用在 plan/fanout/paused/blocked 下保持阻断且无 Attempt；补 fanout 激活后 direct task 被阻断、paused run 不执行的负测。

R-IMPL-09 — P2 — executeHostTask 以整个序列化 outcome 包含“Concurrency limit exceeded”触发重试，可重复执行 Task
文件:行：`src/integrations/host.ts:715-720`
证据：重试条件 `JSON.stringify(outcome).includes('Concurrency limit exceeded')` 会扫描整份 tool outcome，包括 `details.items[0].outcome.result.output`（模型/子 Agent 输出与 review 文本）。当任务输出或 reviewer findings 中合法出现该短语（例如并发/限流审查结论）时，host 会对同一 Task 最多再调用 3 次 `ctx.executeTool('task',...)`，每次可能 spawn 新 Attempt，造成重复实现/审查执行与预算消耗，且未重放同一 operationId/receipt。没有针对成功输出包含该文本必须仅执行一次的负测。
违反契约/验收：§11.11（无重复执行、durable exact receipt）、§9.3/§9.2（单次 Attempt/预算）、C-12/C-14。
关闭条件：仅从结构化错误/准入拒绝结果（如 `isError` 与明确限流错误码/结构化详情）判断并发限制，禁止匹配模型输出正文；重试必须绑定原操作/请求且不得产生新 Attempt；补“成功输出含该短语仅调用一次”的负测。

R-IMPL-10 — P1 — 冻结候选后仍修改产品校验器并弱化 H7-02 required surface，candidate tarball 与 HEAD 源不一致
文件:行：`src/release/validate.ts:269,333`
证据：`candidate` tarball SHA-256 `526256...` 解包后的 `package/src` 与 git `64d757f` 完全一致；但 HEAD 相对 `64d757f` 另行修改了 `src/release/validate.ts`（`git diff 64d757f..HEAD -- src` 仅此文件）：`workflowLoaded` 校验改为 `!== true`，并将 `a27-slo.json` 从 H7-02 `requiredSurfaces` 删除（原冻结 validator 仍要求该 surface 且只拒绝 `=== false`）。candidate `result.json` 仍声明 `sourceCommit=64d757f`、tarball 为 64d757f 产物，但验证 110 PASS 使用的是候选后修改的 HEAD validator，而非冻结 tarball 内 validator；删除 `a27-slo.json` 是验收断言弱化。`candidate/result.json` 的 fixtures 哈希在候选后提交中被更新到 HEAD 新探针，且未登记 H2/H4/H5/H6 旧探针哈希；交接包声称本轮不改产品源码/校验器与事实不符。
违反契约/验收：§12.8（冻结候选源码/tarball/bundle/fixture/probe/expected-evidence 同一身份；冻结凭据从实际包采集；不得弱化验收）、§11.11 步骤5、A27/A32/V24、R-SPEC-04 关闭条件。
关闭条件：将该 validator 修改纳入新的冻结候选（重打包/重算 tarball、result、preflight、受影响证据）或回退候选后对 validator 的改动；恢复 H7-02 `a27-slo.json` 必检 surface；确保用于 candidate 判定的 validator 与冻结包源/hash 一致并记录；补齐未登记的 fixture/probe 哈希。

R-IMPL-11 — P1 — 仍有多项产品探针从工作树 build/pack 并自报 workflowLoaded:true，未加载冻结候选 tarball 且无 loaded path/hash
文件:行：`probes/h2-v11-v13-probe.mjs:16-23,87`、`probes/h2-a34-probe.mjs:16,27-29`、`probes/h2-v10-v12-probe.mjs:16,27-29`、`probes/h2-v12-reverse-probe.mjs:16,27-29`、`probes/h2-v20-ab-probe.mjs:17,28`、`probes/h4-02-fanout-probe.mjs:13,23`、`probes/h5-01-projection-probe.mjs:14-22`、`probes/h6-02-packed.mjs:8,18`、`probes/h7-candidate-binding.mjs:69`、`probes/h7-02-complex-variant.mjs:131`
证据：这些探针仍使用 `pack(..., repo, true)`，在仓库工作树执行 `bun run build` + `npm pack` 并加载工作树产物；`candidateBinding` 的 `workflowLoaded` 默认为 `options.workflowLoaded !== false`（即默认 true），调用处只传 `{workflowLoaded:true}` 而不提供 `loadedWorkflowBundle/loadedWorkflowBundleSha256`。`h6-02-packed` 仅加载仓库 `pi-subagents/bundle/index.js`，未加载 workflow 却仍写 `workflowLoaded:true`；`h6-05-inspect` 及 `h6-01-preflight` 默认读取生产 `~/.pi/agent`（刷新证据 `h6-05-inspect.json` 记录 `agentDir: "/Users/jackice/.pi/agent"`），未使用独立临时 agentDir。刷新证据中部分探针（h5-05/h6-05/a24/a27-slo/a23/hc05 等）已改为候选包，但 H2/H4/H5 projection/UI/H6 preflight 等仍为工作树加载或自报绑定；R-SPEC-03/04 的“所有产品探针实际加载冻结 tarball 并记录 loaded path/hash”未完成。
违反契约/验收：§12.8（H7-02 产品探针独立 agentDir/project 实际安装加载指定冻结 tarball，禁止工作树实现冒充，记录实际 loaded path/bundle/hash）、C-12、A23/A24/A27/A32/V24、V01–V13/V23、R-SPEC-03/04 关闭条件。
关闭条件：将上述剩余探针全部改为 `resolveCandidateBundles` 解包候选 tarball 并加载提取后的 bundle/包，记录 loaded 路径与 SHA-256 并与 candidate result 校验；`candidateBinding` 在声明 `workflowLoaded:true` 时强制要求 loaded 信息或默认 false；h6 inspect/preflight 使用独立临时 agentDir；重跑受影响证据并更新 denominator/expected-evidence。

补充交接项核对：R-SPEC-01（C-16/C-17 open 无批准延期）与 R-SPEC-02（C-01..C-15/上轮 P0/P1 缺独立关闭记录）本报告不关闭，仍待独立关闭记录；R-SPEC-03/04 由 R-IMPL-10/11 表明仍未完全关闭；R-SPEC-07 的 fixture 哈希仅覆盖部分 probe 且与冻结源存在候选后漂移；R-SPEC-08 文档候选身份已统一到 64d757f，但无法弥补源码/校验器与 tarball 漂移。

正向核对：`index.ts` 已构造来自 run 持久文件的 production evidence 并接入 runtime/gate ports；`sdd_prepare` 已退役、`sdd_run` 仅提交 handoff；`coding-loop.ts` 已使用 `runManagedCheck`、serial-sdd、fresh reviewer 的 state/Attempt 去重（仅 coding task-loop 路径，host 草稿 review 路径见 R-IMPL-01）、final review 前后 workspace 复核、snapshot/report 与真实 retain/close 回执；reducer 已禁止 paused/blocked 经 DISPATCH/task-loop 重入并禁止 finalizing 自动 CANCEL；G2 check-manifest 摘要与审批绑定、G3/G5 对显式 `non-coding` claim 及部分 accessExpectation 的拒绝已存在，但上述 R-IMPL-01 至 R-IMPL-11 仍造成可触发的错误完成、保护释放/恢复、执行旁路与证据冻结问题。

最终判定：NOT_READY