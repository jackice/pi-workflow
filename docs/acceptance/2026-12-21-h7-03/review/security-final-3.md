本次为只读独立架构/安全复审，未修改仓库文件、未触发构建、未调用付费模型。范围依据：最终候选 `64d757fba408101fb391e7d41e79d92023d90e42` 及当前源码/证据（HEAD `dee769eb7b`，工作区干净；候选 tarball SHA-256 `526256…d9209`、bundle `f9fd…ee42e`）。

### R-SEC-01 — P0：模型可在 scope 批准后重新调用 `submit_scope` 覆盖授权范围，且不撤销 `scopeAuthorized`

- **严重度**：P0
- **文件:行**：`src/integrations/host.ts:1201-1235`、`src/integrations/host.ts:1179-1185`、`src/integrations/host.ts:1050-1063`、`src/integrations/host.ts:1783-1799`、`src/integrations/production-evidence.ts:89-98`、`src/core/gates.ts:227-234`
- **证据**：`approve` 在 `record.kind === 'scope'` 时把 `state.scopeAuthorized` 置为 true 并写入批准范围（1058-1062）；但 `submit_scope` 再次被调用时直接覆盖 `scope-authorization.json`、`state.scopeDigest`、`state.scopeAllowedPaths`、`state.scopeRoot`、`state.scopeBaselineDigest`（1229-1233），既不把 `state.scopeAuthorized` 重置为 false，也不失效已批准 scope，也不阻止旧批准以外的第二次 scope 提案。随后 `submit_tasks` 仅按当前 `state.scopeAllowedPaths` 校验 `ownedPaths`（1179-1185），`onAgentSettled` 直接使用该 `state.scopeAllowedPaths` 进入 task-loop 与 `validatePlaybookEntry`（1793、1845-1863），`G0` 只检查 `scope` 存在与 `baseClean`（227-234），`validatePlaybookEntry` 只检查 scopeDigest 非空，`scopeOf` 直接读取被覆盖的 `scope-authorization.json`（89-98）。触发路径：用户批准 `paths: ["calc.js"]` 后，模型调用 `workflow {action:"submit_scope", paths:["**"]}`，无需新批准即可提交任意 `ownedPaths` 的 tasks，并让 managed task-loop/review/最终 scope 校验均使用 `**`。
- **违反契约/验收**：§5.2 ScopeAuthorization 必须绑定用户批准的真实范围且每次写入准入复核；§8.2 审批内容摘要与依赖失效；§11.11 生产执行链 Gate/scope/审批边界；A11/A13/A22/V11/V12；C-04/C-07 关闭条件。
- **关闭条件**：允许 scope 变更时必须走新 revision 并使旧 `scopeAuthorized` 失效、旧依赖审批失效；所有写入口（`submit_tasks`、task-loop、运行 check/最终 scope 校验、Gate G0/G2）必须重新比对当前 `scope-authorization.json` 与已批准 scope 的 `targetDigest` 及当前 revision；新增负测证明批准后再次 `submit_scope` 扩权与未批准 `ownedPaths` 在 spawn 前被拒。

### R-SEC-02 — P1：paused/blocked 状态仍可被 `CONSUME_HANDOFF` / `COMPLETE` 推进，task-loop 中途 pause 也不停止后续 spawn

- **严重度**：P1
- **文件:行**：`src/core/reducer.ts:276-288`、`src/core/reducer.ts:327-342`、`src/integrations/host.ts:1779-1789`、`src/integrations/host.ts:1882-2196`、`src/integrations/host.ts:1863`
- **证据**：`CONSUME_HANDOFF` 对 paused/blocked/reconcile/interrupted 使用 `preserve` 保留状态，却仍删除 `pendingHandoff` 并前进 cursor（280-286）；`COMPLETE` 通过 `['running','finalizing','completed']` 循环可从 `paused`（合法转换 paused→running）直接到达 `completed`（336-342）；`host.onAgentSettled` 仅在 coding task-loop 分支检查 `run.status !== 'running'`（1788-1789），其他 stage（尤其 writing/plan 的 complete 分支 2194）无早期状态守卫。writing/plan 在 paused 且已有待处理 handoff 时执行集成检查并 `apply COMPLETE`，无需用户 `/workflow resume`；另外 `executeHostTask` 的 `SETTLE` 在 paused 时只保留状态（reducer 230-244），`runCodingTaskLoop` 在 `host.ts:1863` 的一次 await 内不会因中途 pause 再次检查 `run.status`，后续 implement/review/check 仍可继续。
- **违反契约/验收**：§7.1 未列转换拒绝、pause/cancel/fence 阻止消费、paused 只由真实用户显式 RESUME 恢复；§7.3/§11.11；A16/A23；C-07/C-14 关闭条件。
- **关闭条件**：reducer 对 paused/blocked/reconcile/interrupted/finalizing 的 `CONSUME_HANDOFF`/`COMPLETE` 直接拒绝（只有显式 RESUME 可恢复）；`onAgentSettled` 入口对非 running 状态（除最终收尾明确允许的路径）fail-closed；task-loop 每个 effect 前复核持久 run.status，pause 后停止后续 spawn；补 paused/blocked 下 advance/settled、writing complete、task-loop 中途 pause 负测。

