# H7-03 架构/安全独立复审报告

Verdict: NOT_READY

候选源码：`675a641165de57a173a3c4e7a5371dc7ca2435b1`（当前仓库 HEAD `548afa3` 仅证据/探针变更；产品源码未变）。本次只读审查，未修改仓库文件，未调用付费模型。

> 交接路径说明：`docs/acceptance/2026-12-21-h7-03/review-handoff.md` 不存在；实际审查使用了现有的 `docs/acceptance/2026-12-21-h7-convergence/review-handoff.md`、`reference.md`、`defects.md`、`docs/acceptance/2026-12-11-h7/expected-evidence.json`、分母与 H7-02 证据。

## Findings

### H7-03-AS-01 — P0：Scope 授权未绑定实际可写范围，模型可自扩 ownedPaths

- **位置**：`src/integrations/host.ts:1052-1082`、`src/integrations/host.ts:1648-1663`、`src/integrations/coding-loop.ts:271`、`src/execution/serial-sdd.ts:80-86`、`src/integrations/host.ts:1424-1433`
- **违反契约/验收**：§5.2 ScopeAuthorization（canonical root、允许路径/操作、revision/digest 冻结）、§9.4 G0/G2、§11.11 步骤 2/3；A11/A13/A22/V11/V12；`defects.md` C-04/C-07 关闭条件。
- **证据/复现**：
  - `submit_scope` 只对用户/模型提供的自由文本 `content` 做 SHA-256，并写入 `state.scopeDigest`，未绑定 `scope-baseline.json`、canonical root、允许路径或风险。
  - `submit_tasks` 对 `ownedPaths` 只做字符串类型检查，没有与批准 scope 比较。
  - `onAgentSettled` 的 G0 只检查 `productionEvidence.scope` 存在/baseClean，未比较 `scope-baseline.digest` 与批准 scope 的 `targetDigest`。
  - `coding-loop.ts:271` 直接以所有 task 的 `ownedPaths` 并集作为 `allowedPaths`；`serial-sdd.ts:84-86` 又把每个 task 的 `ownedPaths` 与这个同一并集比较，形成恒真检查。
  - 典型绕过：用户批准 `scope: calc.js` 后，模型提交 `ownedPaths: ["calc.js","src/**", ...]` 或加入未批准文件；`buildReviewPackage` 和最终 `validateScope` 均以该并集为准，写入前不会被阻断。
  - `autoInline` 预授权还直接设置 `scopeAuthorized = preauthorized`，未校验风险是否低风险（`host.ts:1426-1428`），与 §5.2 的 autoInline 限制不符。
- **关闭条件**：将 scope 审批绑定到结构化 scope（canonical root、允许路径/操作、验收、risk、scope revision/digest）；所有 task `ownedPaths` 必须严格属于已批准 scope，并由 G0/G2/G3 对当前 baseline 复核；补“模型扩大 ownedPaths / 未批准路径在 spawn 前被拒”的产品入口负测。

### H7-03-AS-02 — P0：paused/blocked run 可被模型用 advance/sdd_run 重新触发 coding task-loop

- **位置**：`src/core/reducer.ts:262-271`、`src/integrations/host.ts:1262-1265`、`src/integrations/host.ts:1571-1605`、`src/integrations/host.ts:1665-1676`、`src/execution/serial-sdd.ts:156`
- **违反契约/验收**：§7.1（`paused`/`blocked` 只能由真实用户显式 `RESUME` 恢复；不得重派或继续 writer）、§9.4 G3/repair、§11.11；A16/A23；C-07/C-14。
- **证据/复现**：
  - `REQUEST_HANDOFF` 在 reducer 中没有任何 run.status 检查，`paused`/`blocked` 状态都可写入 `pendingHandoff`。
  - `onAgentSettled` 在检查 `run.status` 之前，只要 `currentStage.kind === 'task-loop'` 就直接调用 `runCodingTaskLoop`（`host.ts:1605-1668`）。
  - 复现路径：coding task-loop 因 review 失败/check 失败返回 blocked（cursor 仍为 `implement`），模型调用 `workflow advance` 或 `sdd_run` 后触发 `agent_settled`，host 会在未 `/workflow resume` 的情况下再次启动 implementer/check/reviewer；用户 `/workflow pause` 后同样可被模型推进并启动 writer。
  - 每次 `runSerialSdd` 都新建 `new RepairLoop({ maxRounds: 3 })`（`serial-sdd.ts:156`），重入会重置轮次/预算；并且 task-loop 在 `CONSUME_HANDOFF` 之前执行，崩溃/重载后原 `pendingHandoff` 仍在，也可能重跑已完成 Task。
