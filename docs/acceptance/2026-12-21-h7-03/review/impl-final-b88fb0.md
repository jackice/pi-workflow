# H7-03 实现/正确性独立复审报告（最终候选 b88fb0f，implementation 角色）

复审基线：`git diff fd1e9e..b88fb0f`（产品源码集中在 `1c9a846`，`c8185f7` 的 host reviewer 角色/模型，`b88fb0f` 仅 probes/scripts），并核对候选后 `b88fb0f..HEAD` 无 `src/`、`index.ts`、`tests/` 变更；仓库工作树未改动（`git status` 干净）。只读审查，未修改仓库、未运行付费模型、未运行仓库测试套件；结论均基于源码路径核对与在 `/tmp` 临时目录中针对仓库源码的只读探针（不写仓库）。

## 结论：NOT_READY

`1c9a846` 对上轮 R-IMPL-12/13/14/15/16/17 的修复方向基本成立（逐项见下），但引入了一个新的 Complex 流程阻断缺陷（R-IMPL-18），且本轮修复提交未新增任何测试（R-IMPL-19），上轮关闭条件明确要求的正/负测未落实，其中"任务替换后重新批准"路径实际仍不可用。

## 发现

### R-IMPL-18 — P1 — 变更后的 check-manifest 重新批准后，旧已批准记录污染 G2，Complex 流程在 plan-approval 出口被永久阻断

- file_path: `src/integrations/host.ts`
- line_start: 1298，line_end: 1306
- priority: 1，confidence: 0.9
- title: 使变更后的 check-manifest 重新批准不再被旧已批准记录阻断 G2
- body: `submit_tasks` 新增的失效循环只调用 `invalidate` 处理 `status === 'pending'` 且 `targetDigest !== manifestDigest` 的 check-manifest 记录（1300-1304），已批准（`approved`）的旧 check-manifest 记录在任务/manifest 变更后仍保持 `approved`；同时 `advance` 的 check-manifest 分支（1991-2002）在依赖批准导致 manifest 摘要变化时只请求新 pending，不清理旧的 pending/approved 记录。`production-evidence.ts:180` 本轮移除了 `record.revision === run.revision` 过滤，改为返回 ApprovalStore 中全部 `approved` 记录；`ApprovalStore.list` 按随机 UUID 文件名排序，而 `gates.ts:174-176` 的 `approvalDigest` 使用 `.find()` 取第一条 check-manifest 批准，`G2`（`gates.ts:281-283`）再与当前 `checkManifestDigest` 比较。因此只要同一 run 内存在两个不同摘要的已批准 check-manifest 记录（例如 plan 阶段 `submit_tasks` 提交任务 T1 → 批准 manifest M1 → 修改任务 T2 → 批准 manifest M2，再 `advance` 经过 plan-approval 出口触发 G2），若旧记录 M1 在 UUID 排序中靠前，G2 返回 `CHECK_MANIFEST_DIGEST_MISMATCH` 并把 run 置为 blocked；`resume` 后重试仍命中同一条旧记录，该 run 无法自行恢复（需重新提交 spec/plan 使全部 check-manifest 记录失效并重新批准）。只读探针在 feature-complex + enforceProductionGates 下复现：6 次运行中 3 次在 `advance×3` 后 `status=blocked, blockReason=G2:fail:CHECK_MANIFEST_DIGEST_MISMATCH`，其余 3 次因新记录 UUID 排在前而通过，证明失败与排序相关且可重复。此外，若 `submit_tasks` 在 plan 批准前提交（此时 manifest 依赖不含 plan），plan 批准后 manifest 摘要变化，`advance` 请求新 pending 时不会失效旧 pending，`/workflow approve` 的 `eligible` 也按 UUID 顺序在多个 pending 中挑选，可能批准过期的 manifest 内容并进一步产生上述双 approved 记录。这违反 §8.2/§9.2 与 R-IMPL-13 关闭条件"任务替换后重新批准"及 G2 对当前 manifest 摘要的绑定。
- 关闭条件：在 `submit_tasks` 与 `advance` 的 check-manifest 校验点，对 `targetDigest !== manifestDigest` 的 check-manifest 记录同时失效 `pending` 与 `approved`（并同步清理 `state.approvals` 中同 kind 的旧摘要）；或让 G2 按 `checkManifestDigest` 匹配批准记录（`approvals.some(kind==='check-manifest' && targetDigest===context.checkManifestDigest)`）而非取 `.find()` 首条；补"任务替换后重新批准 manifest 通过 G2"的正测与"旧批准不得污染 G2 / 过期 pending 不可被 approve"的负测。

### R-IMPL-19 — P2 — 修复提交未新增任何测试，R-IMPL-12..17 关闭条件要求的正/负测缺失（交接包"新增/既有 269 tests"表述不实）