### R-SEC-03 — P1：CheckAccessBinding 字段不完整，Gate 只检查布尔/少量字段，对账仍用新 operationId

- **严重度**：P1
- **文件:行**：`src/core/gates.ts:109-126`、`src/integrations/host.ts:163-181`、`src/integrations/host.ts:210-212`、`src/integrations/host.ts:627-655`、`src/execution/serial-sdd.ts:88-98`、`src/execution/managed-check.ts:19-35`
- **证据**：`releaseConfirmed` 仅验证 `releaseConfirmed===true`、`cleanupUnconfirmed`、`claimRef !== 'non-coding'`、inline/claim 形状及可选 `accessExpectation` 的 workspaceRef/ownerRef（109-126），不验证 `leaseRef` 非空、`requestId`/lease generation、`operationIds.acquire/spawn/release`、`checkExecutionId`、`authorizationRef`、`executionIdentityDigest`、`controllerGeneration`、claim receipt/digest 或当前 run/stage/Task 绑定；只要伪造含 `releaseConfirmed:true`、占位 `claimRef` 与匹配 workspace/owner 的 JSON 即可通过 G3/G5。`executeHostCheck` 的持久化只写入 `leaseRef/claimRef/mode/ownerRef/releaseConfirmed/pendingId/requestId/workspaceRef/cleanupUnconfirmed`（163-181），即使 `runManagedCheck` 生成了 `checkExecutionId/operationIds` 也丢弃，writing 检查完全没有这些字段；coding 的 `serial-sdd` 调 `runManagedCheck` 也未传 `authorizationRef/executionIdentityDigest/controllerGeneration/ownerRef`（88-98）。`reconcileRetainedChecks` 调用 `recoverWorkspaceClaim` 固定使用新 `reconcile-${evidenceId}` operationId（638），未使用原 `binding.operationIds.release`，违反原 release op 精确对账要求。
- **违反契约/验收**：§9.2 CheckAccessBinding/VerificationEvidence 字段、Gate 使用真实活动/claim 绑定、只用原 release operationId 对账；§8.5/§11.11；A09/A13/A16/A22；C-10/C-14/C-15/AS-07 关闭条件。
- **关闭条件**：统一生成并持久化完整 CheckAccessBinding（workspaceRef+generation、claim receipt/digest、leaseRef/requestId/lease generation、owner/controller generation、canonicalRoot/cwd、authorizationRef/digest、executionIdentityDigest、checkExecutionId、acquire/spawn/release 原始 operationIds）；Gate/G5 校验这些字段与当前 run/workspace/owner/批准一致并拒绝缺失/替换/旧绑定；对账按原 release operationId 查询/重放而非新 UUID；补伪造 evidence、旧 binding 替换、原 release op 对账负测。

### R-SEC-04 — P1：Host 文档/规格/计划审查路径未验证 Task 状态与 fresh Attempt，primary/independent 可共用同一 Attempt

