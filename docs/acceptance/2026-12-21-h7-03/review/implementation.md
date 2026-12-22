Verdict: **NOT_READY**

注：复审实际交接包位于 `docs/acceptance/2026-12-21-h7-03/review-handoff.md` 与 `docs/acceptance/2026-12-21-h7-convergence/review-handoff.md`。产品源码/测试/入口相对 `675a641` 无变化（`git diff 675a641..HEAD -- index.ts src tests/unit package.json` 为空）；审阅期间 HEAD 仅新增证据/文档提交。

## Findings

### H7-03-IR-01 — P0 — `workflow.fanout_dispatch` 仍是生产执行旁路，可在任何模式/阶段派发任意写角色 Task

- 位置：`src/integrations/host.ts:1268-1301`（尤其 `1277-1288`），`src/integrations/host.ts:1045-1046`、`:1565-1568`，`src/execution/fanout.ts:52`
- 违反契约 / 验收：§11.11 步骤2/3（所有执行须经 reducer/Gate/stage/effect 链）、C-02、C-07、C-17、V12/V13/V18、HC01
- 证据 / 复现：
  - `fanout_start`/`fanout_dispatch` 没有检查 run mode、run status、stage、scope authorization、G1/G2/G3 或 Gate lease；`workflow` 工具 As 调用总是被 `tool_call` 守卫放行（`payload.toolName === WORKFLOW_TOOL`）。
  - `fanout_dispatch` 直接调用 `ctx.executeTool('task', { action:'run', mode:'foreground', tasks:[{agent, task}] })`，`agent` 来自模型参数，未调用 `readOnlyTaskAgent` 校验，也未传 workflow workspaceRef。
  - 临时复现 `/tmp/h7review-fanout-probe.ts`：创建 `feature-simple` coding run（`status=ready`、未提交/批准 scope），调用 `fanout_start` + `fanout_dispatch` 以 `agent='implementer'` 成功触发 `ctx.executeTool`，run 状态仍为 `ready`、revision=1、无 reducer intent/预算记录。
- 关闭条件：生产工具移除 `fanout_start/dispatch` 或仅在 Investigation/Plan 的声明阶段且严格只读角色/真实 workspace/阶段 Gate 下允许；所有 fanout dispatch 必须进入同一 reducer/effect 链；补负测证明 coding 任意阶段及 scope 批准前无法触发。

### H7-03-IR-02 — P0 — Fresh Reviewer 仍采信自报 `fresh/reused`，同一 Attempt 可自审并完成

- 位置：`src/integrations/coding-loop.ts:128-141`、`:164-165`；`src/integrations/host.ts:608-639`；`src/blocks/core/gates.ts:104-112`（实际 `src/core/gates.ts:104-112`）
- 违反契约 / 验收：§9.3（fresh = 新 AgentSession、非 reuse/resume/followUp、非自审）、C-06、V17、A15/A36、HC02
- 证据 / 复现：
  - `freshReview.delegate()` 只要看到 `outcome.ref` 存在就返回 `fresh:true, reused:false`；没有比较 reviewer attempt 与 implementer attempt，也没有读取 Task outcome 的 `state`/reuse 信息。`executeHostTask` 只取 `isError`、`text`、`ref`、`cleanup`，忽略 `outcome.result.state` 等权威字段。
  - 临时复现 `/tmp/h7review-attempt-probe.ts`：runtime 对所有 implement/review Task 返回同一 `ref {runId:'shared-run', attemptId:'shared-attempt'}`，reviewer outcome state 明确为 `reused`，最终 run 仍 `completed`，`final-review.json` 写 `fresh:true, reused:false`，attempt 与 implementer 完全相同。
  - Gate 只检查 attempt 字段非空，不做 attempt 去重/角色/与实现者关系校验。
- 关闭条件：只消费 subagents facade 可验证的 exact Attempt 回执，校验 `state`、非 reuse/resume/followUp、attempt/run 与 implementation 不同，并能证明新 AgentSession/只读角色；相同 attempt 或缺失权威状态必须 blocked；补负测证明复用 attempt 无法通过任一 review Gate。

