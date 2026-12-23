# H7 收敛缺陷台账（去重）

状态说明：open / resolved / accepted-deferred。P0/P1 必须由独立 Reviewer 复核后关闭；本表仅登记，不替代独立复核。

| ID | 严重度 | 缺陷（合并重复发现） | 违反合同 / 验收 | 关闭条件 | 状态 |
|---|---|---|---|---|---|
| C-01 | P0 | 生产 `index.ts` evidence reader 返回空 checks/HANDOFF_PORT_UNAVAILABLE，无真实 snapshot/report/review/handoff；coding Gate G3/G5 不可达 | §11.11 步骤3；C08；A11–A17/A21/A22/V17 | index 构造真实持久化 evidence；host 从持久检查/审查/快照/回执构造 GateContext；packed 双路径通过 | resolved（独立复核确认，最终报告 READY） |
| C-02 | P0 | `sdd_run` 直接调用 `runSddFromConfig` 并自行 finalize，绕过 reducer/Gate/审批；`sdd_prepare` 使用外置 config 形成第二流程来源 | §11.11 步骤2/3；C08/C09；V12/V17 | 删除产品直接执行分支；如需保留 action 仅提交同 reducer 阶段请求；task loop 由 stage/cursor 驱动 | resolved（独立复核确认，最终报告 READY） |
| C-03 | P0 | Coding 无正常完成路径：`onAgentSettled` 排除 `run.mode === 'coding'` 的 complete；无 G5→finalizing→retain/owner close→completed | §11.11；V24；A11/A12/A34 | 同一状态机 G5 后进入 finalizing，取得真实 retain/owner close 回执再 completed | resolved（独立复核确认，最终报告 READY） |
| C-04 | P0 | 生产入口 `entry` 用 goal 哈希伪造 complex plan/scope/spec/plan digest；non-complex 跳过入口校验；complex 非 feature 被 entry 拒绝 | C09/§5.2/§8.1；A24/V07 | entry 使用真实 scope/短计划/Spec/Plan 审批摘要；所有必填入口都校验；复杂变体正确支持 | resolved（独立复核确认，最终报告 READY） |
| C-05 | P0 | §9.2 Red 无报告退路（缺 report 仅凭 exitCode+stderr）仍存在，真实 SDD 夹具依赖它 | §9.2；A12/A23/V17 | Red 必须有可验证报告或合法替代验证；删除无报告放行 | resolved（独立复核确认，最终报告 READY） |
| C-06 | P0 | Review freshness/attempt identity 自报：sdd-host 硬编码 fresh、review-port 自造 attemptId、host 包装为 fresh/schemaValid | C07；A10/A15/V17/A36 | 只消费可信 Facade exact receipt / 真实 attempt；缺失 blocked | resolved（独立复核确认，最终报告 READY） |
| C-07 | P0 | `sdd_run`/Simple/Standard `task` 绕过 Gate、阶段、审批；scope 授权与 Coding 写屏障不完整 | C09；HC01/HC04/V12/V13/V18 | 所有写工具经 Gate 判断；coding 写只允许受管 Task；scope 批准前不可写 | resolved（独立复核确认，最终报告 READY） |
| C-08 | P1 | Runtime openOwner/openWorkspace 先于 durable start/intent（先外部 effect 后持久） | C05；§11.11；A03/A06–A09/A16 | 先写 durable intent/run，再 effect；失败查询/对账 | resolved（独立复核确认，最终报告 READY） |
| C-09 | P1 | Complex G2 仅检查 tasks/checks 数量，未绑定批准 Plan/Review/Manifest；替换批准后 manifest 可绕过 | §11.11 负测；HC04/A22 | G2 校验 tasks/checks/manifest 摘要与批准 digest 一致；替换必须阻断 | resolved（独立复核确认，最终报告 READY） |
| C-10 | P1 | `releaseConfirmed` 缺失/对账语义、pending 镜像、旧证据可被复用 | §9.2/§12.8；HC04/A23 | 缺失 fail closed；对账后只能新执行重新验收；无未对账污染 | resolved（独立复核确认，最终报告 READY） |
| C-11 | P1 | Validator 对 direct evidence `workflowLoaded:false`、非对象 sourcePositive、旧分母绑定过松 | §12.5/§12.8；A32/V24 | 严格 schema/候选绑定；拒绝 false；分母逐项绑定 | resolved（独立复核确认，最终报告 READY） |
| C-12 | P1 | 探针直接 import 仓库 src / 依赖工作树；证据污染与模型波动导致反复全量重跑 | §12.8；V24 | packed 探针只加载冻结 tarball，独立 agentDir/项目；来源/hash 记录 | resolved（独立复核确认，最终报告 READY） |
| C-13 | P1 | 真实模型 Feature/Bug/Complex 夹具仍跑 standard；Complex 仅验证入口未跑完整两 Task | §11.11 步骤4；A22/A24/V24 | 收敛 Exit 用 faux+真实本地工具跑完整 Simple/Standard 与 Complex 两 Task；冻结候选后再真实模型 | resolved（独立复核确认，最终报告 READY） |
| C-14 | P1 | HC01/04/07 缺待审批 in-flight、cleanup unknown、丢结束事件、未登记外部写者、旧 token 场景 | HC01/HC04/HC07 | 从同一产品入口补负测并绑定证据 | resolved（独立复核确认，最终报告 READY） |
| C-15 | P1 | Writing 完整路径/非 Git evidence 与回归测试依赖真实端口；写入前 scope/plan 规则待统一 | §9.2/§5；H2/H5 | 写路径统一 Gate；非 Git 只读/文本路径不伪造 Git | resolved（独立复核确认，最终报告 READY） |
| C-16 | P2 | `sdd-host` 持久化证据缺 definition 导致 gatePhase 误判、`assertionFailure` 丢失 | §9.2；H3 | 证据统一含 definition/report/regression 字段 | resolved（候选 b531c85d4b sdd-host-evidence 探针 + host-sdd 测试；独立复核确认（最终报告 READY）） |
| C-17 | P2 | HC09 仅测 Pi 1.9.1；HC02 旧 attemptId 拒绝缺失；dual-pass 等证据仍 workflowLoaded:false；A23 负向场景不足 | HC02/HC09/A23/A32 | 按固定清单补负测或经批准 deferred | resolved（候选 b531c85d4b：HC09 Pi 1.8.0 实测、HC02 旧 attemptId、A23 a23-scope、dual-pass 候选绑定；独立复核确认（最终报告 READY）） |