- **严重度**：P1
- **文件:行**：`src/integrations/host.ts:1343-1412`、`src/integrations/host.ts:1373-1391`、`src/integrations/host.ts:701-750`
- **证据**：`action === 'review'` 通过 `executeHostTask` 调用 reviewer Task 后，只检查 `outcome.ref` 存在、`isError`、`cleanup === 'confirmed'` 与输出 JSON（1373-1378），随后无条件写入 `fresh:true, reused:false, schemaValid:true`（1379-1391），完全忽略 `executeHostTask` 已返回的 `outcome.state`，既不拒绝 `reused/resumed/follow_up/非 succeeded`，也不把 reviewer attempt 与 implementer/其他 review attempt 比较；`existingRoles` 只按 role 字符串去重（1352-1357），primary 与 independent 可返回同一 `runId/attemptId` 并被记录为两次独立审查。文本框 reviewer 的 `runFreshReviewer`/`seenReviewAttempts` 校验仅用于 `coding-loop`，未复用于此路径；该路径也未持 Gate lease。
- **违反契约/验收**：§9.3 fresh=新 AgentSession、非 reuse/resume/followUp、非自审、primary/independent 独立性、exact Attempt/schema 绑定；§8.2/§11.11；C-06/C-14；A10/A15/V17/A36/HC02。
- **关闭条件**：host action review 消费可信 Task 回执时要求 `state` 为成功且非 reuse/resume/followUp，校验 attempt 与 implementation/另一角色 review attempt 不同，复用 fresh-reviewer 的 schema/binding 校验并持久化 exact Attempt；审查期间持 Gate lease/适用 claim；补 reused/同 attempt/缺 state 负测证明 G1/G2/交付审查被拒。

### R-SEC-05 — P1：审批依赖与 revision 未失效，旧批准持续参与依赖与 check-manifest 校验

- **严重度**：P1
- **文件:行**：`src/integrations/host.ts:1023-1038`、`src/integrations/host.ts:1048-1063`、`src/integrations/host.ts:1189-1197`、`src/integrations/host.ts:1311-1313`、`src/integrations/host.ts:1339`、`src/integrations/host.ts:1810-1840`、`src/integrations/host.ts:1973-1977`、`src/evidence/approval.ts:60-115`
- **证据**：`ApprovalStore` 不提供 supersede/expire 调用，旧 approved 记录永久保留；host 的 `state.approvals` 也只追加不清理（1049）。`/workflow approve` 选 pending 记录与 staleDependencies 检查都只要求历史 `state.approvals` 中存在任意同 kind/同 digest 的已批准项（1025、1037），且不核对 `record.revision === run.revision`；`submit_artifact` 的 plan/spec 审批依赖默认来自模型 `params.data.dependencyDigests`（可为空，1311-1313、1339），仅 check-manifest 由 host 拼 `dependencyDigests`，但该 map 由 `Object.fromEntries` 遍历全部 approved spec/plan/scope 记录（1189-1192、1830），顺序取决于 ApprovalStore 的随机 UUID 文件名排序而非最新 revision。结果：替换已批准 spec/plan/scope 后，旧批准仍满足依赖/主审 digest 校验，check-manifest 可能以旧依赖 digest 命中旧批准而跳过重审；G1/G2 的 `.find` 也可在旧/新批准间非确定选择。
- **违反契约/验收**：§8.2 依赖摘要变更撤销相关批准、expected revision/generation 匹配；§9.4/§11.11 Gate 批准真实性；A12/A22/HC04；C-04/C-09 关闭条件。
- **关闭条件**：artifact/scope/manifest 新内容或新 revision 到来时撤销/失效旧批准及依赖证据；审批记录按当前 `run.revision`/最新内容校验；check-manifest 依赖按当前最新 spec/plan/scope 摘要确定性计算，替换后必须重新批准；补替换 spec/plan/scope、旧批准重放、错误依赖 map 负测。

### R-SEC-06 — P1：autoInline 预授权以 `["**"]` 直接放行 managed SDD 写入，未绑定用户批准 scope/policy digest

- **严重度**：P1
- **文件:行**：`src/integrations/host.ts:1601-1617`、`src/integrations/host.ts:1656-1658`、`src/integrations/host.ts:1714-1720`、`index.ts:65`
- **证据**：`before_agent_start` 在 `autoInline.enabled`、`created.risk !== 'complex'`、cwd 位于 root 内时直接设置 `state.scopeRequired=false`、`state.scopeAuthorized=true`、`state.scopeAllowedPaths=["**"]`，并用 `scope-baseline.json` 的 baseline digest 充当 `scopeDigest`，没有生成/校验结构化 ScopeAuthorization（允许路径/操作/验收/policy digest/requestRef），也没有写入 `scope-authorization.json`（1605-1617）。该状态被 `onAgentSettled` 接受并用于 managed coding task-loop（1863）；`tool_call` 在 coding 模式仍阻断 native write，只让 managed SDD 以任意 ownedPaths 写入，与 §5.2 所述 autoInline 仅限低风险 local native edit、每次 scope 绑定真实相对允许路径/操作/policy digest 不符。生产 `index.ts:65` 仅从进程环境 `PI_WORKFLOW_AUTOINLINE`/ROOT 读取，而非 §5.2/§8.2 规定的可信全局 `settings.json`，且未在每次写准入重读/复核 policy。
- **违反契约/验收**：§5.2 autoInline 严格限制与全局 settings 入口；§8.1/§11.11；A11/A12/V11；C-04/C-07 关闭条件。
- **关闭条件**：autoInline 仅授权声明的低风险协作 Inline 操作，托管 SDD/任意脚本不得借其跳过 scope 批准；每次写入准入构建并重核结构化 ScopeAuthorization（canonical root、相对路径/操作、验收、effective risk、policy digest、requestRef），从可信全局 settings 读取并在变更/撤销时停止新写；补“autoInline 下扩路径/非 Inline 写入/撤销配置”负测。