### H7-03-IR-03 — P0 — Final Review 未绑定当前工作区/最终 snapshot，review 后修改仍可完成

- 位置：`src/integrations/coding-loop.ts:235-246`、`:366-367`、`:421`；`src/integrations/host.ts:1817-1826`、`:1848-1852`；`src/core/gates.ts:104-116`
- 违反契约 / 验收：§9.3/§11.11 步骤3（review 与 snapshot/package/workspace exact digest 绑定）、C-06、V17、A15/A22/A36
- 证据 / 复现：
  - `writeFinalReview` 直接把 `currentPackageDigest` 设为 review 时的旧 `packageDigest`，未重算当前交付包或调用 `verifyReviewPackage`；最终 `buildSnapshot` 在 final review 之后才捕获工作区，没有比较工作区与 review package/快照。
  - 永久复现 1 `/tmp/h7review-stalereview-probe.ts`：final reviewer 执行期间修改 `calc.js`（仍在 scope 内）。final review 是对修改前 package 的 PASS；随后 snapshot 捕获修改后工作区；Host 仅比较 `snapshot.workspaceDigest === 当前工作区`，未比较 review 对应 package，run 仍 `completed`。
  - 复现 2 `/tmp/h7review-finalreview-probe.ts`：把 `final-review.json` 的 `packageDigest` 与 `currentPackageDigest` 同时改为任意 `'d'.repeat(64)`，Gate 仍通过并 `completed`，因为没有从 review package manifest/当前快照重算 digest。
  - 现有负测只改一个 digest 字段触发 `REVIEW_PACKAGE_DRIFT`，未覆盖工作区在 review 后漂移或两个 self-reported 字段同时伪造。
- 关闭条件：final review 必须绑定不可变 package manifest 与最终交付快照/workspaceDigest 的严格 digest；在 Gate/finalize 时重算/验证当前 package 与 snapshot 对 review 的绑定；review 后任何工作区变化必须阻断并要求重新 review；补对应负测。

### H7-03-IR-04 — P1 — 受管 Check 在证据持久化失败或 spawn 异常时提前释放 claim/lease

- 位置：`src/execution/managed-check.ts:68-101`、`:124-137`；现有测试固定了该行为：`tests/unit/managed-check.test.ts:31-40`
- 违反契约 / 验收：§9.2（正常路径必须在 cleanup、after snapshot、证据/失败处置持久化后才反序释放；未知 cleanup 保留保护进入对账）、C-08/C-10/H3-01/HC01
- 证据 / 复现：
  - finally 中 `cleanupConfirmed = evidence === undefined || evidence.cleanup === 'confirmed'`：spawn 抛错被当作 cleanup confirmed；`persist` 在 spawn 后失败也仍执行 claim release 和 lease release。
  - 临时复现 `/tmp/h7review-managed-probe.ts`：spawn 成功后 `persist` 抛 `PERSIST_FAILED`，实际事件序列为 `lease+ → claim+ → spawn → persist! → claim- → lease-`，证据未持久但保护已释放。
  - 若 spawn 端口在启动子进程后才 reject，同样会被释放保护且无证据；无法区分“未启动”与“启动后未知”。
- 关闭条件：spawn 失败/证据持久化失败必须视为 cleanup/证据状态 unknown，保留 claim/lease 与 pending/reconcile 记录，不得释放；只有在可信证明未启动且无执行时才可释放；更新固定该错误行为的旧测试并补 persist 失败负测。

### H7-03-IR-05 — P1 — Finalize 的 retain/owner-close 回执是 Host 自报，未验证 Runtime 真实状态/回执