## 范围边界与外部证据绑定

- C-04：本轮关闭条件为 entry 使用真实 scope/短计划/Spec/Plan 审批摘要、所有必填入口校验、复杂变体支持；`reproduction`/`alternative`/`equivalence`/`performance` entry evidence 通过 ApprovalStore 审批与内容摘要绑定，performance 强制 actual 与 target 校验。§9.2.2 的真实 `EquivalenceBinding`/`BenchmarkBinding` 与行为基线/基准采样由 H4-01/A24/H7-02 承接，不在本轮收敛 Exit 范围。
- C-14 外部 Gate 证据：`pi-approval-gate` commit `bb4af819f42e4bc11cdc6d7687595b90a377e900`（`@jackice/pi-approval-gate@0.2.3`）运行 `npm test`，10 test files / 140 tests / 140 passed / 0 failed；覆盖 HC01 双 bash 入口 lease busy、approval-in-flight cross reload、pending/running/unknown cleanup busy、reload lease 与 corrupt state。绑定文件见 `docs/acceptance/2026-12-21-h7-convergence/gate-activity-evidence.json`（含 index.ts、execution-activity.ts、两份测试与 test output 的 SHA-256）。

## H7-03 四路独立复审新增发现（2026-12-22，候选 675a641）

状态：open（待修复并重新独立复审）。详见 `docs/acceptance/2026-12-21-h7-03/review/summary.md` 与四份原始报告。

