## H7-03 最终候选 fd1e9ea 规格/验收独立复审（spec）

**结论：NOT_READY**

复审对象：workflow `fd1e9ea309d633e4dad7faf82a392fcc782d9645`（tarball `1f1d4cea…a6bb3bf`，bundle `906f9768…8ddc13`，subagents `e3ab22cf`，gate `bb4af819`）。只读审查，未修改文件、未运行付费模型。

---

### 一、已核对通过项（依据）

- **候选身份与源码一致**：tarball 内 `package/src` 与 HEAD `src` 逐文件一致（diff 0），`package/package.json` 一致；tarball 内 `bundle/index.js` SHA-256 = `906f9768…`，与 `candidate/result.json:20` 一致；tarball 内 `src/release/validate.ts` 与 HEAD 一致（diff 0），上一轮 R-SPEC-10 已关闭。114 个 fixture 哈希中 113 个与当前文件匹配，仅 expected-evidence 不一致（见 R-SPEC-07）。
- **Validator**：以 HEAD `src/validate-cli.ts` 只读运行 `--phase candidate --manifest docs/acceptance/2026-12-11-h7/expected-evidence.json` 得 110 PASS / 0 FAIL / 3 NOT_RUN（仅 H7-03、A32、V24 为 `independent_review_pending`）；`--phase preflight` 为 PASS。H7-04 保持 production NOT_RUN。
- **H7-01 预检**：`preflight/h7-01-binding.json` 生成于 `2026-12-23T02:14:42Z`，晚于最新刷新证据（H7-02 a24-matrix `02:12:13Z`）；11 项 artifacts 哈希全部匹配；workflow tests 269/269 PASS、subagents tests 589/589 PASS、workflow/subagents tsc exit 0。
- **H7-02 证据绑定**：`docs/acceptance/2026-12-21-h7-02/**/result.json` 及 routing/a27 等全部 `binding.candidateHead=fd1e9ea…`、`workflowLoaded=true`、`loadedWorkflowBundleSha256=906f9768…`；真实模型 Feature Simple（d2-feature）、Complex 两 Task（d2-complex）、Bug（d2-bug）、Writing、Investigation、Chat/Plan、Dual-Pass/Conflict（luna+sol）、Host Dual-Pass、long-check、routing 64/64 ×2、a24-matrix、a23-scope 均 `allPassed=true`。
- **刷新证据绑定**：`2026-12-21-h7-03/refreshed/` 25 个带 binding 的 JSON 全部 `candidateHead=fd1e9ea…`、`workflowLoaded=true`、loaded bundle SHA 为 `906f9768…`；刷新/专项探针（h5-performance、h6-01/02/04/05、h6-offline-close、h4-02、h2-a34、h5-01、h5-02-crash-matrix 等）已改为 `resolveCandidateBundles` 加载候选 tarball 并记录 loaded 路径/SHA。
- **上轮 R-SPEC 已关闭项**：R-SPEC-03（H7-02 探针加载冻结 tarball 并记录 loaded 路径/SHA，含 routing/complex-variant/a30-candidate）、R-SPEC-04（刷新/专项探针加载候选包）、R-SPEC-06（预检晚于证据、测试日志在最终候选重跑、artifacts 哈希匹配）、R-SPEC-09（审查清单 mtime 10:14:14 早于 binding 10:14:42，内容含风险领域/验收 ID/支持边界/缺陷台账/无批准延期项）、R-SPEC-10（tarball 与 HEAD validator 一致）、R-SPEC-11（a30-candidate 由探针直接产出 loaded 绑定，packages 哈希与候选 tarball 一致）。

---

### 二、未关闭的 P1 阻断发现