- **关闭条件**：reducer/host 对 `paused`/`blocked`/`reconcile_required`/`finalizing` 拒绝产生或消费 task-loop effect；仅真实用户 `RESUME` 可恢复原 cursor；将 task/round/repair cursor 与 delegate intent 持久化后再执行；补 paused/blocked 重入与崩溃重载负测。

### H7-03-AS-03 — P0：Writing `run_check` 可在 scope 审批前执行项目写副作用，且使用伪造 non-coding claim

- **位置**：`src/integrations/host.ts:1084-1094`、`src/integrations/host.ts:1529-1533`、`src/integrations/host.ts:1565-1566`、`src/integrations/host.ts:122-134`
- **违反契约/验收**：§5.2 授权前不得写、§8.1 工具边界、§9.2（无 Runtime claim 的协作绑定不得构造虚假 claim；检查须在安全边界/授权后执行）、§11.11 写入口；A11/A12/C-15。
- **证据/复现**：
  - `workflow` 工具在 `tool_call` 的 scope/reconcile 守卫中被显式跳过（`payload.toolName !== WORKFLOW_TOOL` / `if (payload.toolName === WORKFLOW_TOOL) return undefined`）。
  - `run_check` action 只检查 `run.mode === 'writing'` 和 `run.status ∈ ready|running|waiting_approval`，不检查 `state.scopeAuthorized`、plan 或 Gate。
  - 新创建 writing-standard run 状态为 `ready`，模型可先调用 `submit_scope` 不 approve，直接调用 `workflow {action:"run_check", checkId:"integration"}`；`executeHostCheck` 获取 Gate lease 后在 `ctx.cwd` 直接 spawn 受信检查脚本，若脚本修改项目文件即产生 approval 前副作用。
  - `executeHostCheck` 对 writing/integration 使用 `{ claimRef: 'non-coding', token: 'non-coding' }`（`host.ts:123`），没有真实 Runtime workspace claim，却在证据中写入 `accessBinding`；违反“不得构造虚假 claim”。
- **关闭条件**：所有 `run_check`/受管检查在 spawn 前校验已批准 scope、适用 plan/Gate 与 handoff；writing 检查使用真实受管 claim 或明确、无伪造字段的协作绑定；补“scope 审批前 run_check 零 spawn、无副作用”负测。

### H7-03-AS-04 — P1：Reviewer/Snapshot/Finalize 阶段未持有 Gate quiescence lease，且 review package 与最终 snapshot 未绑定