- P0：H7-03-AS-01 scope 未绑定实际可写范围/ownedPaths 可自扩；H7-03-AS-02 paused/blocked 可经 advance/sdd_run 重入 coding task-loop；H7-03-AS-03 Writing `run_check` scope 审批前副作用与伪造 non-coding claim；H7-03-IR-01 `fanout_dispatch` 生产执行旁路；H7-03-IR-02 fresh reviewer 采信自报同 Attempt；H7-03-IR-03 final review 未绑定当前工作区/最终 snapshot。
- P1：H7-03-AS-04 reviewer/snapshot/finalize 未持 Gate lease 且 package/snapshot 未绑定；H7-03-AS-05 finalizing 崩溃无恢复、finalize 失败自动 CANCEL、retain/owner close 回执自报；H7-03-AS-06 Red rebuild 借主 workspace claim 并 force remove；H7-03-AS-07 CheckAccessBinding 缺 operationId 且 Gate 只查 releaseConfirmed 布尔；H7-03-AS-08 check-manifest 审批只展示摘要且无依赖失效；H7-03-AS-09 coding Task/Review 绕过 reducer intent/receipt/预算；H7-03-AS-10 Gate busy 未转 pending handoff、implementer 先于 lease 启动；H7-03-IR-04 managed-check persist/spawn 失败提前释放保护；H7-03-IR-05 finalize 回执自报；H7-03-IR-06 Regression/Task Evidence 自报且 Red 后冻结；H7-03-IR-07 Writing 伪造 non-coding claim；SPEC-01..SPEC-06 与 EV-H7-01..EV-H7-05 所列证据/验证器/探针冻结/授权问题。
- P2：H7-03-AS-11、AS-12、IR-08、SPEC-07..SPEC-09、EV-H7-06..EV-H7-09；C-16/C-17 仍 open。

## H7-03 最终候选 64d757f 规格复审（2026-12-22）

状态：open（待修复并重新独立复审）。详见 `docs/acceptance/2026-12-21-h7-03/review/spec-final.md`。

- P1：R-SPEC-01 C-16/C-17 仍 open 且无批准延期；R-SPEC-02 C-01..C-15/上轮 H7-03 发现缺少独立关闭记录；R-SPEC-03 H7-02 产品探针默认加载仓库 bundle 而非冻结 tarball；R-SPEC-04 专项/刷新探针直接 import 仓库 src 或工作树哈希，H5 crash 嵌套证据仍为 working-tree；R-SPEC-05 旧 H1–H6 刷新缺 H1/H3 且 A01–A20/V14–V22 映射弱；R-SPEC-06 H7-01 预检晚于 H7-02 且测试日志未在最终候选重跑。
- P2：R-SPEC-07 候选 fixtures 中 expected-evidence 哈希过期；R-SPEC-08 handoff/reference/model-authorization/refresh 仍含旧候选；R-SPEC-09 最终候选审查清单/风险领域/验收映射未在 H7-01 前登记。

## 2026-12-22 修复与复验记录

状态：resolved（待独立复审复核）。R-SPEC-01/R-SPEC-02 未在本表自行关闭，仍待独立 Reviewer 依据关闭记录判定。

- R-SPEC-03：H7-02 产品/宿主/专项探针已改为加载冻结候选 tarball，证据记录 loadedWorkflowBundle 路径与 SHA-256；`d2-*`、`managed-*`、`chat-plan`、`abnormal`、`host-dual-pass`、`dual-*`、`hc-host`、`hc-gate-negatives`、`hc02-controls`、`hc03-payload`、`hc05-check-runner`、`hc09-version`、`a24-matrix`、`a27-pi-slo`、`a23-scope`、`long-check`、`a27-slo` 已重跑。
- R-SPEC-04：a24/a27-slo/a23/h5-05/h6-05 改从候选包导入或在候选包内跑测试；H5 crash matrix 及 8 个子场景全部加载冻结 tarball 并写入 binding，旧 crash 目录的 working-tree 嵌套证据已重跑清除；validator 与 denominator 要求 enforced sourceEvidence 的 workflowLoaded === true。
- R-SPEC-05：H2/H4/H5/H6 证据已重跑；H1/H3 受影响表面由 H5 crash（h1-parent-crash/managed-check）与 H2/H4/H5/H6 场景覆盖；A01–A20 与 V14–V22 已改为场景级候选绑定证据映射并重建 denominator。
- R-SPEC-06：候选包内 workflow 266 测试通过、tsc 通过；subagents 候选提交 0e26e9c 测试与 tsc 通过；H7-01 preflight 在探针证据刷新后重跑并写入 loaded binding。
- R-SPEC-07：candidate fixtures/probes 哈希已更新，expected-evidence 哈希与候选记录一致，denominator 与 candidate validator 复验 110 PASS / 0 FAIL / 3 NOT_RUN（仅 H7-03/A32/V24 待独立复审）。
- R-SPEC-08：H7-03 handoff/refresh/checklist 与 convergence reference/model-authorization/review-handoff 已统一到 64d757f 候选身份并如实标注 H1/H3 刷新范围。
- R-SPEC-09：最终候选审查清单已记录风险领域、验收 ID、支持边界、缺陷台账、无批准延期项及补救补登记时间；已在清单后重新执行 H7-01 preflight/tests/tsc。

