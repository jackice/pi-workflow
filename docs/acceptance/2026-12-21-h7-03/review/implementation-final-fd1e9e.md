H7-03 实现/正确性独立复审报告（最终候选 fd1e9ea，implementation 角色）

复审范围：`index.ts`、`src/integrations/host.ts`、`src/integrations/coding-loop.ts`、`src/integrations/production-evidence.ts`、`src/execution/managed-check.ts`、`src/execution/review-port.ts`、`src/core/reducer.ts`、`src/core/gates.ts`、`src/evidence/*`、`src/execution/serial-sdd.ts`、`src/execution/finalize.ts`、`src/integrations/runtime-ports.ts`、`src/integrations/annotate.ts`、`src/plan/runner.ts` 与 `tests/unit` 相关负测；以 `git diff 64d757f..fd1e9ea` 为本次补丁基线（`fd1e9ea..HEAD` 无源码变更）。只读审查，未修改仓库（`git status` 干净），未调用付费模型。

结论：NOT_READY

发现：

R-IMPL-12 — P1 — 审批依赖按 run.revision 过滤导致生产默认（annotate:auto）Complex 计划无法提交
文件:行：`src/integrations/host.ts:1421-1424`（`currentDependencyMap` 定义 `:446-455`）、`src/integrations/annotate.ts:88-90`
证据：只读探针在 `feature-complex` + `annotate:'auto'`（生产 `index.ts` 默认）下执行真实流程：spec 在 revision 9 完成 primary/independent review 并经 Annotate 批准；推进到 plan 阶段后 run.revision 已变为 15。此时 `submit_artifact kind=plan` 带 `data.dependencyDigests={spec: specDigest}` 返回 `APPROVAL_DEPENDENCY_STALE:spec`（`knownDeps` 仅取 `record.revision === run.revision` 的批准，spec 批准记录保留授予时 revision 9）；不带依赖则 `annotate.begin` 抛出未捕获的 `AnnotateError: ANNOTATE_DEPENDENCY_MISSING`（plan 强制要求 spec digest）。既有 H4-03 测试通过是因为测试手工把 spec 批准建在当前 revision 上；所有 packed 探针均设置 `PI_WORKFLOW_ANNOTATE=off`，未覆盖该生产默认路径。run.revision 每次 reducer 事件（REQUEST_HANDOFF/CONSUME_HANDOFF/SET_TASKS 等）递增，正常阶段推进必然使旧批准与当前 revision 不相等，因此依赖校验与 `check-manifest` 依赖绑定（`submit_tasks`/task-loop/`G2` 的 `dependencyDigests` 恒为 `{}`）实际失效，且 Complex 计划审批不可达。
违反合同/验收：§11.11 步骤2/3/4（正常入口可走通 Complex 两 Task，G1/G2 由同一 reducer 判定）；§8.2 审批依赖摘要；R-SEC-05 关闭条件（依赖按当前批准确定性计算、替换后重新批准）；A22/A24/V24。
关闭条件：依赖解析不得以 `record.revision === run.revision` 过滤（run.revision 是事件计数器，不是内容 revision）；改为按最新已批准记录解析 spec/plan/scope 的 targetDigest，并以显式失效（新 scope/spec/plan 提交时 `invalidateApprovalKind`）与 digest 比对判定过期；补 `annotate:'auto'` 下 Complex spec→plan 提交/批准的正测与替换 spec 后需重新批准的负测。

