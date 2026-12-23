# H7-03 架构/安全独立复审报告（最终候选 `fd1e9ea`）

## 结论

**verdict: NOT_READY**

上一轮（候选 64d757f）的 **P0 R-SEC-01** 与 **P1 R-SEC-02/03/04/06/07/10/12** 的关闭证据在候选 `fd1e9ea` 上基本成立（已逐条核对代码路径）；但 **R-SEC-05 的关闭条件未完全满足**（审批依赖绑定在生产路径上实际恒为空，见 R-SEC-13），并且上一轮登记的 **P2 R-SEC-08/09 未修复且无批准延期**（C-16/C-17 亦仍 open，checklist 声明"已批准延期项：无"）。按 §12.8"无未解决 P0/P1；每个延期项得到批准"与 §11.11"生产闭环无已知未关闭 P0/P1；不得有未批准 P2 残留"的退出要求，不能签发 READY。

---

## 一、P0/P1 关闭复核（security 视角）

| 上一轮 ID | 级别 | 本轮核对结论 | 证据位置 |
|---|---|---|---|
| R-SEC-01 scope 批准后覆写 | P0 | **已关闭**。`submit_scope` 在 `scopeAuthorized===true` 或 ApprovalStore 存在 approved scope 时返回 `SCOPE_ALREADY_AUTHORIZED`；提交前 `invalidateApprovalKind('scope')`；负测 `tests/unit/host.test.ts:1034`。 | `src/integrations/host.ts:1288-1341` |
| R-SEC-02 paused/blocked 重入 | P1 | **已关闭**。reducer 拒绝 paused/blocked/reconcile/interrupted/finalizing 的 `CONSUME_HANDOFF`/`COMPLETE`；host `onAgentSettled` 非活动状态早退；task-loop 每个 effect 前 `ensureActive()`（`isActive: current()?.status==='running'`）。 | `src/core/reducer.ts:276-289,329-333`；`src/integrations/host.ts:1883`；`src/integrations/coding-loop.ts:329-331,391-472` |
| R-SEC-03 CheckAccessBinding/Gate 校验 | P1 | **已关闭**。`releaseConfirmed` 强制 leaseRef/requestId/ownerRef/checkExecutionId/authorizationRef/executionIdentityDigest/controllerGeneration/leaseGeneration/canonicalRoot/cwd/operationIds/claimReceipt 及 mode/workspace 约束；host `accessBindingComplete` 在 coding 收尾对全部检查强制；对账用原 `operationIds.release`。 | `src/core/gates.ts:114-148`；`src/integrations/host.ts:205-223,2140-2141,682-684` |
| R-SEC-04 reviewer 独立性/新鲜度 | P1 | **已关闭**。host `review` 要求 `outcome.state==='succeeded'`、拒绝 `reusedFrom/reuseKey`、拒绝已出现 attempt、校验 cleanup/schema、持 Gate lease 且释放失败即拒；primary/independent 不可同 Attempt。coding-loop `freshReview` 校验 state/seen 集合。 | `src/integrations/host.ts:1455-1544`；`src/integrations/coding-loop.ts:117-184` |
| R-SEC-05 审批依赖/失效 | P1 | **部分关闭**。invalidate/expire、`/workflow approve` revision/dependency 校验、check-manifest 按 revision 计算均已加入；但生产路径下依赖摘要恒为空，见 **R-SEC-13**。 | `src/evidence/approval.ts:168-175`；`src/integrations/host.ts:446-462,1105-1136,1274-1285,1954-1966,2100-2106` |
| R-SEC-06 autoInline 预授权 | P1 | **已关闭（结构上）**。仅从 `<agentDir>/workflows/settings.json` 读取并 canonicalize roots；仅 simple + `bug-fix-*` + task-loop `inline` + 非通配相对路径 + canonicalRoot 位于受信 root 内时由程序自动批准并记录 `source:'auto-inline'`；未提交 scope 仍要求批准；负测在 `tests/unit/host.test.ts:1138-1167`。 | `index.ts:63-79`；`src/integrations/host.ts:1326-1339` |
| R-SEC-07 task-loop intent 崩溃恢复 | P1 | **已关闭**。restore 检测 intent 置 reconcileRequired；`onAgentSettled` 遇 intent 保留 pendingHandoff 并 BLOCK；`/workflow reconcile` 校验 run/request 绑定、pending check、Gate query、workspace leftover 后才清除 intent，全部清洁才清。 | `src/integrations/host.ts:577,964-1021,1905-1917` |
| R-SEC-10 候选/源码一致 | P1 | **已关闭**。最终候选从 `fd1e9ea` 干净树重建（sourceDirty=false，fixtures=114）；`validate.ts` 与候选包一致（`workflowLoaded !== true` 拦截）。 | `docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`；`src/release/validate.ts:269` |
| R-SEC-11 review package 绑定 | P2 | **已关闭**。verify 校验 filesDigest/statusDigest/diff.patch/checks.json/acceptance.md 与 manifest。 | `src/evidence/review-package.ts:154-197` |
| R-SEC-12 owner close 回执 | P2 | **已关闭**。host 两处 closeOwner 校验 `state/ownerRef/generation`。 | `src/integrations/host.ts:629-635,2245-2251` |