## H7-03 最终候选 64d757f 四路独立复审（2026-12-22 第二轮）

状态：NOT_READY。原始报告见 `docs/acceptance/2026-12-21-h7-03/review/*-final-3.md` 与 `review/summary-final-3.json`。

- P0：R-SEC-01（scope 批准后 `submit_scope` 可覆写授权范围）、R-IMPL-01（Host 草稿/规格/计划 review 采信自报 fresh/reused，未校验状态与 Attempt 独立性）。
- P1：R-SEC-02..07、R-SEC-10；R-IMPL-02..08、R-IMPL-10..11；R-SPEC-01..05、R-SPEC-10..11；R-EV-01..04、R-EV-06。
- P2：R-SEC-08/09/11/12；R-IMPL-09；R-SPEC-08/12；R-EV-05/07/08/09/10。
- 历史 675a641 复审记录已恢复其原始 `candidateHead` 并标注历史；旧 `2026-12-11-h5/crash` 证据已恢复为 64d757f 历史版本，新候选运行保留在 `2026-12-21-h7-03/refreshed/`。
- 待办：修复上述 P0/P1（涉及产品源码、探针冻结与候选重新冻结），再执行四路独立复审与最终预检/H7-02 复验。

## 2026-12-22 第三轮修复（代码层，待重冻结与独立复核）

当前工作已超出 64d757f 冻结源码，候选需重新构建/冻结后重跑受影响证据；以下修复不等同于独立关闭。

