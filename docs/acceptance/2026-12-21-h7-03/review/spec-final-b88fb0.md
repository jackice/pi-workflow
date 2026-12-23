# H7-03 最终候选 b88fb0f 规格/验收独立复审（spec）

**结论：NOT_READY**

复审对象：workflow gitHead `b88fb0fd08deccfdd3ee23362935f565c66cb207`（tarball `7a802cb3…320d`，bundle `20d9a384…705b`），subagents `47b535fc…`（tarball `32a5c07a…c9ffe`），gate `bb4af819…`（tarball `a8b440a1…16d`）。只读审查，未修改文件、未运行付费模型。

---

## 一、已核对通过项

- **候选身份与冻结一致**：tarball 内 `package/src` 与 HEAD `src` 逐文件一致，`package.json` 一致；tarball 内 `bundle/index.js` SHA-256 = `20d9a384…`，与 `candidate/result.json` 一致；114 个 fixture 哈希全部匹配当前文件；`expected-evidence.json` 哈希 `37eb2f1a…` 与 `candidate/result.json:217` 一致；`sourceDirty=false`。
- **Validator**：只读运行 `--phase candidate` 得 110 PASS / 0 FAIL / 3 NOT_RUN（仅 H7-03/A32/V24 为 `independent_review_pending`）；`--phase preflight` PASS；H7-04 production 保持 NOT_RUN；无生产安装/发布/push。
- **H7-01 预检顺序**：清单 mtime 11:20:07（本地）早于 `preflight/h7-01-binding.json` 的 11:22:10；预检早于 H7-02/刷新证据（后者 03:23–04:25Z）；`approved-deferrals.md` 初始登记提交 09c904b（11:13:25）早于预检；workflow tests 269/269、subagents tests 589/589、tsc exit 0；预检 artifacts 哈希全部匹配。
- **§11.11 单一生产执行链**：`index.ts` 构造真实 production evidence/plan/runtime/gate ports；`sdd_prepare` 已 retired、`sdd_run` 仅提交当前 task-loop handoff（`host.ts:1583-1591`）；`d2-feature`（feature-simple）、`d2-bug`（bug-fix-standard）、`d2-complex`（feature-complex 两 Task：task-a/task-b 各自 Red/Green 与 reviewer、final reviewer、delivery-receipt/final-review/regression/snapshot/report/task-evidence）、`a23-pack`（standard/complex）、`a23-scope` 负向场景均在最终候选通过；生产入口未注入 `autoBugFix`。
- **§9.2 Red 报告契约**：`redAssertionObserved` 要求 cleanup confirmed、已批准 red 退出码、新鲜可验证报告中的唯一断言失败；无报告仅凭 stderr 的退路已删除（`src/evidence/check-report.ts:219-231`）；`hc05-check-runner` 覆盖五语言、cwd、signal、编译错误、red/report 契约、skip、timeout、cleanup。
- **H7-02 真实模型/专项证据绑定**：全部 `candidateHead=b88fb0f…`、`workflowLoaded=true`、`loadedWorkflowBundleSha256=20d9a384…`；实际模型仅 deepseek-v4.1-flash、gpt-6-luna、gpt-6.1-sol；`dual-pass`/`dual-conflict` 为 luna+sol；`host-dual-pass` 的 `reviewerModels` 为 luna/sol；routing 64/64 ×2；`long-check` `checkMs=305022`（≥300s）；managed-writing/investigation、chat-plan、a24-matrix、a23-scope、a27 全部 allPassed。
- **刷新证据**：26 份带 binding 的 refreshed JSON 全部 `candidateHead=b88fb0f…`、`workflowLoaded=true`、loaded bundle `20d9a384…`；crash inventory `allClean=true` 且绑定 b88fb0f；108 个 denominator 全部 `status=PASS`、`candidateBound=true`，sourceEvidence 哈希全部匹配。
- **HC02/A23 修复**：`hc02-controls/result.json:29` `oldAttemptRejected=true`，原始事件为 `state=rejected` 且 `ref.attemptId` 指向旧 attempt；A23 denominator 已纳入 `a23-scope/result.json`（scopeViolation/packageDrift/weakenedInput/repairLoop 覆盖）。
- **V11 显式 `--risk simple` 路径**：`autoInline` 仍严格需要 `risk=simple`、bug-fix inline playbook、非通配相对 scope、受信 root；未提交 scope 阻断、提交后程序批准并记录 `auto-inline`、disabled/错误 root 阻断、`CODING_NATIVE_WRITE_BLOCKED` 保留；未弱化 coding 写屏障。
- **上轮 R-SPEC 关闭情况**：R-SPEC-03（H7-02 探针加载冻结 tarball 并记录 loaded 路径/SHA）、R-SPEC-04（刷新/专项探针加载候选包）、R-SPEC-06（预检顺序/测试/tsc）、R-SPEC-07（expected-evidence 哈希）、R-SPEC-09（清单先于预检）、R-SPEC-10（tarball 源码与 HEAD 一致）、R-SPEC-11（a30-candidate loaded 绑定）已关闭；R-SPEC-08 部分修复。