- 位置：`src/integrations/host.ts:1848-1849`；`src/integrations/runtime-ports.ts:78-81`、`:109-112`；`src/execution/finalize.ts:28-54`
- 违反契约 / 验收：§11.11 步骤2/3、C-03（取得真实 retain/owner close receipt 后才 completed）、A11/A12/A34
- 证据 / 复现：
  - Host 的 `retainWorkspace` 调用 `runtime.closeWorkspace` 后无条件返回 `{state:'closed'}`；`closeOwner` 为 `Promise<void>`，不校验返回状态/token/generation；`runtime-ports` 也忽略 `workspace.close`、`owner.release` 的 reply payload。
  - `finalizeManaged` 只要 Promise resolve 就写 `retained:true, ownerClosed:true`，未验证 runtime 回执的 state、workspaceRef/generation、owner token 是否真正释放；已有 receipt 的 `ownerClosed:false` 路径同样调用 void closeOwner 后直接置 true。
  - 测试 fake runtime 均返回 `void`，没有负测覆盖 `state:'unknown'/'active'` 或回执缺失。
- 关闭条件：Runtime 端口返回并严格校验 retain/close 权威回执（state/generation/token/回执 digest）；无法证明已关闭/保留时不得置 `retained/ownerClosed`，不得写完成 receipt 或进入 `completed`；补伪造/未知/旧 generation 回执负测。

### H7-03-IR-06 — P1 — Regression/Task Evidence Gate 采信持久 JSON 自报，缺少 Red/执行身份/dispatchInputs 绑定且 Red 后冻结

- 位置：`src/execution/serial-sdd.ts:123-155`、`:160-170`；`src/evidence/regression.ts:19-29`、`:66-82`、`:94-128`；`src/core/gates.ts:127-157`；`src/integrations/coding-loop.ts:369-391`
- 违反契约 / 验收：§9.2/§9.2.1（Red 前冻结 §9.2.1 回归 manifest；绑定 redExecutionIdentityDigest/redSnapshotDigest/redEvidenceId/checkDigest/dispatchInputs/scope/taskId）、C-05、C-09、A12/A13/A22/A23
- 证据 / 复现：
  - `serial-sdd` 先执行全部 Red（123-139），之后才 `createRegressionBinding`（140-155）；没有记录/比较 Red 时的 testInputs manifest。Red 检查若改写测试输入，随后冻结的是改写后的弱化输入，仍可 Green PASS。
  - `RegressionBinding` 缺少 `taskId`、`checkDigest`、`dispatchInputs` digest、`redExecutionIdentityDigest`、`redSnapshotDigest`、`redEvidenceId`、`taskDefectBaseline`、`scopeDigest`；`logicalRegressionDigest` 仅含 regressionId/expectedCase/expectedFailure/argv/cwd/testInputsDigest，不含 test runner/dispatch 配置、环境/工具链身份。后续任务 Red 在临时 worktree 执行，但绑定执行身份是对当前修复树计算，Gate 也不核对 Red evidence 与绑定。
  - Gate 的 `taskEvidenceReasons` 只检查 `entry.verification.valid` 布尔值、binding 数组长度与非空字符串；不重算 testInputs/argv/execution identity，也不绑定 red/green evidence 的 checkId 或 binding digest。
  - 临时复现 `/tmp/h7review-taskevidence-probe.ts`：完成 task loop 后把 `task-evidence.json` 中所有 binding digests 改为任意 `'f'*64/'e'*64`，Gate 仍通过且 run `completed`。
- 关闭条件：Red 执行前冻结完整回归/分派输入 manifest，Red evidence 携带并绑定其 digest/执行身份/redEvidenceId/checkDigest；Green 与 Gate 重算校验所有字段和 red/green evidence 对应关系；Gate 不得只信任 `verification.valid`；补“Red 后弱化测试/替换 binding/跨 check 借证”负测。

### H7-03-IR-07 — P1 — Writing 集成检查伪造 `non-coding` claim，Gate 却按已确认释放处理