- R-SEC-01（P0）：`submit_scope` 在 scope 已批准后拒绝再次提交（`SCOPE_ALREADY_AUTHORIZED`），避免覆盖 `allowedPaths`/`scopeAuthorized`；新增负测。
- R-IMPL-01（P0）：Host staging review 路径要求 `outcome.state === 'succeeded'`，拒绝 `reusedFrom`/`reuseKey` 与已出现过的 Attempt；新增复用与重复 Attempt 负测。
- R-SEC-02（部分）：reducer 拒绝 paused/blocked/reconcile/interrupted/finalizing 的 `CONSUME_HANDOFF`/`COMPLETE`；host `agent_settled` 入口对非活动状态早退；新增 paused 负测。task-loop 中途 pause 尚未覆盖。
- R-IMPL-05：后继 Red 重建仅在 `cleanup === 'confirmed'` 时关闭临时 workspace；未知 cleanup/保留保护不再强制关闭。
- R-IMPL-08：移除 fanout 激活后对模型直接 `task` 的放行旁路；新增 fanout 激活后直接 Task 阻断负测。
- R-IMPL-09：`executeHostTask` 并发限流重试只看结构化 `isError` 错误文本，不再扫描模型输出正文。
- R-SEC-12：finalize/恢复路径校验 owner close 回执的 `state`/`ownerRef`/`generation` 与当前 runtime owner 一致。
- R-SEC-05：新增 `ApprovalStore.invalidate`，新 scope/spec/plan 提交时使旧批准/待决记录失效并清理 `state.approvals`；`approve` 要求 record.revision===run.revision 且依赖取自当前 revision 最新批准；check-manifest 依赖按当前 revision 各 kind 最新批准确定性计算；submit_artifact 校验 dependencyDigests 与当前批准一致；production evidence 只采纳当前 revision 批准。
- R-IMPL-06：finalizing 崩溃恢复路径在 finalize 前获取并释放 Gate lease；Gate busy 时保持 reconcileRequired 且无关闭副作用。
- R-IMPL-07（部分）：存在 pending 对账记录或 reconcileRequired 时拒绝 `run_check`、`advance`/`verify`/`request_review` 及 writing/plan 完成；拒绝前保持原 pending 保护。
- R-SEC-04（部分）：host staging review 在调用内部 reviewer Task 前获取 Gate lease、结束后释放，busy/release 未确认均阻断。
- R-SEC-11：review package 校验补 diff.patch/checks.json/acceptance.md/filesDigest/statusDigest 与 manifest 绑定。
- R-IMPL-02（部分）：host 收尾同时核对 task-evidence 的 `bindings` 摘要与 `bindingDetails` 一致性、checkId 属于 task.checkIds，并重执行 `verifyRegressionBinding`。
- R-IMPL-03：新增同步 verifyReviewPackageSync；production evidence 在生成 Gate 输入时校验 final review package manifest/files/diff/checks 与最终 snapshot 的 runId/baseOid/headOid/files/statusDigest/workspaceDigest 绑定，失败将 review 标为 schemaInvalid/fail；host finalization 仍独立校验当前 workspace 漂移；补负测。
- R-IMPL-04（部分）：host CheckAccessBinding 持久化补 checkExecutionId/operationIds/authorizationRef/executionIdentityDigest/controllerGeneration；serial-sdd 传递 ownerRef 等字段；host 完成路径强制校验所有检查的 accessBinding 完整字段；Gate 通用层严格字段校验与旧 binding 负测仍未补齐。
- R-SEC-02（补充）：coding-loop 每个 implement/package/review/finalReview/受管检查获取保护前复核 `isActive`，pause 后不再发起后续 effect。
- R-SEC-07（部分）：restore 检测 `task-loop-intent.json` 即置 reconcileRequired；settled 路径不再 abandon pendingHandoff，改为 BLOCK 保留请求；`/workflow reconcile` 校验 run/request 绑定、pending check、Gate query 与 workspace claims 后清除 intent 并保留 resume 路径。
- R-SEC-03：Gate `releaseConfirmed` 强制校验 leaseRef/requestId/ownerRef/checkExecutionId/operationIds/authorizationRef/executionIdentityDigest/controllerGeneration/mode 及 managed claim/workspaceRef 约束，拒绝缺失/旧/伪造绑定；新增 12 项篡改负测；host finalize 同步校验完整字段。
- R-SEC-06：生产入口严格从 `<agentDir>/workflows/settings.json` 读取 autoInline；移除 before_agent_start `["**"]` 预授权，改为仅在低风险 Bug Fix 协作 Inline、canonical root 受信、模型提交非通配相对路径 scope 时由程序自动批准并记录 `auto-inline` 来源；未提交结构化 scope 仍要求批准；新增自动批准/错误 root/无配置负测。

复验：`node --test --test-concurrency=1 tests/unit/*.test.ts tests/contracts/*.test.ts` 268/268 PASS；`tsc --noEmit` EXIT 0。

- R-IMPL-10（待重冻结）：恢复 `a27-slo.json` required surface；validator 改动需随新候选重新打包/重算并复跑。
- R-IMPL-11（部分）：`candidateBinding` 仅在声明 workflowLoaded=true 且存在 loaded workflow 时记 true，否则默认 false；剩余工作树探针候选化仍待完成。
- R-IMPL-04（补充）：补全 managed CheckAccessBinding 的 claimReceiptRef/Digest、leaseGeneration、canonicalRoot/Cwd；pi-subagents `workspace.claim` 返回不可变 receipt（含 digest），runtime-ports 解析并记录；reconcile 使用原 release operationId 调 recoverWorkspaceClaim；新增字段篡改负测与 operationId 断言。
- R-IMPL-11（补充）：h3-03/h7-02-packed-*/host-conflict、H2/H4/H5 打包探针改为加载冻结候选 tarball 并记录 loaded binding；`candidateBinding` 不再接受无 loaded 的 workflowLoaded 自报；h7-02-a27-runtime 在候选 subagents gitHead worktree 运行。
- R-SEC-07（补充）：新增 task-loop intent 崩溃恢复对账负测：gate busy/unknown execution/workspace leftover claim/inspect 失败均保留 intent，全部清洁后清除。