R-IMPL-13 — P1 — check-manifest 审批在 revision 递增后永久不可批准（Complex 流程死锁）
文件:行：`src/integrations/host.ts:1110-1125`、`:1280-1284`、`:1957-1964`
证据：只读探针：Complex run 在 `submit_tasks` 时（revision 4）创建 pending `check-manifest`，随后 `advance`（REQUEST_HANDOFF，revision 5）；用户执行 `/workflow approve` 得到 `APPROVAL_REVISION_STALE`（record.revision 4 ≠ run.revision 5）。`submit_tasks` 返回 `{status:'tasks_recorded'}`，无 `approval_pending` 信号，模型会继续 `advance`；`submit_tasks` 与 task-loop 分支都以“任意同 digest pending 存在”抑制新请求（不比较 revision）；task-loop 分支请求后立即 `abandonHandoff()`，而 reducer 的 `ABANDON_HANDOFF` 执行 `nextRevision(run)`，使刚请求的记录当场过期（`:1958-1962`）。`/workflow approve` 的 `eligible` 回退 `pending[pending.length-1]` 也只会在过期记录上抛 `APPROVAL_REVISION_STALE`（`:1111,1123`）。同一机制使 task-loop 请求的 plan 审批（standard risk 在 advance 先于批准时）也不可批准。结果：Complex 流程在 check-manifest 处卡死，通知 `CHECK_MANIFEST_APPROVAL_REQUIRED` 后用户无法完成批准。
违反合同/验收：§11.11 步骤3/4（Complex 路径必须可完成）；§8.2 expected revision/依赖失效；A11/A22；实现重点“check-manifest 依赖失效/状态机重入”。
关闭条件：新 revision/任务变更时使同 digest 的 stale pending 过期（`ApprovalStore.invalidate`）并在当前 revision 重新 request；或批准校验绑定 targetDigest/dependencyDigests 而非 `record.revision === run.revision` 等值；`abandonHandoff` 不应在创建审批后使其失效；补 submit_tasks→advance→approve→进入 task-loop 及任务替换后重新批准的正负测。

R-IMPL-14 — P1 — reload 后丢失早先 revision 的已批准记录，Complex G1/G2/G5 阻断且无法经 /workflow approve 恢复
文件:行：`src/integrations/host.ts:583`、`src/integrations/production-evidence.ts:180`
证据：只读探针：Complex run 在 spec 批准（revision 9）并推进到 `spec-approval`（revision 13）后模拟 reload（`session_shutdown reason=reload` + 新 host `session_start`）；restore 后 `state.approvals=[]`（`record.revision === run.revision` 过滤掉 revision 9 的 spec 批准）；执行 `advance` 得到 `blocked: G1:blocked:SPEC_APPROVAL_MISSING`。该批准记录状态为 approved 而非 pending，`/workflow approve` 无法重新决定；恢复只能靠模型重交同一 artifact 触发重新审批。`production-evidence.ts:180` 的同一过滤在 G1/G2/G5 消费持久批准时同样丢弃旧 revision 批准（Complex writing reload 后 G5 会 `DELIVERABLE_NOT_APPROVED`）。
违反合同/验收：§7.3/A16/H6（reload/resume 恢复）；§11.11 生产单一状态推进；A11/A22。
关闭条件：restore 与 production evidence 不得按 `run.revision` 过滤已批准记录；批准有效性由目标 digest/依赖 digest 与显式失效（新提交时 invalidate）决定；补 reload 后 G1/G2/G5 通过的正测及未批准/被替换内容的负测。

R-IMPL-15 — P2 — autoInline 自动批准接受通配 scope 路径
文件:行：`src/integrations/host.ts:1330-1332`
证据：只读探针：`autoInline {enabled:true, roots:[root]}`、`bug-fix-standard`、`autoPlaybook:true`、`start --risk simple` 下 `submit_scope paths:['src/**']` 返回 `scope_authorized, mode: auto-inline`（无需用户确认）。`autoInlineEligible` 仅排除 `'**'` 与 `'.'`，允许 `src/**`、`src/*` 等通配；`scopePathAllowed` 会把 `src/**` 解释为整棵子树写权限。defects.md 第三轮与 handoff 均声明 autoInline 仅在“显式结构化/非通配相对路径 scope”时程序自动批准。
违反合同/验收：§5.2 autoInline 严格受控范围；R-SEC-06 关闭条件；A11/V11。
关闭条件：autoInline 资格拒绝含 `*`/`?`/`[` 等通配模式（仅允许显式相对文件路径），或要求用户批准通配范围；补通配 scope 不得自动批准、显式文件路径可自动批准的负/正测。

R-IMPL-16 — P2 — 配置 command plan spec 时 writing 检查因缺少 leaseGeneration 被 Gate 拒绝
文件:行：`src/core/gates.ts:125`、`src/integrations/host.ts:149`（另 `:215`）；根因 `src/integrations/packed-plan.ts:136-142`（既有 `PlanLeasePort.tryAcquire` 未透传 `record`）
证据：只读探针：在 `deps.plan` 存在（生产 `PI_WORKFLOW_PLAN_SPEC` 指向存在文件时 `index.ts` 注入）下运行 Complex writing 流程；`executeHostCheck` 使用 `deps.plan?.gate ?? deps.gate`，`PlanLeasePort.tryAcquire` 仅返回 `{granted, leaseId, token}`，`host.ts:149` 读不到 `grant.record.generation`，持久 `accessBinding.leaseGeneration` 为 `undefined`；`gates.releaseConfirmed`（`:125`）与 `accessBindingComplete`（`:215`）要求 `Number.isInteger(leaseGeneration)`，导致 `G5:blocked:INTEGRATION_NOT_PASSED`（writing complete 也会 `CHECK_ACCESS_BINDING_INCOMPLETE`），持久记录自身却写着 `releaseConfirmed:true`。
违反合同/验收：§9.2 CheckAccessBinding 完整字段与单一受管检查路径；§11.11 writing 完成路径；A11/A16。
关闭条件：统一 check 的 Gate lease 来源或让 `PlanLeasePort.tryAcquire` 透传 `record.generation`；确保配置 command plan spec 时 writing 检查 binding 含完整字段；补对应负/正测。

