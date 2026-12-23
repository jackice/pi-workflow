Finding R-SEC-15
- title: 补齐 R-SEC-13/14 与 R-IMPL-12/13/14 关闭条件要求的负测与 annotate 默认路径证据
- priority: 1
- confidence: 0.85
- file_path: src/integrations/host.ts
- line_start: 1434
- line_end: 1441
- body: 1c9a846 的代码修复经逐行核对成立（`currentDependencyMap` 不再按事件 revision 过滤、`submit_artifact` 对新 spec 失效 spec/plan/check-manifest、新 plan 失效 plan/check-manifest、native/annotate 统一由 host 计算 `dependencyDigests`、G2 校验 manifest 批准 digest 与当前依赖重算结果一致、reload 后 restore/G1/G2/G5 消费全部已批准记录），但各 P1/P2 关闭条件明确要求的负测/正测未补齐：`git diff 4407cfa..b88fb0f -- tests` 为 0 行，1c9a846/c8185f7/b88fb0f 未新增任何测试，`closure-matrix.md:9` 的“新增/既有 269 tests”与事实不符（269 为既有测试数）。R-SEC-13 关闭条件要求的“manifest 批准后替换 spec/plan → G2 必须要求重新批准 manifest”负测、R-SEC-14 的 native 路径负测、R-IMPL-12 的 `annotate:'auto'` Complex spec→plan 提交/批准正测与替换 spec 负测、R-IMPL-14 的 reload 后 G1/G2/G5 正测均不存在。唯一相关的旧证据 `docs/acceptance/2026-12-10-h2/a12-full/result.json`（`specChangeRevokesPlan`）无 candidate 绑定且属旧候选，其探针 `probes/h2-packed-plan-probe.mjs:313,329` 调用已退役的 `/workflow sdd-prepare`（现返回 `SDD_PREPARE_RETIRED`），无法在 b88fb0f 上重跑；全部 H7-02 真实模型 coding 探针设置 `PI_WORKFLOW_ANNOTATE=off`（`probes/h7-02-production-real.mjs:70`，d2-complex 结果为 native `approval_pending`），而生产 `index.ts:81` 默认 `annotate:'auto'`，因此生产默认 Complex spec→plan 审批依赖路径在最终候选上没有任何正测或候选绑定证据。影响：R-SEC-13（P1）与 R-IMPL-12/13/14（P1）关闭条件未满足，不能按 §12.8 标 resolved；审批依赖绑定、显式失效、reload 恢复与 autoInline 通配拒绝缺少回归保护。修复：在 tests/unit/host.test.ts 或 convergence.test.ts 补上述正/负测，并补一个加载冻结候选包、默认 `annotate:'auto'` 的 Complex coding spec→plan→tasks→check-manifest 候选绑定证据。

Finding R-SEC-16
- title: 关闭 R-SEC-14 的 native 依赖负测或将其登记进 approved-deferrals
- priority: 2
- confidence: 0.85
- file_path: src/integrations/host.ts
- line_start: 1456
- line_end: 1459
- body: R-SEC-14（P2，native 审批路径不记录/校验 `dependencyDigests`）在 1c9a846 中已修代码（`dependencyDigests` 计算移出 annotate 分支并传入 `approvalStore.request`，plan 自动绑定当前已批准 spec；providedDeps 与当前已知批准不一致时返回 `APPROVAL_DEPENDENCY_STALE`），但该 finding 的关闭条件明确包含“补 native 路径负测”，候选未新增任何测试；`approved-deferrals.md` 只登记了 R-SEC-08/09 等项，未登记 R-SEC-14，closure-matrix 将其标为“待独立复审确认”。按 §12.8，未补测且未获批延期的 P2 不能关闭。修复：补 native 路径正/负测（plan 批准记录 `dependencyDigests.spec` 等于当前已批准 spec；传入 stale `data.dependencyDigests` 被拒）后由独立复审关闭，或按批准延期流程登记影响分析。

Verdict: NOT_READY
- overall_correctness: incorrect
- explanation: 生产单一执行链成立（`index.ts` 仅注册 host 且 `enforceProductionGates:true`、production evidence、runtime/gate/plan 端口；`sdd_prepare`/`sdd_run` 已退役为 handoff；`sdd-host`/`e2e`/`runSddFromConfig` 不在候选 bundle；`autoBugFix` 分支在 index.ts 未注入、writing/plan 无 runtime owner/workspace，R-SEC-08 与 R-SEC-09 的 2026-12-23 用户批准 P2 延期及影响分析可接受；1c9a846 的 9 项修复代码经核对成立，候选 tarball 的 src 与 bundle 与 b88fb0f 一致）。但 R-SEC-13（P1）及 R-IMPL-12/13/14（P1）的关闭条件要求的负测/正测未补（1c9a846..b88fb0f 测试零改动，closure-matrix “新增/既有 269 tests” 不实），生产默认 `annotate:'auto'` Complex 路径在候选上无任何测试或候选绑定证据，a12 旧证据探针已调用退役 `sdd-prepare` 无法重跑；R-SEC-14（P2）代码已修但关闭条件负测缺失且未列入 approved-deferrals。因此 P1 关闭条件未满足，判 NOT_READY。
- confidence: 0.82