#### R-SPEC-01 — P1 — C-16/C-17 仍为 open P2 且无批准延期，C-17 影响必做契约
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/defects.md:22-23`（C-16、C-17 `open`）；`docs/acceptance/2026-12-21-h7-03/review-checklist.md:13`（“已批准延期项：无”），仓库无 accepted-deferred 批准记录。
- **具体必做缺口**：
  - HC09：`docs/acceptance/2026-12-21-h7-02/hc09-version/result.json` `piVersion="1.9.1"`，仅 `versionAtLeast180`；`probes/h7-02-hc09-version.mjs:101` 只对当前安装版本做数值比较，未在 Pi 1.8.0 / H0 最低支持版本（`docs/acceptance/2026-12-08-h0-v251/manifest.json:24` 记录 Pi 1.8.0）实际复验。计划 §12.1 HC09 要求“Pi 1.8.0 及 H0 确定的最低支持发布版本”。
  - HC02：`probes/h1-parent-probe-v251.mjs:100-200` controls 仅有 `staleEpochRejected`（`:180`）、`resumeNewAttempt`/`historicalInspect`/`newInspect`（`:155-157`），没有以旧 attemptId 发起控制并断言拒绝的负测；`hc02-controls/result.json` checks 列表亦无该项。计划 §12.1 HC02 要求“旧 Attempt 与新 Attempt 竞态”。
  - A23：`probes/h7-05-candidate-denominator.mjs:81` 仅将 A23 映射到 `a23-pack/result.json` 与 `d2-bug/result.json`；`docs/acceptance/2026-12-11-h7/candidate/denominator/A23.json` 未纳入 `2026-12-21-h7-02/a23-scope/result.json`（其 checks 已含 `scopeViolationCovered`/`packageDriftCovered`/`weakenedInputCovered`/`repairLoopCovered` 等负向场景）。C-17 中 dual-pass 类 `workflowLoaded:false` 已在最终候选修复，但上述三项仍在。
  - C-16：`src/integrations/sdd-host.ts:186-189` 返回的 evidence 仅保留 `red {exitCode,stderrHash,stderr}`、`green {exitCode}`、`package`，缺 `definition`/`report`/`regression`；`docs/acceptance/2026-12-10-h3/h3-03-packed-sdd/result.json` 中 red/green 对象亦只有 `exitCode/stderr/stderrHash`，且 H3-03 未在最终候选刷新。
- **违反合同/验收**：§12.8（未批准 P2 继续处理；P2 延期须记录影响/范围/理由并获批准且经独立 Reviewer 确认不影响必做契约）、V24、HC09、HC02、A23、§9.2/H3。
- **关闭条件**：补齐 HC09 在 Pi 1.8.0/H0 最低支持版本的真实执行证据、HC02 旧 attemptId 拒绝负测，并将 `a23-scope` 负向证据绑定进 A23；修复 C-16 的 sdd-host evidence 字段并在最终候选复验；若仍需延期，提交含影响/范围/理由/批准记录的正式延期表并由独立 Reviewer 复核确认不影响必做契约；同步更新 `defects.md`。

#### R-SPEC-02 — P1 — C-01..C-15 与历轮 H7-03 发现仍缺独立关闭记录
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/defects.md:7-21`（C-01..C-15 均为 `resolved（待独立复核）`）、`:30-47` 与 `:67-108`（675a641/64d757f 各轮 R-SEC/R-IMPL/R-SPEC/R-EV 发现及“第三轮修复（代码层，待重冻结与独立复核）”）；无按 finding 的“责任仓/修复提交/回归证据引用/独立复核结论”关闭记录。`docs/acceptance/2026-12-21-h7-03/review/` 仅存 675a641 与 64d757f 的 NOT_READY 报告，无 fd1e9ea 的独立关闭结论。
- **违反合同/验收**：§12.8（每个 finding 使用稳定 ID，登记复现入口、违反契约及验收 ID、严重度、候选与证据、关闭条件、责任仓、修复提交、回归证据引用、独立复核结果；缺证据或实施者自报修复不关闭；P0/P1 必须由独立 Reviewer 确认后标 resolved）、H7-03 Exit、V24、A32。
- **关闭条件**：在最终候选 fd1e9ea 上为 C-01..C-15 及历轮全部 P0/P1 finding 形成逐项关闭记录（修复提交、回归证据路径与哈希、四路独立 Reviewer 结论）；所有 P0/P1 独立确认关闭后方可更新台账状态。