- **位置**：`src/integrations/coding-loop.ts:291-310`、`src/integrations/coding-loop.ts:330-357`、`src/integrations/coding-loop.ts:421-426`、`src/integrations/coding-loop.ts:235-248`、`src/integrations/host.ts:1800-1856`、`src/core/gates.ts:104-114`、`src/integrations/production-evidence.ts:109-110`
- **违反契约/验收**：§8.5（lease 持有到 review/snapshot/finalize 证据 durable）、§9.1（Reviewer 期间 read claim、之后复验当前 digest）、§9.3 exact receipt、A11/A15/A16/A22、§11.11 外部漂移负测。
- **证据/复现**：
  - Gate lease/workspace claim 只在 `runManagedCheck` 内按单次 check 获取释放；task review、finalReview、`buildSnapshot` 以及 host 的 finalize/retain 均未取得 Gate lease 或持续 read claim。
  - `writeFinalReview` 直接把传入的 `packageDigest` 同时写入 `packageDigest` 和 `currentPackageDigest`（`coding-loop.ts:235-248`）；`gates.ts:reviewValid` 只比较这两个字段，不重新验证 `review-packages/<uuid>/manifest.json`、文件 hash、exact Attempt receipt 或当前 workspace digest。
  - 复现路径：finalReview 返回 pass 后、`buildSnapshot` 前，外部 writer 修改工作树；snapshot 采到修改后的树，`final-review.json` 仍为旧 packageDigest=currentPackageDigest；host finalize 的 `SNAPSHOT_DRIFT` 只比较 snapshot 与 finalize 时当前树（两者都包含修改），G4/G5 可通过并 completed。篡改 `final-review.json` 同时修改 `packageDigest`/`currentPackageDigest` 也不会被 G4 发现实际 package manifest 已不匹配。
- **关闭条件**：在 reviewer、snapshot、finalize 全过程持有 Gate lease（及适用 workspace read/write claim）；G4/G5 前重新 `verifyReviewPackage` 并核对 package 文件/ diff / status 与 snapshot/current workspace 一致，绑定 subagent exact receipt；补 review 后外部写者漂移和双字段篡改负测。

### H7-03-AS-05 — P1：`finalizing` 崩溃无可恢复路径，finalize 失败被自动 CANCEL；retain/ownerClose 回执未由 Runtime 回执支撑

- **位置**：`src/integrations/host.ts:1832-1863`、`src/core/reducer.ts:302-322`、`src/integrations/host.ts:487-515`、`src/execution/finalize.ts:31-65`、`src/integrations/host.ts:1848-1849`
- **违反契约/验收**：§7.1（finalizing 只可在 report/retain/owner close durable、finalizing 不接受普通 cancel）、§7.3/A16、C-03/C-10。
- **证据/复现**：
  - `BEGIN_FINALIZE` 持久后若进程崩溃/重载，`restoreRun` 会加载非终态 run（包括 `finalizing`），但没有任何代码路径恢复调用 `finalizeManaged`；`onAgentSettled` 只处理 `pendingHandoff`，再次 `advance` 会因 `transition(finalizing -> finalizing)` 抛出 `INVALID_TRANSITION`。
  - `finalizeManaged` 抛出 receipt 不匹配/retain 未知/closeOwner 失败时，host catch 直接 `apply({ type: 'CANCEL' })`（`host.ts:1860-1862`），把 finalizing 变为 cancelled 终态，未保留可恢复的收尾 intent，也不按原 op 继续剩余收尾；`reducer.ts` 仍允许 `finalizing -> cancelled`。
  - `finalizeManaged` 遇到已有 `retained:false` receipt 直接返回，不会重试剩余收尾；`host.ts:1848` 的 `retainWorkspace` 忽略 `closeWorkspace` 的实际返回状态并合成 `{ state: 'closed' }`，而 `runtime-ports.closeWorkspace` 返回 `void`，未形成可核验的 Runtime retain receipt。
- **关闭条件**：持久化 finalize intent/operationId/report，并在 reload/crash 时只补做剩余 retain/owner close；已有 receipt 严格比对、可重复查回；未知/不匹配进入 `reconcile_required` 而非自动 CANCEL；禁止普通 cancel finalizing；补崩溃在 BEGIN_FINALIZE、retain、closeOwner 之间及部分回执负测。

### H7-03-AS-06 — P1：后继 Task Red 重建在临时 worktree 上借用主 workspace claim，并强制删除临时树