生产单一执行链：`index.ts` 构造真实 `createProductionEvidence`、`enforceProductionGates:true`、`gate`/`runtime`/`plan` ports；`sdd_prepare`/`sdd_run` 已退役为 `REQUEST_HANDOFF`；`sdd-host.ts`/`e2e.ts` 不在生产入口注册。此部分成立。

---

## 二、发现（稳定 ID）

### R-SEC-13 — P1：check-manifest 依赖摘要按"当前 revision"过滤，实际恒为空，替换 spec/plan 后无需重新批准 manifest

- **严重度**：P1（R-SEC-05 关闭条件未满足，C-09 部分未关闭）
- **文件:行**：`src/integrations/host.ts:446-454`（`currentDependencyMap` 按 `record.revision === revision` 过滤）、`src/integrations/host.ts:1274-1285`（`submit_tasks` 在 `SET_TASKS` 之后用 `updated.revision` 计算）、`src/integrations/host.ts:1954-1966`、`src/integrations/host.ts:2100-2106`；`src/core/reducer.ts:144-146,204-214,302-307,263-275,276-290`（`REQUEST_HANDOFF`/`CONSUME_HANDOFF`/`SET_TASKS`/`DISPATCH`/`BIND_RECEIPT`/`SETTLE` 均递增 revision）
- **证据**：`currentDependencyMap` 只取 `record.revision === revision` 的已批准记录。复杂 coding 流中 spec/plan/scope 的批准记录 revision 为批准当时的 R；随后任何事件都会把 `run.revision` 推进（`submit_tasks` 的 `SET_TASKS` 自身把 revision 推到 R+1，`advance` 的 `REQUEST_HANDOFF` 再推、`review` 的 `DISPATCH/BIND_RECEIPT/SETTLE` 每次 +1）。因此在 `submit_tasks`、`onAgentSettled` 复杂分支、G2 门禁评估三处调用 `currentDependencyMap` 时，均取不到先前的 spec/plan/scope 批准，`dependencyDigests` 恒为 `{}`，`codingManifestDigest` 的 manifest 摘要不绑定任何批准 digest。结果：在 check-manifest 获批后替换 spec 或 plan 产物（新 digest、重新 review 并由用户批准），`checkManifestDigest` 与旧批准记录 `targetDigest` 仍相等，G2 的 `CHECK_MANIFEST_DIGEST_MISMATCH` 不触发，manifest 无需重新批准；违反 §8.2"Spec 变撤销 Plan/相关证据，Plan/范围/check 变化重新批准对应依赖"、§9.2 check-manifest 依赖绑定，以及 R-SEC-05 关闭条件"check-manifest 依赖按当前最新 spec/plan/scope 摘要确定性计算，替换后必须重新批准"。
- **违反合同/验收**：§8.2 审批依赖失效；§9.2/§11.11；C-09、R-SEC-05；A22/HC04。
- **关闭条件**：依赖摘要不得按"当前 revision 相等"过滤；应按当前 run 的最新有效（未失效、与当前产物/批准内容一致）spec/plan/scope 批准摘要确定性计算，并在 G2 校验 manifest 批准 digest 与当前依赖重算结果一致；补"manifest 批准后替换 spec/plan → G2 必须要求重新批准 manifest"负测。

### R-SEC-08 — P2（上轮遗留，未修复）：`autoBugFix` 分支仍在产品 bundle；非 coding `COMPLETE` 绕过 finalizing 收尾