#### R-SPEC-05 — P1 — V01–V13 分母映射仍与场景不符，H1/H3/H4-05 缺刷新或依赖闭包证明
- **证据**：
  - `probes/h7-05-candidate-denominator.mjs:106`：V01–V13 全部返回同一组四个文件（`refreshed/2026-12-10-h2/v10-v12`、`v11-v13`、`v12-reverse`、`v20-ab`）；实测 `denominator/V01.json`、`V02.json`、`V05.json`、`V06.json`、`V07.json`、`V08.json`、`V09.json`、`V10.json`、`V13.json` 的 `sourceEvidence` 完全相同。四份结果的 checks 仅覆盖 `activeRunCreated/sameBatchEditBlocked/ordinaryInputKeptRun/cancelApplied/newGoalCreatedNewRun`、`autoInline*/sessionPlan*`、`bashBlocked/managed*Blocked`、`baselineRounds/workflowRounds/noManagedRuns/noExtraPrompt/boundedOverhead/chatInjected`，未覆盖 V02（8 个默认定义及三层可信来源替换）、V05（坏 YAML/未知 ID/重复/merge 诊断）、V06（自定义 Workflow）、V07（删除 mandatory review/Main 自审/Direct write/降低风险）、V08（定义/Skill 漂移）、V09（selector/use/pin 语义）以及 V01 的 100 轮 Chat/致谢场景。
  - `docs/acceptance/2026-12-21-h7-03/refreshed/` 仅有 `2026-12-10-h2`、`2026-12-11-h4/fanout-dispatch`、`2026-12-11-h5`、`2026-12-11-h6`，无 H1/H3 刷新目录；`refresh.md` 与 `review-handoff.md` 无 H1/H3/H4-05 的依赖闭包等价分析或独立复核复用记录。`git diff --stat 64d757f..fd1e9ea` 显示 `src/integrations/host.ts`、`coding-loop.ts`、`production-evidence.ts`、`runtime-ports.ts`、`sdd-host.ts`、`src/core/gates.ts`、`reducer.ts`、`src/execution/managed-check.ts`、`serial-sdd.ts`、`src/evidence/approval.ts`、`check.ts`、`review-package.ts` 均变更，且 subagents gitHead 由 `0e26e9c…` 变为 `e3ab22cf…`，按 §12.8 无法证明依赖闭包未受影响时应按受影响处理。
- **违反合同/验收**：§12.8（变更影响复验；无法证明依赖闭包未受影响按受影响处理；旧证据复用须有冻结规则及独立复核记录）、A01–A20、V01–V22、A32/V24。
- **关闭条件**：为 V01–V13 提供真正覆盖各自验收场景的候选绑定证据映射（或把 H4-05 等对应 fixture 在最终候选重跑）；在最终候选重跑 H1/H3/H4-05 及其他受影响产品 fixture，或提交逐项依赖闭包等价证明及独立复核复用记录；重建 denominator 并移除不相关映射。

---

### 三、P2 发现