- **位置**：`src/execution/red-rebuild.ts:67-90`、`src/execution/red-rebuild.ts:103-123`、`src/integrations/coding-loop.ts:336-346`、`src/integrations/coding-loop.ts:303-308`
- **违反契约/验收**：§9.2（workspace 真实根/cwd 必须与授权执行身份和 claim 一致，不得借另一树/另一次执行的 claim）、§9.2.1（临时树不得自动 force remove，清理未知保留路径并阻断）、A13/A22/A08。
- **证据/复现**：
  - `createRedRebuildPort` 把 `input.checkRunner` 绑定为 `runManagedCheck`，其 `claim.acquire` 固定对 `workspace.ref`（交付工作树）申请 write claim，但 `rebuildPredecessorRed` 实际在 `agentDir/red-rebuild/<uuid>` 临时 worktree（`root = tempWorktree`）执行检查；证据记录的是主 workspaceRef/lease，而 cwd 属于另一棵树。
  - H7-02 complex 两 Task 与 packed complex 的第二 Task 会走此重建路径（task-b 依赖 task-a），所以不是未触发代码。
  - `finally` 无条件执行 `git worktree remove --force`，失败时仍 `rmSync(..., { recursive:true, force:true })` 再 `worktree prune`（`red-rebuild.ts:83-89`），与“不自动 force remove、未知保留路径并阻断”相反。
- **关闭条件**：为重建创建/授权独立临时 workspace ref/generation 并绑定独立 claim、checkExecutionId、authorization；删除 force 清理，未知/失败保留临时树并转 reconcile/blocked；补错根 claim、force-remove 与 cleanup unknown 负测。

### H7-03-AS-07 — P1：CheckAccessBinding/对账缺少原始 operationId 等绑定，Gate 只检查 `releaseConfirmed` 布尔

- **位置**：`src/execution/managed-check.ts:19-28`、`src/integrations/coding-loop.ts:181-196`、`src/integrations/coding-loop.ts:303-308`、`src/integrations/host.ts:534-558`、`src/core/gates.ts:13,90-91`、`src/integrations/production-evidence.ts:57`
- **违反契约/验收**：§9.2（CheckAccessBinding 须包含 workspaceRef、claimRef、owner/controller generation、canonicalRoot/cwd、authorizationRef/digest、executionIdentityDigest、acquire/spawn/release operation IDs、checkExecutionId）、A09/A13/A16。
- **证据/复现**：
  - `ManagedCheckBinding` 与写入的 `accessBinding` 只有 `leaseId/claimRef/ownerRef/releaseConfirmed/pendingId/requestId/workspaceRef`；没有 `checkExecutionId`、`authorizationRef`、`executionIdentityDigest`、acquire/spawn/release operationIds 或 controller generation。
  - acquire 使用随机 `coding-check-${uuid}`，release 又使用新的随机 `coding-check-release-${uuid}`，均未持久化；`reconcileRetainedChecks` 调用 `recoverWorkspaceClaim` 时使用新的 `reconcile-${evidenceId}` operationId（`host.ts:545`），无法与原 release/admission op 查询或重放对账。
  - `gates.ts:90-91` 的 `releaseConfirmed` 只检查 `accessBinding.releaseConfirmed === true`，不校验 `workspaceRef`/generation、`ownerRef`、`leaseRef`、`requestId` 是否属于当前 run/workspace；替换证据文件中的绑定对象（保留 `releaseConfirmed:true`）即可被 G3/G5 接受。
- **关闭条件**：在 durable pending/evidence 中完整记录并校验上述绑定字段；Gate 对当前 run/workspace/owner/approval 验真；对账使用原 release operationId，重复/旧 token/错绑定拒绝；补 workspaceRef/owner/lease 替换和旧 op 对账负测。

### H7-03-AS-08 — P1：Complex check-manifest 审批只展示两个摘要哈希，未展示完整 Task/Check 清单，且无依赖失效