---

## 二、阻断性发现（P1）

### R-SPEC-01 — P1 — C-16 仍未关闭，最终候选上没有可验证的 sdd-host evidence 字段回归
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/defects.md:22`（C-16 `open`）、`:108`（“C-16/C-17 仍为 P2 open”）；`src/integrations/sdd-host.ts:187-200` 已加入 `definition`/`report`/`regression` 字段，但 `docs/acceptance/2026-12-10-h3/h3-03-packed-sdd/result.json` 仍为旧候选 `candidateHead=fbd667e…`、`generatedAt=2026-12-10T15:07:25Z`，文件中 `definition`/`report`/`regression` 出现次数为 0；H3-03 未进入 expected-evidence/denominator；`tests/unit/host-sdd.test.ts` 仅断言最终 `completed`，未断言 evidence 字段；`dependency-closure.md:5` 列出 `sdd-host.ts` 已变更，但 `:9` 的 H3 覆盖清单未包含 H3-03 packed-sdd。`closure-matrix.md:13-14` 声称 C-16 已修，与台账 `open` 矛盾。
- **违反合同/验收**：§9.2/H3（证据字段与 Red/Green 判定）、§12.8（变更影响闭包无法证明时按受影响处理；未批准 P2 继续处理；缺证据不关闭）、V24/A32。
- **关闭条件**：在 b88fb0f 上重跑 H3-03 packed SDD（或补充候选绑定的 sdd-host evidence 测试/探针），产出并绑定含 `definition/report/regression` 的证据，纳入 expected-evidence/denominator；更新 defects.md 为 resolved 并记录修复提交与证据哈希；若仍需延期，必须加入 approved-deferrals 并完成影响分析与独立复核（当前未列入）。

### R-SPEC-02 — P1 — P0/P1 与历轮 finding 仍缺 §12.8 要求的逐项独立关闭记录
- **证据**：`docs/acceptance/2026-12-21-h7-03/closure-matrix.md:1-3` 明确“本表不替代独立 Reviewer 结论”，`:7-17` 全部状态为“待本次独立复审关闭/待独立复审确认”，且按 `C-01..C-15`、`R-SEC-01..07/10..12`、`R-IMPL-*` 等成组记录，缺少逐 finding 的复现入口、违反契约及验收 ID、严重度、修复提交、回归证据引用/哈希、独立复核结果；`defects.md:7-21` 中 C-01..C-15 仍为 `resolved（待独立复核）`，`:30-47`、`:67-108` 历轮 H7-03 发现未逐项关闭；`review/` 仅有 fd1e9ea/64d757f 的 NOT_READY 报告，无 b88fb0f 的四路独立复核结论。
- **违反合同/验收**：§12.8（每 finding 稳定 ID、复现、违反契约/验收 ID、严重度、候选与证据、关闭条件、责任仓、修复提交、回归证据、独立复核结果；P0/P1 必须由独立 Reviewer 确认后标 resolved）、H7-03 Exit、V24/A32。
- **关闭条件**：为 C-01..C-17 及历轮全部 P0/P1/P2 finding 形成逐项关闭记录（含上述字段、四路独立 Reviewer 结论、证据路径与哈希），仅在独立确认后更新状态；已批准延期项标记 `accepted-deferred` 并保留范围/影响/批准来源。

### R-SPEC-05 — P1 — V02/V05/V06/V07（及 V01/V13 部分）denominator 映射仍不覆盖验收场景
- **证据**：
  - `probes/h7-05-candidate-denominator.mjs:107,110-112` 将 V02/V05/V06/V07 全部映射到 `2026-12-21-h7-02/a24-matrix/result.json`；
  - `probes/h7-02-a24-matrix.mjs:63` 的 `testFiles` 仅含 `workflow-catalog-v2`、`registry-v2`、`playbooks`、`policy`、`host` 五个文件；`a24-matrix/tests.log:209-211` 实测 72 tests（3+5+2+3+59），未运行 `tests/unit/workflow-loader.test.ts`（7 tests，覆盖 V02/V05/V06 的 loader/替换/坏 YAML/custom database-migration）与 `tests/unit/v07-invariants.test.ts`（4 tests，覆盖 V07 的 Direct write、缺 Complex variant、降低风险、Main 自审、mandatory review）；
  - `a24-matrix/result.json:388-397` 的 checks 仅为 `eightWorkflows/allManagedVariants/managedSelectionsValid/directSelectionsValid/autoRoutingValid/routingModelsValid/testsPassed/fauxFixtures`，不包含 V02（每个内置 ID 用户全局完整替换）、V05（坏 YAML/未知/重复/alias/tag/merge/非法路径/超限/未知字段/缺 fallback 诊断）、V06（database-migration/translate auto/use/pin）、V07（删除 mandatory review/Main 自审/Direct write/report 偷写/document 假装代码/缺 Complex/降低 risk minimum）场景；
  - V01（`h7-05:106`）映射 `v20-ab/result.json` 与 `paired-bench.json`：`v20-ab/result.json` 无 rounds 字段或 prompt 内容，`refreshed/.../v20-ab` 下 100 行 payload 文件未被 result/expected-evidence 哈希绑定；checks 仅 `baselineRounds/workflowRounds/noManagedRuns/noExtraPrompt/boundedOverhead/chatInjected`，未覆盖中文/英文短问答、致谢、同会话先 Chat 后 Feature 后 Chat；
  - V13（`h7-05:118`）映射 `v11-v13/result.json`，仅覆盖 `sessionPlanBlocksWrite/sessionPlanOffReleases`，未覆盖 pin/use feature、普通“开始实施”、活动写期间切换、无 guard 组合、独立 Plan 命令/refine。
- **违反合同/验收**：§12.6（每条 V 登记实际 fixture、source commit、环境、raw event/receipt/artifact hashes、结果，含正负样例）、§12.8、V24/A32、V01/V02/V05/V06/V07/V13。
- **关闭条件**：将 `workflow-loader.test.ts`、`v07-invariants.test.ts` 纳入 a24-matrix 候选包测试并重跑（或映射到候选绑定的等价测试证据）；补齐 V02（8 个内置 ID 用户全局完整替换）、V05（YAML 诊断矩阵）、V06（custom workflow auto/use/pin）、V07（mandatory review/Direct write/Main reviewer/Complex/risk）、V01（100 轮且记录 rounds 并绑定 raw payload、多轮 Chat→Feature→Chat/致谢）、V13（Plan 场景）检查；在 b88fb0f 上重跑并重建 denominator/expected-evidence。

### R-SPEC-13 — P1 — HC09 Pi 1.8.0 延期使必做 HC09 验收未实际执行，但 expected-evidence 仍标 HC09 PASS
- **证据**：`docs/acceptance/2026-12-11-h7/expected-evidence.json:174-177` 将 HC09 标为 `PASS`；`docs/acceptance/2026-12-21-h7-02/hc09-version/result.json:19,39` 仅 `piVersion="1.9.1"`、`versionAtLeast180=true`；`approved-deferrals.md:8` 明确不在本次候选实际启动 Pi 1.8.0/H0 最低版本运行 HC09，推迟到生产切换前；计划 §12.1 HC09 要求“Pi 1.8.0 及 H0 确定的最低支持发布版本”，`docs/acceptance/2026-12-08-h0-v251/manifest.json:24` 记录 H0 最低支持 Pi 1.8.0；§12.5 要求 HC01–HC10 全量不得缺项；§12.8 要求延期不得违反必做验收。
- **违反合同/验收**：§12.1 HC09、§12.5、§12.8、V24。
- **关闭条件**：在 Pi 1.8.0/H0 最低支持版本实际运行 HC09 并绑定证据；或经用户批准正式修订 HC09 验收范围/计划，并将 expected-evidence/denominator 中 HC09 改为条件性/NOT_RUN（不得以 1.9.1 实测标 PASS）。

### R-SPEC-12 — P1 — 授权记录仍为待授权模板且未绑定证据清单，违反 H7-02 明确授权契约
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/model-authorization.md:11` 仍为“需要授权的模型”，`:22-26` 为“建议按阶段批准”及通用说明，缺少 `docs/acceptance/2026-12-11-h7/h7-02-authorization-scope.md:66-75` 要求的实际最大请求数、token/费用上限、显式子 Agent 授权、起止时间窗、fixture/证据目录及批准人记录；该文件未出现在 `expected-evidence.json` 的 H7-02 16 项 evidence 或 candidate fixtures 中；`approved-deferrals.md:12` 将“授权上限字段”延期。`h7-02-authorization-scope.md:75` 明确“No default cap is assumed; without these, H7-02 remains NOT_RUN”。虽然实际调用仅见 deepseek-v4.1-flash/luna/sol（在授权模型集合内），但授权记录本身仍不能证明本次运行/费用范围已被明确批准。
- **违反合同/验收**：§11.9 H7-02（用户明确授权真实模型）、§12.6/§12.8（已有授权须覆盖当前实际目标和费用范围；证据记录模型/授权来源）、`h7-02-authorization-scope.md:66-75`、V24。
- **关闭条件**：补记本次授权的实际模型集合、最大请求数、token/费用上限、子 Agent 授权、起止时间窗、fixture/证据目录、批准人/批准来源（若 2026-12-23 批准记录即授权来源，需明确引用并说明覆盖范围），将该文档纳入 H7-02 expected-evidence/candidate fixtures 哈希绑定；否则 H7-02 不得维持 PASS（或按 §12.8 重新取得用户对该必做契约的明确修订批准）。