- 位置：`src/integrations/host.ts:103-142`（尤其 `:122`），`src/core/gates.ts:90-102`、`:237-258`；`src/integrations/host.ts:666-717`（runtime 只对 coding 打开 workspace）
- 违反契约 / 验收：§9.2（受管 Check 必须取得 Runtime workspace write claim；Inline 必须显式无 claim 绑定，不得构造虚假 claim）、C-15、HC01/HC04
- 证据 / 复现：
  - writing run 的 `executeHostCheck` 永久注入 `claim = { claimRef:'non-coding', token:'non-coding' }`，acquire/release 均为空操作；persist 仍写 `accessBinding.claimRef='non-coding', releaseConfirmed:true`，且无 workspaceRef/claim receipt。
  - Gate G5 writing 只检查 `releaseConfirmed` 和 `checkPassed`，因此该伪造 binding 被视为受管释放完成。writing 创建时不建立 Runtime workspace，检查可以写项目却没有真实 claim/lease 之外的 workspace 排他保护。
- 关闭条件：writing 的集成检查要么通过真实 Runtime 获取 workspace write claim 并记录完整 `CheckAccessBinding`/回执，要么明确归类 Inline 协作绑定（目标/cwd/授权/并发约束）且不得伪造 claimRef/token；Gate G5 必须拒绝伪造绑定并补并发写者负测。

### H7-03-IR-08 — P2 — Validator 对非 JSON 嵌套 `sourceEvidence` 完全跳过候选绑定与正性校验

- 位置：`src/release/validate.ts:254-289`（仅 `sourceFile.endsWith('.json')` 分支校验候选/正性），`:155-166`
- 违反契约 / 验收：C-11（嵌套 `sourceEvidence` 逐项绑定候选）、§12.8 证据来源一致性
- 证据 / 复现：
  - 临时复现 `/tmp/h7review-release-probe.ts`：A01 wrapper 带合法候选 binding，`sourceEvidence` 指向任意 `notes.txt`；`validateRelease` 未产生任何 `A01:SOURCE_EVIDENCE_*` blocker，仅因其它必选 ID 缺失返回 false。
  - 当前 denominator 的 `sourceEvidence` 含大量 `.md` 叙述文件，因此若产品意图仅让 JSON 作为机器校验证据、非 JSON 作为非权威说明，需要显式区分字段/类型；否则 C-11 的“逐项绑定”仍有非 JSON 旁路。
- 关闭条件：非 JSON 源证据若可作为验收证据，必须定义并验证其候选/内容绑定；或将非 JSON 明确标为非权威附件且不得进入 `sourceEvidence`；补非 JSON 未绑定负测。

## C-01–C-15 关闭断言核对摘要