### R-SEC-07 — P1：task-loop 崩溃残留 `task-loop-intent.json` 后永久阻断且无对账路径

- **严重度**：P1
- **文件:行**：`src/integrations/host.ts:1791-1792`、`src/integrations/host.ts:1863-1876`、`src/integrations/host.ts:521-612`、`src/integrations/host.ts:919-933`
- **证据**：开始 task-loop 前写入 `task-loop-intent.json`（1860 附近/1790 前），正常返回或 catch 才 `rmSync`（1866、1876）；进程在 implement/check/review 中崩溃后文件留存。`restoreRun` 只恢复 pending check evidence 与 finalizing（545、571-609），没有读取/对账 task-loop intent；`onAgentSettled` 遇到该文件直接 `blockHandoff('TASK_LOOP_RECOVERY_REQUIRED')` 并 abandon 原 pendingHandoff（1791-1792、1770），`/workflow reconcile` 无 pending check 时只清 `reconcileRequired`（919-933），不会清理该 intent。之后用户 resume 再 advance 仍会因文件存在反复 blocked，task-loop 原 Task/round/receipt 无法恢复或对账。
- **违反契约/验收**：§7.3 崩溃后按原 op 查询、仅收尾/对账或明确 interrupted，不丢请求；§11.11 生产执行链恢复；A16/A23；C-08/C-10/C-14。
- **关闭条件**：持久化 task-loop 的 run/task/round/operation/意图与已绑定 receipt；restore/显式 resume/reconcile 查询原 Task/Check/claim/lease 状态，只补剩余收尾或转 reconcile；未知时保留 pendingHandoff 不 abandon；提供明确的恢复/放弃流程并补 task-loop 中途崩溃负测。

### R-SEC-08 — P2：非 coding 完成与旧 `COMPLETE`/autoBugFix 路径仍可绕过 finalizing 收尾协议

- **严重度**：P2
- **文件:行**：`src/integrations/host.ts:1619-1627`、`src/integrations/host.ts:2194`、`src/core/reducer.ts:327-342`、`src/integrations/host.ts:313-318`
- **证据**：writing/plan 的 complete 分支直接 `apply COMPLETE`（2194），reducer 在一个事件内把状态从 running/ready/paused 经内部 `finalizing` 循环直接写成 completed，不产生 durable finalizing 状态、候选 report、retain/owner close 或显式 N/A receipt（327-342）；`deps.autoBugFix` 分支仍在 host 与 bundle 中（1619-1627；`bundle/index.js` 含 autoBugFix 字符串），可由注入依赖直接 `COMPLETE` coding run。生产 `index.ts` 当前未注入 autoBugFix，故此为残留旁路/非 coding 完成协议缺口，但 §11.11 明确要求正式产品包不注册独立 autoBugFix 分支且最终交付经 finalizing→receipt→completed。
- **违反契约/验收**：§11.11 最终交付单一状态机与 finalizing 回执；§7.1/§7.3；A11/A12/A34；C-02/C-03 关闭条件。
- **关闭条件**：删除或隔离 host/bundle 的 autoBugFix 分支与 reducer 的 coding `COMPLETE` 直达路径；非 coding（writing/plan）也统一走 G5→finalizing→持久 report/显式 N/A retain/owner receipt→FINALIZE_COMPLETE；补非 coding 完成与 autoBugFix 不可达负测。

### R-SEC-09 — P2：Gate lease 覆盖仍存在窗口：package 冻结无 lease、Gate/漂移检查与最终审查证据落盘在最终 lease 之外