- **位置**：`src/integrations/host.ts:1064-1071`、`src/integrations/host.ts:1636-1641`、`src/integrations/host.ts:917-944`
- **违反契约/验收**：§8.2（用户可阅读完整包，不能只批准标题/摘要，displayedDigest 绑定展示字节）、§9.2（用户批准完整 Check manifest，包含 argv/cwd/expectedExitCodes/env/风险）、§9.4 G2/G1（Plan/Spec 依赖变更撤销相关批准）；A12/A22/C-04。
- **证据/复现**：
  - `submit_tasks` 请求 `check-manifest` 审批时，`content` 为 `JSON.stringify({ checksDigest, tasksDigest })`，只包含两个十六进制摘要；`dependencyDigests: {}`。
  - `/workflow approve` 使用 `ctx.ui.confirm(title, value.content)` 展示该摘要字符串，用户看不到实际 tasks 的 `ownedPaths/acceptance/dependencies`，也看不到 `checks.json` 中的 argv/cwd/report/regression/testInputs。
  - `targetDigest` 是 `sha256({checksDigest,tasksDigest})`，并非展示内容的摘要；同时 plan/spec 改变不会因 `dependencyDigests` 失效该批准。
- **关闭条件**：生成并展示完整规范化 Task/Check manifest（含实际 argv/cwd/report/regression/testInputs 与 scope），审批绑定完整不可变内容摘要；声明并校验对 spec/plan/scope 的依赖，变化时撤销重审；补“替换批准后 manifest 必须重新审批”的产品入口负测。

### H7-03-AS-09 — P1：生产 coding Task/Review 内部通道绕过 reducer durable intent/receipt 与预算

- **位置**：`src/integrations/host.ts:608-640`、`src/integrations/host.ts:1668`、`src/integrations/coding-loop.ts:127,332-356`、`src/core/reducer.ts:191-231`
- **违反契约/验收**：§11.11 步骤 2（统一经过 reducer event、durable intent、实际 Gate 后调用 Runtime/Check/Reviewer ports）、§5.6/A33（预算按实际新 admission 计数）、D15。
- **证据/复现**：
  - `executeHostTask` 直接 `ctx.executeTool('task', {action:'run', ...})`，没有产生 reducer `DISPATCH`/`BIND_RECEIPT`/`SETTLE` intent；`run.intents/receipts` 与 `budget.admitted/reserved` 不会记录这些 implementer/reviewer 尝试。
  - `runCodingTaskLoop` 在每个 task/repair/review 直接调用该通道；重复 advance 又会新建 RepairLoop（见 AS-02），因此 `maxAgentAttempts` 无法约束编码 Task/Review 的实际准入次数。
  - 只有 Task runtime 自身的 admission 存在，Workflow 工程 journal 无法按 exact attempt 重放/对账/计费；H7-02 host 正测也没有验证 budget 计数。
- **关闭条件**：coding task/reviewer 的内部 Task 必须通过 reducer 的 durable intent/receipt 与预算准入（或明确将 Workflow 预算与 Runtime admission 绑定并持久化 exact receipt）；补超预算 blocked、重启不重复计数、旧 attempt 不混 live 负测。

### H7-03-AS-10 — P1：Gate busy 未转为 pending handoff；task-loop 在获取任何 Gate lease 前启动 implementer

- **位置**：`src/integrations/coding-loop.ts:291-297`、`src/integrations/coding-loop.ts:360-366`、`src/integrations/host.ts:1668-1672`
- **违反契约/验收**：§8.5（已知 busy 只保存 pending handoff，活动变化/显式 resume 后重新查询；lease 覆盖冲突阶段）、§9.2（Gate 已知 busy 保持 pending handoff，从原请求等待，不 fallback）、A11/A16/HC01/HC04/C-14。
- **证据/复现**：
  - `runCodingTaskLoop` 进入 `runSerialSdd` 后先执行 `implement red`（`serial-sdd.ts:128-134` 左右），期间尚未调用 `gate.tryAcquire`；任何 Gate lease 只在随后 managed check 中获取。
  - Gate 活跃期间（例如 user_bash 待审批/运行中），模型 `advance` 可启动实现者；随后 `gate.tryAcquire` 返回 `busy` 时 `coding-loop.ts:296` 抛出 `GATE_LEASE_BUSY`，`host.ts:1669-1672` 捕获后 `blockHandoff('CODING_TASK_LOOP_FAILED...')`，把 run 置 blocked，而不是保留 pending handoff 并在活动结束后重查。
  - 这与 HC01/HC04 要求的 Gate 两入口 lease 互斥及 busy 等待语义不完整。