| ID | 核对结果 |
|---|---|
| C-01 | 代码路径已从持久 `check-evidence`/review/snapshot/report 构造 GateContext；当前候选 packed 证据 `2026-12-21-h7-02/a23-pack/result.json` 已绑定 `675a641` tarball/hash。旧 `2026-12-21-h7-convergence/packed-e2e/result.json` 仍是 `2df73e7`（tarball `ae2ab…`），只能作为旧归档，不能充当当前候选新证据。 |
| C-02 | `sdd_prepare` 退役、`sdd_run` 只提交 handoff；但 IR-01 fanout 仍提供第二条 Task 执行路径，**未满足**。`sdd-host.ts`/`e2e.ts` 仍在仓库但未被生产入口 import，属遗留不可达路径（P2 清理项）。 |
| C-03 | `G5→finalizing→FINALIZE_COMPLETE` 已存在；IR-05 retain/owner close 回执未真实校验；reducer `COMPLETE` 及 Host `autoBugFix` 仍保留直接完成分支（生产 index 未注入 autoBugFix，属不可达遗留）。**未完整关闭**。 |
| C-04 | complex spec/plan 审批、entry evidence 审批摘要与 performance actual 校验已实现并有单测；未发现原 P0 复现。持久 `entry-evidence.json` 内容未在读取时重算摘要属残余 P2 风险。 |
| C-05 | serial-sdd/inline 已要求可验证 report，无报告退出码退路已删；但 IR-06“Red 后冻结输入”仍破坏 TDD 绑定语义。**部分关闭**。 |
| C-06 | IR-02 同一 attempt/reused 被接受；IR-03 final review 与工作区/快照未绑定。**未关闭（P0）**。 |
| C-07 | 主会话 coding 写屏障、scope 门槛、直接 Task 阻断已实现；IR-01 fanout 可绕过，IR-07 writing claim 伪造。**未关闭**。 |
| C-08 | `store.start`→scope baseline→activation-intent fsync→openOwner/openWorkspace 顺序及重启对账已实现；未发现原“先外部 effect 后持久”复现。 |
| C-09 | G2 已校验 plan/check-manifest 审批 digest 与当前 tasks/checks，复杂替换任务负测通过；`tasksDigest` 未包含 task `title/briefRef/briefDigest`（P2）。 |
| C-10 | 缺失/未确认 `releaseConfirmed` fail-closed、pending 对账与损坏 approval 拒绝存在；IR-04 表明清理保护仍可能无证据提前释放，需联动复核。 |
| C-11 | 顶层严格 schema、候选/hash 绑定、false/非对象负测通过；IR-08 非 JSON 嵌套源证据旁路为 P2 残余。 |
| C-12 | packed 探针改为 tarball 解包加载；当前候选 a23-pack 绑定 `675a641`。旧 convergence packed-e2e 记录不是当前候选新运行。 |
| C-13 | 单测覆盖 Simple/Standard 与 Complex 两 Task；当前候选 packed standard/complex 通过；真实模型 H7-02 授权与样本另属 H7-02 证据，不在本轮重跑。 |
| C-14 | Gate 外部证据 `gate-activity-evidence.json` 绑定 gate `bb4af819` 140/140；Host 有 pending/approval/lease/队列负测。IR-04/IR-07 仍影响受管 Check/写作入口保护边界。 |
| C-15 | Writing 完整夹具已可完成且 scope/draft review 存在；IR-07 伪造 claim 使其不满足 §9.2 受管 Check 绑定，**不应据此关闭全部 C-15 断言**。 |

## 已核对证据与验证

- 已读：`docs/acceptance/2026-12-21-h7-03/review-handoff.md`、`refresh.md`、`docs/acceptance/2026-12-21-h7-convergence/{review-handoff,reference,defects}.md`、`candidate/result.json`、`packed-e2e/result.json`、`2026-12-21-h7-02/a23-pack/result.json`、`docs/acceptance/2026-12-11-h7/expected-evidence.json`（114 项）及 `candidate/denominator/`（A01/A23/V* 等绑定与 sourceEvidence）。
- 运行只读检查：
  - `npx tsc --noEmit`：EXIT 0。
  - 定向 `node --test`（convergence/host-sdd/managed-check/release-validate/finalize）：28/28 PASS。
  - 临时目录复现（不修改仓库）：fanout 旁路、same-attempt/reused review 仍 completed、final-review 工作区漂移/tamper 仍 completed、task-evidence binding 篡改仍 completed、persist 失败仍 release claim/lease、非 JSON sourceEvidence 未产生绑定 blocker。
  - 核对后仓库仍无源码改动；当前 HEAD 仅追加证据/交接文档（`b3edd05`）。

## C-16 / C-17 判定

- C-16 仍是 **P2**：遗留 `sdd-host`/`e2e` 证据缺少 definition 的问题不影响生产入口（生产不再调用旧 SDD 路径）；可在明确批准延期下保留。
- C-17 仅从证据/单测补全角度是 **P2**（HC09、dual-pass、A32 `workflowLoaded:false` 等），但其中“旧 attemptId/评审身份拒绝”不能再按 P2 忽略：生产评审身份缺失已由 **IR-02** 升级为真实 P0/P1 阻塞项，不能靠 C-17 延期绕过。

因此：**NOT_READY**；IR-01/IR-02/IR-03 为阻塞性错误完成/执行旁路，IR-04/IR-05/IR-06/IR-07 为 P1 保护/证据/写作检查契约缺口，修复并补回归负测后再复审。