- **严重度**：P2
- **文件:行**：`src/integrations/coding-loop.ts:375-384`、`src/integrations/coding-loop.ts:468-535`、`src/integrations/host.ts:2034-2072`
- **证据**：`packageFor` 只 `withReadClaim` 调 `buildReviewPackage`（375-376），未持 Gate quiescence lease；`finalReview` 内虽持 lease+read claim，但 `writeFinalReview` 在 `runSerialSdd` 返回后写 `final-review.json`（469），`task-evidence.json`/`regression.json`/`report.json`（534）均在 lease 释放之后落盘；host 在完成阶段先做 `inspectWorkspace`、snapshot 漂移比对、review package/workspace 校验与 `BEGIN_FINALIZE`（2034-2068），直到 2072 才获取最终 `finalLease`，校验窗口与 `finalizeManaged` 之间存在无 lease 间隙。§8.5 要求冻结/检查/审查/最终收尾冲突阶段持 lease 直到证据 durably 落盘并在 busy 时保持 pending。
- **违反契约/验收**：§8.5 Gate 阶段交接屏障/lease 持有时机；§9.1 snapshot/review package 保护；A11/A16；AS-04 关闭条件。
- **关闭条件**：在 package 构建、最终 Gate 评估/drift 复核、BEGIN_FINALIZE 及证据落盘全过程持同一连续 Gate lease（及适用 read claim），按精确顺序释放；busy 不推进/不落完成证据并保留 pending handoff；补并发 Gate 活动与窗口内变更负测。

### R-SEC-10 — P1：冻结后源码变更与候选 tarball 不一致，声明“产品源码未变”失实

- **严重度**：P1
- **文件:行**：`docs/acceptance/2026-12-21-h7-03/review-handoff.md:47,68`、`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:5`、`src/release/validate.ts:269`（当前 HEAD）与候选 tarball 内 `package/src/release/validate.ts:269`
- **证据**：`git diff 64d757f..HEAD -- src index.ts bundle tests package.json` 显示提交 `7d2200c` 修改了产品包包含的 `src/release/validate.ts`（当前 HEAD 要求 `binding.workflowLoaded === true`，而候选 tarball 内仍为旧版 `=== false` 检查；同时移除了 H7-02 `a27-slo.json` required surface）。候选 tarball SHA-256 `526256…` 仍与 `candidate/result.json` 一致且来自 `64d757f`，但 review-handoff 47/68 声称“准备变更仅限证据与探针，不改产品源码/bundle/tarball”“产品源码自候选 64d757f 后未变”。因此当前工作区验证器（用于跑出 110 PASS/3 NOT_RUN 的校验命令）与冻结候选包内校验器不是同一源码，R-SPEC-04 的 `workflowLoaded` 收紧未进入候选包，候选身份/复验不可从冻结 tarball 复现。
- **违反契约/验收**：§12.8 冻结候选 commit/tarball/bundle/fixture/manifest 一致、变更影响复验；A32/V24；C-11/R-SPEC-04。
- **关闭条件**：从实际最终源码重新构建并冻结候选 tarball/bundle/identity，或撤销/移出后冻结的 `src/release/validate.ts` 变更并保持声明一致；用候选包内/同一源码重新执行 validator 与受影响证据，刷新 `candidate/result.json` 与 handoff 声明。

### R-SEC-11 — P2：`verifyReviewPackage` 未校验 diff.patch、checks.json、acceptance.md 与 manifest 的绑定

- **严重度**：P2
- **文件:行**：`src/evidence/review-package.ts:127-150`、`src/evidence/review-package.ts:154-174`
- **证据**：build 阶段 manifest 记录 `snapshot.diffSha256/filesDigest/statusDigest`、`acceptanceHash`、`checks` 并写 `diff.patch`/`acceptance.md`/`checks.json`（127-150）；verify 只重算 manifest 自身 digest、逐文件校验 `files/`（164-171）并检查 `diff.patch` 是否存在（172），未比对 `sha(diff.patch) === manifest.snapshot.diffSha256`、未校验 `acceptance.md`/`checks.json` 内容或存在、未核对 `statusDigest`/`filesDigest` 与当前工作区/快照一致。执行后篡改 diff.patch 或 checks.json 仍返回 valid；违反 §9.1 immutable package 与 AS-04 关闭条件中“核对 package 文件/diff/status 与 snapshot/current workspace”。
- **违反契约/验收**：§9.1 review package manifest 绑定实际 bytes/diff/checks/acceptance；§11.11 绑定当前工作区/最终 snapshot；A15/A22；AS-04。
- **关闭条件**：verify 重新计算并比对 diff.patch/acceptance.md/checks.json 的 digest 与 manifest/acceptanceHash/checks 内容，校验 filesDigest/statusDigest/snapshot 与实际工作区及最终 snapshot 一致；补篡改 diff/checks/acceptance 与工作区漂移负测。