- **严重度**：P2（上轮评级，未关闭，无批准延期）
- **文件:行**：`src/integrations/host.ts:1739-1748`（`deps.autoBugFix` 分支可 `apply COMPLETE` coding run）、`src/integrations/host.ts:2356`（writing/plan 直接 `apply COMPLETE`，不经过 `finalizing`/retain/owner close receipt）；`bundle/index.js` 含 `autoBugFix` 字符串（`grep -c` = 3）
- **证据**：§11.11 明确"正式产品包不注册独立的 dev/test/e2e/autoBugFix 执行分支"，并要求最终交付经 `finalizing→receipt→completed`。生产 `index.ts` 当前未注入 `autoBugFix`，故为残留旁路/协议缺口而非可直接触发路径，维持 P2；但缺陷台账未登记该 P2 的修复或批准延期。
- **违反合同/验收**：§11.11；A11/A12/A34；C-02/C-03 关闭条件的残留。
- **关闭条件**：从 host/bundle 移除或隔离 `autoBugFix` 分支；writing/plan 完成统一走 G5→`BEGIN_FINALIZE`→持久 report/retain/owner close receipt→`FINALIZE_COMPLETE`（或显式 N/A receipt）；补不可达/非 coding 完成负测；或在延期表登记实际影响并经授权人批准。

### R-SEC-09 — P2（上轮遗留，未修复）：package 构建无 Gate lease；最终校验/BEGIN_FINALIZE 与 finalize lease 之间存在窗口

- **严重度**：P2（未关闭，无批准延期）
- **文件:行**：`src/integrations/coding-loop.ts:397-404`（`packageFor` 只持 read claim，无 Gate lease）、`src/integrations/host.ts:2224-2235`（`BEGIN_FINALIZE` 后才 `tryAcquire` finalLease；此前的 inspect/drift/review-package 校验均在 lease 外）
- **证据**：`packageFor` 仍为 `withReadClaim` 单独构建 review package；host 完成路径在获取 `finalLease` 前已完成 `inspectWorkspace`、snapshot 漂移、final review package 校验并 `BEGIN_FINALIZE`。§8.5 要求冻结/检查/审查/最终收尾持 lease 直到证据 durably 落盘。
- **违反合同/验收**：§8.5；A11/A16；AS-04 关闭条件的残留。
- **关闭条件**：package 构建、最终 Gate 评估/drift 复核、`BEGIN_FINALIZE` 及证据落盘全过程持同一连续 Gate lease（及适用 claim），按序释放；busy 时保留 pending handoff；补窗口内并发 Gate 活动/变更负测；或登记并经批准延期。

### R-SEC-14 — P2（上轮 R-SEC-05 的次生缺口）：native 审批路径不记录/校验 `dependencyDigests`，spec→plan 依赖未绑定

- **严重度**：P2
- **文件:行**：`src/integrations/host.ts:1417-1452`（`dependencyDigests` 校验仅在 `state.annotate !== undefined && pi.events !== undefined` 分支内；native 分支 `request({... dependencyDigests: {}})`）
- **证据**：当 `deps.annotate` 为 false/undefined（例如 `PI_WORKFLOW_ANNOTATE=off`，H7-02 真实模型探针即如此）或 `deps.annotate==='auto'` 走 native confirm 时，`submit_artifact` 对 plan 写入的 approval 记录 `dependencyDigests` 恒为 `{}`，不绑定当前 spec 摘要；`/workflow approve` 的 staleDependencies 校验因此为空。§8.2 要求审批绑定依赖摘要并在 Spec 变更时撤销 Plan。虽 spec 变更后 G1/G2 仍分别要求新 spec/plan 审批（用户仍需批准），但旧 plan 批准不会因 spec 变化而失效。
- **违反合同/验收**：§8.2；R-SEC-05 关闭条件"审批内容摘要与依赖"。
- **关闭条件**：native 与 Annotate 路径统一由 host 计算并记录当前最新依赖摘要（spec/plan/scope），替换 spec 时使依赖它的 plan 批准失效；补 native 路径负测；或登记并经批准延期。

---

## 三、遗留 P2 与总体判定说明

- `defects.md` 中 C-16/C-17 仍为 open（P2），`review-checklist.md` 明确"已批准延期项：无"；按 §12.8，未批准的 P2 不能进入延期表，仍应处理。
- 上一轮 P0 R-SEC-01 与 P1 R-SEC-02/03/04/06/07/10/12 的关闭证据成立；R-SEC-05 因 R-SEC-13 未完全关闭。
- 因此：**P0=0（R-SEC-01 已关闭）；P1=1（R-SEC-13，属 R-SEC-05 未关闭部分）；P2 遗留 4 项（R-SEC-08/09/14 及台账 C-16/C-17）且无批准延期。**

**verdict: NOT_READY**。关闭条件：修复 R-SEC-13 并补替换 spec/plan 后 manifest 重批负测；处理或经授权批准延期 R-SEC-08/09/14 与 C-16/C-17；在重新冻结的候选上重跑受影响证据与四路独立复审。

**confidence: 0.86**