#### R-SPEC-07 — P2 — 候选冻结记录中 expected-evidence 哈希已过期（回归）
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:217` 记录 `docs/acceptance/2026-12-11-h7/expected-evidence.json` SHA-256 为 `0da971027d…1ea5`（等于 fd1e9ea 提交时版本），而当前文件实测为 `d5147ab4acde199ff9bcf9e107de7796f8fb5a69f85357796b2a40d873a3bf48`。冻结记录 `generatedAt=2026-12-23T01:46:55Z` 早于证据重跑（01:52–02:12Z）与 denominator 重新生成 expected-evidence（02:14:42Z，提交 `faf96d2`）。其余 113 个 fixture 哈希均匹配。
- **违反合同/验收**：§12.8（冻结候选须记录 expected-evidence 清单 hash；冻结凭据须与实际候选/清单对应）、A32/V24。
- **关闭条件**：将最终 expected-evidence.json 哈希更新到 `candidate/result.json` fixtures（或重新冻结候选并同步所有哈希），确保冻结记录与实际校验清单一致。

#### R-SPEC-08 — P2 — 旧 H5 crash 历史证据再次被改写为中间候选，刷新说明不实
- **证据**：`docs/acceptance/2026-12-11-h5/crash/matrix.json` 与 `h1-parent-crash/result.json` 当前 `binding.candidateHead=0e0d130e…`、`workflowLoaded=false`；`git log -- docs/acceptance/2026-12-11-h5/crash/matrix.json` 显示 `08e9826` 恢复历史证据（原 26cb2d8）后又被 `d12b460` 覆盖为 0e0d130。`docs/acceptance/2026-12-21-h7-03/refresh.md:15` 声称“旧候选证据原文件保留原路径、原 candidate 与 hash，不改写历史绑定”，与事实不符。该目录已不被当前 denominator/expected-evidence 引用（引用均为 `refreshed/` 路径）。
- **违反合同/验收**：§12.8（保留历史证据的原始 candidate 和 hash；禁止改写历史绑定）、V24。
- **关闭条件**：将 `2026-12-11-h5/crash` 恢复为原始历史版本（或归档到明确历史目录并记录），新运行只保留在 `refreshed/`；修正 `refresh.md` 中不实声明。

#### R-SPEC-12 — P2 — H7-02 真实模型授权记录仍缺实际批准字段且未绑定证据清单
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/model-authorization.md:22-26` 仍为“建议按阶段批准”及通用说明，缺 `docs/acceptance/2026-12-11-h7/h7-02-authorization-scope.md:66-73` 要求的实际最大请求数、token/费用上限、子 Agent 授权、显式起止时间窗、fixture/证据目录与批准人记录；该文档未出现在 `expected-evidence.json` 或 `candidate/result.json` fixtures 中（无授权哈希绑定）。
- **违反合同/验收**：§11.9 H7-02（用户明确授权真实模型）、§12.8（授权须覆盖当前实际目标和费用范围）、V24。
- **关闭条件**：补充本次真实模型授权的模型集合、请求/费用上限、起止时间窗、fixture/evidence 目录及用户批准记录（或指明已有批准来源），并将授权文档纳入 H7-02 evidence/expected-evidence 哈希绑定；无有效授权时不得维持 H7-02 PASS。

---

### 四、上轮 R-SPEC-01..12 复核状态

- R-SPEC-01：**未关闭**（C-16/C-17 open、无批准延期；HC09/HC02/A23/C-16 缺口仍在）。
- R-SPEC-02：**未关闭**（C-01..C-15 及历轮 P0/P1 缺独立关闭记录）。
- R-SPEC-03：**已关闭**（H7-02 探针加载冻结 tarball，全部证据带 loaded 路径/SHA）。
- R-SPEC-04：**已关闭**（刷新/专项探针加载候选 tarball，25 份 refreshed JSON 绑定 fd1e9ea + loaded SHA）。
- R-SPEC-05：**部分修复，未关闭**（A01–A20、V14–V22 已改为场景映射；V01–V13 仍共用四个 H2 文件；H1/H3/H4-05 未刷新且无依赖闭包证明）。
- R-SPEC-06：**已关闭**（预检晚于最新证据；269/269、589/589、tsc 0；artifacts 哈希匹配）。
- R-SPEC-07：**回归，未关闭**（P2，expected-evidence 哈希过期）。
- R-SPEC-08：**部分修复，P2 残留**（历史审查身份已恢复为 675a641/64d757f 并标注历史；但旧 H5 crash 证据再次被 0e0d130 覆盖，refresh.md 声明不实）。
- R-SPEC-09：**已关闭**（审查清单早于预检登记，内容完整）。
- R-SPEC-10：**已关闭**（tarball 内 validator/源码与 HEAD 一致）。
- R-SPEC-11：**已关闭**（a30-candidate 由探针产出 loaded 绑定，packages 哈希匹配候选）。
- R-SPEC-12：**未关闭**（P2，授权记录字段/绑定仍缺）。

### 五、最终判定

**NOT_READY**。候选包身份、tarball/bundle/validator 一致性、H7-01 预检、H7-02 真实模型与专项证据的最终候选绑定、刷新探针的候选包加载均已核实通过；但存在未关闭的 P1 发现（R-SPEC-01 C-16/C-17 未批准且 HC09/HC02/A23/C-16 影响必做契约、R-SPEC-02 缺独立关闭记录、R-SPEC-05 V01–V13 映射弱且 H1/H3 无刷新/闭包证明）及 P2（R-SPEC-07/08/12），不满足 §12.8“无未解决 P0/P1、延期均已批准且不影响必做契约、审查记录完整”的候选通过条件。`H7-03/A32/V24` 应继续保持 `NOT_RUN`。