### R-SEC-12 — P2：finalize owner-close 回执只校验 `state`，未核验 ownerRef/generation；finalizing 恢复同样忽略字段

- **严重度**：P2
- **文件:行**：`src/integrations/host.ts:2088-2091`、`src/integrations/host.ts:591-595`、`src/integrations/runtime-ports.ts:102-116`、`src/execution/finalize.ts:47-63`
- **证据**：`runtime-ports.closeOwner` 已返回 `{state, ownerRef, generation}`（102-116），但 host 的两处 `closeOwner` 只检查 `closed?.state !== 'closed'`（2089-2090、592-593）后即返回 `{state:'closed'}`，未验证返回的 ownerRef/generation 与原 owner/token 一致；`finalizeManaged` 因此只凭该布尔状态写 `ownerClosed:true` receipt（47-63）；workspace retain 校验了 id/generation，owner close 回执校验不完整。与 §7.3 真实 retain/owner close receipt、C-03/AS-05/IR-05 关闭条件不完全一致。
- **违反契约/验收**：§7.3/§11.11 finalize 真实 retain/owner close 回执；A11/A12/A34；C-03/C-10。
- **关闭条件**：host 校验 closeOwner 回执的 state/ownerRef/generation 与当前 runtime owner 绑定一致，失败/未知保留 finalizing 与 reconcile；补错误 ownerRef/generation/伪造回执负测。

### 已核对通过/修复成立的安全项

- 生产入口单一链：`index.ts` 构造真实 `createProductionEvidence`、`enforceProductionGates`、Runtime/Gate ports；`sdd_prepare` 已退役、`sdd_run` 仅提交 `REQUEST_HANDOFF`；bundle 中未出现 `runSddFromConfig`/`runH2E2E`。
- 旧执行旁路收敛：`fanout_dispatch` 已限制为 plan 模式只读阶段、只读 Task 角色，并走 `DISPATCH/BIND_RECEIPT/SETTLE` reducer 意图/预算；`sdd-host.ts`/`e2e.ts` 不在生产入口注册。
- 受管检查顺序：`managed-check` 正常路径 Gate lease→workspace claim→pending→spawn→claim release→lease release；spawn 失败、cleanup unknown、persist 失败时保留 claim/lease；pending evidence 持久化与 reconcile 标记存在。
- Writing 检查不再伪造 `non-coding` claim；inline 模式要求无 claim/workspace 绑定；Gate 拒绝 `claimRef === 'non-coding'`。
- 创建顺序已持久优先：先 `store.start`/scope baseline/activation-intent，再 `openOwner/openWorkspace`；reload 仅释放 owner 不关闭工作区；activation intent 有离线对账路径。
- coding-loop freshReview 已校验 `outcome.state` 非 reuse/resume/follow_up、记录 implementer/review attempt 去重；finalReview 校验 workspaceBefore/After 与 `verifyReviewPackage`；host 完成前校验最终 package、snapshot 漂移与 Retains/G5。
- Red 重建已改用独立临时 workspace ref/claim 与 close receipt，coding-loop 路径不再无条件 force remove。
- H7-02/H5 crash 刷新证据已记录冻结 tarball 加载路径与 SHA-256（如 `a23-scope/result.json`、`refreshed/.../crash/matrix.json`），未见本次任务引入付费模型调用或生产安装副作用。

### 交接前置状态

`defects.md` 中 C-16/C-17 仍为 open，R-SPEC-01/R-SPEC-02 尚无独立关闭记录；R-SPEC-03..09 的证据/文档刷新已可见，但本报告不替代其规格/证据独立复核。即使不依赖上述规格项，R-SEC-01（P0）及 R-SEC-02～R-SEC-07、R-SEC-10（P1）已构成最终候选阻塞项。

**最终判定：NOT_READY（不安全/契约未关闭，需修复上述 P0/P1 并完成独立复审与影响复验后再签发候选通过）。置信度：0.96。**