R-IMPL-17 — P2 — final review↔workspace/snapshot 绑定无法检测未跟踪文件内容漂移（R-IMPL-03 关闭条件残留）
文件:行：`src/integrations/production-evidence.ts:160-166`（另 `src/integrations/host.ts:2191-2202`、`src/integrations/coding-loop.ts:471-482,551-555`）
证据：`captureGitBaseline` 的 digest 为 `sha({head,statusZ,diff HEAD})`，不含未跟踪文件内容；只读探针确认修改既有 untracked 文件内容前后 digest 相同。final review package 的 `files/` 与 manifest 记录 untracked 文件字节 sha256，但 coding-loop 的 `workspaceBefore/After`、host 的 `snapshot.workspaceDigest !== currentWorkspaceDigest`、production-evidence 的 `snapshotRaw.workspaceDigest !== reviewRaw.workspaceDigest` 及新增 manifest 绑定（仅比对 runId/baseOid/headOid/路径/statusDigest）均不比对当前工作区文件字节与 package `files` 的 sha256。因此 review 后外部进程修改已存在 untracked 文件内容（如新增测试文件）不会被 `SNAPSHOT_DRIFT`/`FINAL_REVIEW_WORKSPACE_DRIFT` 拦截，交付字节可与被审 package 不一致而完成。
违反合同/验收：§9.1（tracked 与 untracked 内容参与 digest；review package 绑定实际 bytes/当前 digest）；R-IMPL-03 关闭条件“review 后任何工作区变化必须阻断”。
关闭条件：workspace/snapshot 摘要纳入 untracked 文件内容（与 mode/index 一起），或在 finalize/Gate 前按 review package manifest 逐文件 sha256 复验当前工作区（含 untracked），不一致即阻断；补 untracked 内容在 review 后漂移的负测。

已核对通过/修复成立项（供汇总）：
- Host staging review（`action==='review'`）已校验 `outcome.state==='succeeded'`、拒绝 `reusedFrom/reuseKey`、按 drafts 历史 attempt 去重，并在审查期间获取/释放 Gate lease；coding-loop `freshReview` 仍保持 implementation/review attempt 去重与 package 复验。
- `managed-check` spawn/persist 失败保留 claim/lease 与 pending；仅 cleanup 证实且 persist 成功才反序释放；红重建临时 workspace 仅在 cleanup confirmed 后关闭。
- reducer 已拒绝 paused/blocked/reconcile/interrupted/finalizing 的 CONSUME_HANDOFF/COMPLETE 与 paused 的 DISPATCH；task-loop 每个 effect 前复核 `isActive`。
- final review package manifest（runId/baseOid/headOid/paths/statusDigest/workspaceDigest）与 snapshot 的绑定在 host 与 production-evidence 均已实现；CheckAccessBinding 字段与 Gate 严格校验已补齐（除 R-IMPL-16 的 plan gate 场景）；writing 不再伪造 `non-coding` claim；fanout 改为只读 plan 阶段 + `hostTaskDepth` 内部标记 + reducer 预算；`submit_scope` 已拒绝批准后重交；autoInline 改读可信 settings.json；`/workflow reconcile` 对 task-loop intent 校验 run/handoff/Gate/workspace 后才清除。
- 补充：`defects.md` 中 C-16/C-17 仍为 P2 open，不属本实现报告关闭范围，但按 §12.8 仍需独立复核或批准延期。

最终判定：NOT_READY（R-IMPL-12/13/14 为本次补丁引入的 P1：生产默认 Complex 审批路径不可用、check-manifest 死锁、reload 后已批准流程阻断；须修复并重跑相关产品入口证据后再复审）。置信度 0.93。