- file_path: `src/evidence/scope.ts`
- line_start: 52，line_end: 56
- priority: 2，confidence: 0.92
- title: 为 R-IMPL-12..17 修复补齐关闭条件要求的回归测试
- body: `git diff fd1e9e b88fb0f -- tests/` 为空，`git show --stat 1c9a846` 仅 7 个 `src/` 文件（79+/28-），`c8185f7`/`b88fb0f` 也未触及 `tests/`；现有测试数仍为 269（与 fd1e9e 相同），而 `closure-matrix.md`/`review-handoff.md` 称"新增/既有 269 tests"。逐项核对缺失：R-IMPL-12 关闭条件要求 `annotate:'auto'` 下 Complex spec→plan 跨 revision 提交/批准正测及替换 spec 后重批负测（无）；R-IMPL-13 要求 `submit_tasks→advance→approve→进入 task-loop` 正测与任务替换后重批正负测（`convergence.test.ts` 的 tamper 场景在 implement 阶段、只恢复任务且从未批准变更后的 manifest，也未在重批后评估 G2，正是 R-IMPL-18 未被发现的原因）；R-IMPL-14 要求 reload 后 G1/G2/G5 正测与被替换内容负测（仅 H2-06 scope 与 H7-05 runtime 的 reload 测试，无复杂审批恢复测试）；R-IMPL-15 要求通配 scope 不得自动批准（`host.test.ts:1138` 只测 `calc.js` 与 disabled/错误 root，无 `src/**`、`src/*`、`src/a?.js` 负测）；R-IMPL-16 要求配置 command plan spec 时 writing 检查 binding 完整（`packed-plan.test.ts` 未断言 `record.generation` 透传，host writing 测试均走 `deps.gate` 而非 `deps.plan.gate`）；R-IMPL-17 要求 review 后已有 untracked 文件内容漂移负测（`convergence.test.ts:188` 只是新增 `external-writer.txt`，未改已有 untracked 内容，旧实现也会因 `statusZ` 变化而阻断）；C-16 的 `sdd-host` evidence 新字段无任何测试断言（`host-sdd.test.ts` 只断言 `status=completed`）。影响：这些修复无回归保护，且已存在一条实际不可用路径（R-IMPL-18），不满足关闭条件与 §12.8 复审要求。
- 关闭条件：补充上述各场景的最小正/负测（host 级或 gate 级，确定性、不依赖随机 UUID 排序），并在候选上重跑测试与受影响证据。

## 上轮 R-IMPL-12..17 关闭核对