---

## 三、P2 发现与已批准延期影响判断

### R-SPEC-08 — P2 — refresh.md 候选身份仍错误；convergence packed-e2e 仍绑定旧候选；延期清单两行晚于预检登记
- **证据**：`docs/acceptance/2026-12-21-h7-03/refresh.md:5` 写 `b88fb0f309d633e4dad7faf82a392fcc782d9645`（混合了 fd1e9ea 后缀），`:8` subagents tarball 写 `2f0c845d…`、gitHead `e3ab22cf…`，均非最终候选 `32a5c07a…`/`47b535fc…`；`candidate/result.json:20-26` 与 `review-checklist.md:6` 是正确的；`docs/acceptance/2026-12-21-h7-convergence/packed-e2e/result.json:6-19` 仍绑定 fd1e9ea/`1f1d4cea…`/`906f9768…`（虽然 a23-pack 在 b88fb0f 上覆盖 standard/complex）；`approved-deferrals.md` 的 R-EV-07/R-SPEC-12 与 R-SPEC-08 两行在 0a964a3（12:26:30）补入，晚于 H7-01 预检（11:22:10），预检时登记的延期清单不完整。
- **违反合同/验收**：§12.8（冻结候选身份/证据记录一致；预检前登记已批准延期项）、§12.5。
- **关闭条件**：修正 refresh.md 为 `b88fb0fd…` 与 subagents `32a5c07a…`/`47b535fc…`；刷新或归档 packed-e2e 结果并绑定最终候选；确保预检登记时的延期清单完整并记录补登记时间。