- **关闭条件**：进入 task-loop 写入/检查/审查前先取得并维持适用 Gate lease；busy 时保存 pending handoff、不 spawn、不丢弃请求，活动变化/显式 resume 后重查；补宿主层 Gate 在途（审批/运行/重载）负测。

### H7-03-AS-11 — P2：`readGateChecks` 把 pending 记录当检查；`scopeOf` 缺失基线时回退到 live ctx.cwd

- **位置**：`src/integrations/host.ts:148-169`、`src/integrations/production-evidence.ts:89-98`
- **违反契约/验收**：§9.2 pending/unknown 不得作为可推进证据；§7.3/A16 缺失/损坏证据应 fail closed。
- **证据/复现**：`readGateChecks` 只过滤 `.json` 后缀，未排除 `pending-*.json`，会把 pending 对象解析成 `phase:'green'`、`exitCode/cleanup` 为 undefined 的检查（`sort` 使用 `undefined` 时间戳）；`scopeOf` 在 `scope-baseline.json` 缺失/损坏时用当前 `ctx.cwd` 的 live Git baseline 代替冻结基线，而非返回 undefined 阻断。
- **关闭条件**：统一排除 pending 文件/校验检查 schema；scope 基线缺失或损坏必须 fail closed，不回退实时目录。

### H7-03-AS-12 — P2：残留 `autoBugFix`/`COMPLETE` 编码旁路与源文件模块

- **位置**：`src/integrations/host.ts:1436-1445`、`src/core/reducer.ts:323-339`、`package.json`（`files` 含 `src`）
- **违反契约/验收**：§11.11（正式产品包不注册独立 autoBugFix 执行分支；finalize 只由 G5→finalizing→真实收尾进入 completed）；D14/C-02 旧路径移除。
- **证据/复现**：`host.ts` 仍保留调用方注入 `deps.autoBugFix` 后直接 `apply COMPLETE` 的分支（`host.ts:1436-1444`），且 bundle 中包含 `autoBugFix` 字符串；生产 `index.ts` 当前未传入该依赖，`sdd-host.ts`/`e2e.ts` 也不在 bundle 中（bundle grep 为 0），但 `package.json` 的 `files` 仍包含 `src`，且 reducer `COMPLETE` 仍允许 coding run 跳过 `finalizing`/`finalizeManaged` 直接 completed，留给非产品注入或未来调用方一个旁路面。
- **关闭条件**：删除或隔离 `autoBugFix`/直接 `COMPLETE` 生产路径；reducer 对 coding `COMPLETE` 仅保留内部/测试专用并显式拒绝生产调用，或统一改为 `BEGIN_FINALIZE`/`FINALIZE_COMPLETE`。

## 已核对证据摘要