- R-IMPL-12（P1，审批依赖跨 revision）：**关闭（修复成立）**。`currentDependencyMap`（`host.ts:464-471`）不再按 `record.revision === run.revision` 过滤，按 `decidedAt` 取最新已批准；`submit_artifact` 在 1452-1462 用当前已批准摘要校验 `providedDeps`，并为 plan 自动绑定 `knownDeps.spec`，native 路径（1484-1489）也记录 `dependencyDigests`（同时关闭 R-SEC-14）。新 spec 提交失效 spec/plan/check-manifest，新 plan 提交失效 plan/check-manifest（1435-1441）。只读探针 `annotate:'auto'` + feature-complex：spec 在 revision 9 经 Annotate 批准，`advance×3` 后（revision 15）提交 plan 带 `dependencyDigests:{spec}`，返回 `review_requested`，Annotate ready+decision 返回 `accepted`（未触发 `ANNOTATE_DEPENDENCY_STALE`），随后 `submit_tasks` → approve → advance 到达 implement。
- R-IMPL-13（P1，check-manifest 跨阶段批准）：**部分关闭**。`/workflow approve` 不再校验 `record.revision === run.revision`（1128-1140），`submit_tasks` 在更新 revision 后创建 pending，`advance` 的 `abandonHandoff` 不再使待批记录过期。只读探针：plan 阶段 `submit_tasks` → `advance×3` 得 `G2:fail:CHECK_MANIFEST_APPROVAL_MISSING`（blocked）→ `/workflow approve` 成功批准（无 `APPROVAL_REVISION_STALE`）→ `resume` + `advance` 到达 implement 且 G2 通过。但"任务替换后重新批准"路径被 R-IMPL-18 阻断，故 R-IMPL-13 关闭条件未完全满足。
- R-IMPL-14（P1，reload 后批准保留）：**关闭（修复成立）**。`restoreRun`（`host.ts:604`）与 `production-evidence.ts:180` 均改为保留全部 `approved` 记录（不再按 revision 过滤）。只读探针：spec 经 Annotate 批准后模拟 `session_shutdown(reason:'reload')` + 新 host `session_start`，恢复后 `state.approvals` 含 spec 与 scope，`advance×3` 通过 G1 到达 plan（此前 fd1e9e 会 `G1:blocked:SPEC_APPROVAL_MISSING`）。观察（非本轮引入）：restore 未重建 `state.annotate`，reload 后审批回退到 native `/workflow approve`，属既有行为。
- R-IMPL-15（P2，autoInline 通配拒绝）：**关闭（修复成立）**。`host.ts:1355-1356` 改为 `!/[?*[]/u.test(entry)`（Node 验证该正则在 `/u` 下合法并匹配 `?`、`*`、`[`）。只读探针（bug-fix-simple + autoInline 受信 root）：`['src/**']`、`['src/*']`、`['src/a?.js']`、`['src/[ab].js']` 均返回 `approval_pending`；`['calc.js']` 返回 `scope_authorized` / `mode:auto-inline`。`normalizeScopePath` 会先归一化 `\` 与 `./`，未发现绕过通配限制的路径（`./` 归一化为空串只会得到空授权、不产生写权限）。
- R-IMPL-16（P2，plan lease generation）：**关闭（修复成立）**。`packed-plan.ts:95-107` 的 `tryAcquire` 透传 `record.generation`（含丢 ACK 的 query 恢复分支），`PlanLeasePort` 类型（`runner.ts:27-30`）同步扩展；`executeHostCheck`（`host.ts:149-170`）→ `managed-check.ts:96` 将 `leaseGeneration` 写入 binding，满足 `gates.releaseConfirmed`/`accessBindingComplete`。只读探针：构造 gate 回复 `record.generation=7`，`createPackedPlanPorts(...).gate.tryAcquire` 返回 `record:{generation:7}`；`GateGrant`（`gate.ts:32`）确实包含 `record: GateLease` 与 `generation`。
- R-IMPL-17（P2，untracked 内容进入 digest）：**关闭（修复成立）**。`scope.ts:17-31,52-56` 将 `status --porcelain=v1 -z --untracked-files=all` 中 `??` 条目按路径排序后逐个 sha256 纳入 digest；`captureGitBaseline` 被 coding-loop 的 `workspaceBefore/After`、final review 复验（`coding-loop.ts:471-482,551-555`）、host snapshot/final review 绑定（`host.ts:2215-2239`）与 production-evidence（`production-evidence.ts:160-166`）共同消费。只读探针：仅修改已存在 untracked 文件内容（`statusZ` 不变）前后 digest 不同。
- sdd-host evidence（C-16）：**代码修复成立，但未被生产入口/测试覆盖**。`sdd-host.ts:184-199` 在 red/green 中补充 `report`、`definition`（来自 `config.checks[checkId]`），并补 `regression`/`regressions`，字段与 `CheckRunEvidence` 类型一致；但 `runSddFromConfig` 在当前 host 中已无调用方（`sdd_run` 已退役为 `REQUEST_HANDOFF`，仅 import 类型），`host-sdd.test.ts` 也未断言这些字段，属无回归保护的代码层修复（已并入 R-IMPL-19）。

## 其他核对与回归检查

- R-SEC-13/R-SEC-14 修复成立：依赖摘要不再按 revision 过滤；spec/plan 变更使 plan/check-manifest 失效；native 路径记录 `dependencyDigests` 且 `/workflow approve` 校验 `staleDependencies`（`host.ts:1142-1143`）。
- 生产入口路径：`index.ts` 保持单一执行链（`enforceProductionGates:true`、真实 `createProductionEvidence`、`gate`/`runtime`/`plan` 端口，`annotate` 默认 `auto`，`plan` 由 `PI_WORKFLOW_PLAN_SPEC` 注入）；本轮补丁未新增执行旁路。`c8185f7` 的 `reviewer-primary`/`reviewer-independent` 已加入只读 agent 白名单，`reviewAgentForRole` 在缺少特定定义时回退 `reviewer`，不影响现有生产配置。
- 已批准延期项（`approved-deferrals.md`：R-SEC-08/09、C-17 HC09、R-EV-07/08、R-SPEC-08/12）均为 P2/环境项，未发现本轮补丁引入新的 P0/P1 除 R-IMPL-18 外的问题；R-IMPL-18 属未获批的 P1 功能阻断，不得延期。

## Verdict

- overall_correctness: incorrect
- explanation: `1c9a846` 已修复 R-IMPL-12/14/15/16/17 并使 check-manifest 单次跨阶段批准可用，但移除了批准记录的 revision 过滤后，变更 manifest 重新批准会留下旧 `approved` check-manifest 记录并污染 G2（R-IMPL-18，探针复现 blocked），同时修复提交未补任何关闭条件要求的测试（R-IMPL-19）。候选 b88fb0f 需修复 R-IMPL-18、补齐回归测试并重跑受影响证据后重新复审。
- confidence: 0.9