### R-SPEC-14 — P2 — R-EV-08 Collector 元数据延期影响 §12.5 必做证据登记
- **证据**：`approved-deferrals.md:11`；`preflight/workflow-tests.log` 无 argv/cwd/commit/时间；`preflight/workflow-tsc.exit` 内容为 `wftsc:0`；`refreshed/2026-12-11-h6/h6-02-packed.json`、`h6-05-inspect.json`、`offline-close.json`、`refreshed/2026-12-11-h5/ui/result.json`、`performance/current.json`、`long-300.json` 的键均无 argv/cwd/stdout/stderr/exit；§12.5 要求 Collector 记录 argv/cwd/exit/stdout/stderr/hash、被测 pack/config/fixture/model/环境。
- **违反合同/验收**：§12.5、§12.8、V24/A32。
- **关闭条件**：为 H7-01 tests/tsc 及上述仅 JSON 刷新证据补齐 Collector 字段并纳入 binding/expected-evidence；或通过用户批准的计划修订明确缩减 §12.5 要求并对受影响证据标注。

### R-SPEC-15 — P2 — R-SEC-09 延期保留 finalize lease 窗口，影响 §8.5/A16/HC04 连续租约契约
- **证据**：`approved-deferrals.md:10`；`src/integrations/host.ts:2178-2261` 在获取 finalize lease 前完成 inspectWorkspace、snapshot drift、final review package、Gates 校验并执行 `BEGIN_FINALIZE`（`:2261`），随后 `:2266` 才 `tryAcquire` finalLease；`packageFor` 的 lease 只覆盖 package 创建；窗口内并发 Gate 活动仍可能发生；A16/HC04/§8.5 要求冻结/检查/审查/最终收尾持 lease 直至证据 durably 落盘。
- **违反合同/验收**：§8.5、A16/HC04、§12.8 延期不得影响必做契约。
- **关闭条件**：将最终校验、`BEGIN_FINALIZE`、finalize 与证据落盘纳入同一连续 Gate lease 并按序释放；补窗口内并发 Gate 活动/漂移负测；或取得用户批准的计划修订明确接受该窗口并记录风险分析。