- **正向核心路径（已验证的代码/证据）**
  - `managed-check.ts` 的 Gate lease → workspace claim → spawn 及反序 claim release → lease release 顺序成立；claim release 失败时保留 lease；cleanup unknown 时不释放保护并写 pending/reconcile 信息；单元测试覆盖顺序、claim 失败、spawn 失败、cleanup unknown、pending 持久化、claim release 失败。
  - `production-evidence.ts` 已从 runDir 持久文件读取 checks/scope/plan/regression/task-evidence/review/snapshot/report/handoff/approvals，不再返回空 checks 或 `HANDOFF_PORT_UNAVAILABLE`；`index.ts` 构造真实 `createProductionEvidence` 并开启 `enforceProductionGates: true`。
  - `sdd_prepare` 已退役（tool/command 均返回/抛出 retired），`sdd_run` 只提交当前 task-loop 的 `REQUEST_HANDOFF`；bundle 中 `runSddFromConfig`/`runH2E2E` 出现次数为 0，旧模块未进入产品 bundle。
  - native 写入屏障对 coding 的 `write/edit/bash` 及非只读工具阻断；coding 外部模型 `task` 被 `CODING_TASK_REQUIRES_STAGE_LOOP`/`TASK_REQUIRES_PLAN_APPROVAL` 阻断；内部 Task 通过 `sddActive`/`hostTaskDepth` 放行，reviewer/oracle/evidence-auditor 有只读角色文件校验。
  - `fresh-reviewer`/review schema 拒绝 reuse、非 fresh、schema mismatch、cleanup unknown、非法 JSON、pass+high/critical 矛盾、quality fail；host review action 在生产无 `deps.review` 时走真实 Task exact ref（无自报 review port）。
  - create 先 `store.start` 写 durable run，再写 `scope-baseline.json`/`activation-intent.json`，之后才 `openOwner`/`openWorkspace`（C-08 顺序已核对）。
  - finalize receipt 对 forged/corrupt/不匹配 `delivery-report` 拒绝（`tests/unit/finalize.test.ts:28-41`）；正常路径 `BEGIN_FINALIZE`→`finalizeManaged`→`FINALIZE_COMPLETE` 存在。
  - 候选 `675a641` 的 H7-02 packed `a23-pack/result.json`：standard/complex `completed`，tarball/bundle/candidate binding 匹配 `acddcfa…`/`848d36…`/`675a641…`；packed probe `sourceDirty=false`（evidence commit `3c5929a`，产品源码未变）。
  - H7-02 `d2-feature`/`d2-complex`/`d2-bug` 结果为 completed，binding 指向 `675a641`；`d2-complex` 事件包含 Spec/Plan 主审+独立审查、两个串行 Task 及 final review 的 exact refs；`managed-writing` completed 且有 integration check evidence。
  - `hc-gate-negatives/result.json`（Gate package）覆盖 lease/recover/stale token/wrong token/reload persist；`hc-host` 覆盖 guard、parallel siblings、user/tool bash Gate、session reload/session-new/session-clone；`hc05-check-runner` 覆盖五语言、Red 报告契约、skip/stale/compile/cleanup；`hc02-controls` 覆盖 cancel/steer/reuse/follow-up/old token/owner close；`gate-activity-evidence.json` 绑定 gate `bb4af819` 的 140/140 tests。

- **缺陷台账复核（与 `defects.md` 对照）**
  - **可确认关闭/正向成立**：C-01（正向证据链，但信任边界另见 AS-04/AS-07）、C-02（产品入口基本移除，残留见 AS-12）、C-05（Red 报告/负测）、C-08（durable 顺序）、C-09 的 manifest 替换摘要负测、C-12（packed 探针绑定）、C-13（真实模型 Feature/Bug/Complex 证据存在）。
  - **不能关闭（有实质 P0/P1）**：C-03/C-10（finalize 恢复与回执，AS-05/AS-07）、C-04（审批内容/依赖，AS-08）、C-06/C-07（review/snapshot 绑定、写入口与 scope，AS-01/02/03/04/07）、C-14（产品层 lease/busy/旧 token/崩溃负测缺失，AS-02/04/05/07/10）、C-15（writing pre-scope run_check/假 claim，AS-03）。
  - **未在本范围确认**：C-11（validator 证据分母/候选聚合，本报告未重跑 validator；`expected-evidence.json` 中 H7-03/A32/V24 仍为 `NOT_RUN` 属审查前状态）；C-16/C-17 仍为 `open` P2，`defects.md` 未见批准延期记录。

结论：候选在正常 packed 正向上已能跑通，但 AS-01/AS-02/AS-03 存在可被模型触发的越权写/审批前副作用，AS-04~AS-10 存在恢复、绑定、预算和 Gate 生命周期缺口；四路独立复审前不得判定 P0/P1 已关闭，当前候选不满足 H7-03 candidate / §11.11 收敛退出条件。