复验：`node --test --test-concurrency=1 tests/unit/*.test.ts tests/contracts/*.test.ts` 269/269 PASS；`tsc --noEmit` EXIT 0；pi-subagents `tsc` 0，facade 19/19 PASS。

- R-IMPL-11（补充）：candidateBinding 仅在 loaded workflow 存在时声明 workflowLoaded=true（显式 false 可覆盖）；H7-01 preflight 已用新候选重跑通过。

## 2026-12-23 最终候选 fd1e9ea 全量重跑

- 候选 `fd1e9ea309d633e4dad7faf82a392fcc782d9645` 重新冻结（sourceDirty=false，fixtures=114），workflow tarball `1f1d4ceafe6e68c48e5013ebcb1d417e061ac5f2b871b11f4be006832a6bb3bf` / bundle `906f9768dbe822c967f120711a3047dc5f6142ae02030c6364e9b615ac8ddc13`。
- H2/H4/H5/H6 刷新证据实际重跑并绑定最终候选；H5 long-300 通过；H6 offline-close 7/3/3 夹具通过；H7-02 全部真实模型/宿主/专项证据在最终候选重跑并绑定。
- workflow tests 269/269 PASS；subagents tests 589/589 PASS；workflow/subagents tsc exit 0；H7-01 preflight architecture/performance PASS；candidate validator 110 PASS / 0 FAIL / 3 NOT_RUN（H7-03/A32/V24 待独立复审）。
- C-16/C-17 仍为 P2 open；未在本表自行关闭独立复审发现，等待四路 Reviewer 复核。

## 2026-12-23 候选 b88fb0f 复审修复与全量重跑

- 产品修复提交：1c9a846（审批依赖跨 revision、check-manifest 跨阶段批准、reload 恢复、autoInline 通配拒绝、plan lease generation、packageFor Gate lease、untracked digest、sdd-host evidence）；c8185f7（host reviewer-primary/reviewer-independent 模型记录、H5 performance/UI 候选包实现、host-dual-pass luna/sol）。
- 候选包修复提交：pi-subagents 47b535fc（候选包包含内部 src）；pi-workflow b88fb0fd（探针直接加载候选包、resolveCandidateBundles 实际 import 验证、HC02 旧 attemptId 控制拒绝、A23 纳入 a23-scope、V04/V08 project-trust 映射、H6 offline-close/a27-runtime 候选包执行）。
- 候选 b88fb0fd 冻结：workflow tarball 7a802cb3…、bundle 20d9a384…、subagents tarball 32a5c07a…；H2/H4/H5/H6 刷新证据、H7-02 全量证据、H7-01 preflight 全量重跑并绑定。
- 已知批准延期见 approved-deferrals.md；未关闭 P0/P1 继续等待独立复审。

## 2026-12-23 候选 b531c85d4b 复审修复轮与全量重跑

- 产品修复：G2 按当前 checkManifestDigest 匹配批准记录（R-IMPL-18）；advance 失效过期 pending check-manifest；schema 拒绝未知字段（V05）。
- 回归测试：Complex 换任务重批 manifest 通过 G2、annotate auto 默认 Complex 审批链、autoInline 通配拒绝、native dependencyDigests 正负测、untracked 内容 digest、plan lease generation、sdd-host 证据字段；workflow tests 272/272、tsc 0。
- 候选探针：新增 annotate-auto-complex、sdd-host-evidence；V02/V05/V06/V07 loader/v07 矩阵；V01 100 轮 payload 摘要与 artifact hash；V13 pin/use/Plan/refine 场景；HC09 Pi 1.8.0 实测；crash inventory/matrix 候选绑定与 matrix 校验。
- 候选 b531c85d4b 重新冻结：workflow tarball 8b292491…、bundle 6e840f85…；全部 H7-02 真实模型/专项证据与 H2/H4/H5/H6 刷新证据在实际候选上重跑；expected-evidence/denominator 重建；candidate validator 110 PASS/0 FAIL/3 NOT_RUN。
- 未关闭 P0/P1 继续等待独立复审。