### R-SPEC-16 — P2 — R-SEC-08 延期保留产品包 autoBugFix 分支，与 §11.11 正式包不注册该分支冲突
- **证据**：`approved-deferrals.md:9`；`src/integrations/host.ts:349-350,1767,1776-1777`；`bundle/index.js` 含 4 处 `autoBugFix`；`index.ts` 未注入 `autoBugFix`（已验证，生产入口不可达）；§11.11 明确“正式产品包不注册独立的 dev/test/e2e/autoBugFix 执行分支”。非 coding `COMPLETE` 绕过 finalizing（`reducer.ts:329-340`、`host.ts:2391`），但 writing/plan 不打开 runtime owner/workspace（`host.ts:842,879` 均限定 `mode === 'coding'`），故其 retain/owner close 实际为 N/A；延期表中“writing/plan 收尾证据不完整”的表述应澄清。
- **违反合同/验收**：§11.11（正式产品包禁止 autoBugFix 执行分支）、§12.8 延期不得影响必做契约；C-02/C-03 残留。
- **关闭条件**：从 host/产品 bundle 移除或隔离 `autoBugFix` 分支（或证明构建期消除）并补不可达负测；为非 coding 完成明确 N/A receipt 或统一走 finalizing；重跑受影响证据。

> 关于 R-SPEC-08 的旧 H5 crash 历史改写（`approved-deferrals.md:13`）：当前 denominator/expected-evidence 仅引用 `refreshed/`，旧目录不参与当前候选验收，因此该项作为历史归档瑕疵可接受延期；但 §12.8“保留历史证据原始 candidate 和 hash”要求仍被违反，建议后续归档时恢复原始版本。

---

## 四、总体判定

**NOT_READY**。候选包身份、tarball/bundle/validator 一致性、H7-01 预检、H7-02 真实模型与刷新证据的最终候选绑定、§11.11 生产单一执行链、§9.2 Red 报告契约、HC02/A23 负向覆盖均已核实通过；但仍有未关闭的 P1 发现（R-SPEC-01 C-16/H3-03 缺候选绑定回归且台账仍 open、R-SPEC-02 P0/P1 与历轮 finding 缺 §12.8 逐项独立关闭记录、R-SPEC-05 V02/V05/V06/V07 等映射仍不覆盖验收场景、R-SPEC-12 授权记录缺必填字段且未绑定、R-SPEC-13 HC09 Pi 1.8.0 必做验收未实际执行却标 PASS），以及多项已批准延期（R-SEC-09 连续 lease 窗口、R-SEC-08 产品包 autoBugFix 分支、R-EV-08 Collector 元数据）经复核仍触及 §8.5/A16/HC04、§11.11、§12.5 必做契约，不能按“不影响必做契约”直接接受。`H7-03/A32/V24` 应继续保持 `NOT_RUN`。

**confidence: 0.86**