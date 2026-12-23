H7-03 证据/发布独立复审报告（最终候选 fd1e9ea，evidence 角色）

结论：NOT_READY

本次仅只读核对，未修改任何仓库文件，未运行付费模型；运行了只读 candidate/preflight validator。候选身份、tarball/bundle 哈希、fixtures 114 项覆盖、denominator/expected-evidence 哈希与 108 项候选分母、H7-02 真实模型调用与专项结果基本成立，但刷新/专项证据仍存在自报 workflowLoaded、仓库 src/worktree 实现混入、host-dual-pass 单模型双审、H7-01 预检时序倒置、HC09/HC02 必做证据缺口以及冻结记录 manifest 哈希过期等 §12.8/§12.5 问题，故不能判定 READY。

## Findings

R-EV-01（P1）刷新/专项证据未真正加载冻结候选包，workflowLoaded 为自报，部分脚本仍从仓库 src/worktree 取实现

- 文件:行/证据路径：
  - `probes/h7-candidate-binding.mjs:43-47,69`：`resolveCandidateBundles` 仅解包并构造 `loaded` 对象，`candidateBinding` 以 `loaded?.workflow !== undefined` 直接写 `workflowLoaded: true`，未验证实际加载。
  - `probes/h5-01-ui-gallery.mjs:7,19-21,54`：解包候选包但只 import pi-ui tarball（StatusLine/TodoView/displayWidth），从未加载 workflow/subagents/gate bundle，却写入 `workflowLoaded:true` 与候选 loaded 路径；结果 `docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/ui/result.json` 是 A25/A26/UI01–UI15/V21 及 HC09 feasibility 的 sourceEvidence。
  - `scripts/h5-performance.mjs:4,14,21`：从仓库工作树 import `../src/performance/benchmark.ts`，`resolveCandidateBundles` 仅用于填充 binding；`refreshed/2026-12-11-h5/performance/current.json`、`long-300.json` 记录 `workflowLoaded:true` 与候选 loaded 路径，作为 V22 sourceEvidence。
  - `scripts/h6-offline-close.mjs:5-7,29-30`：import 仓库 `../src/storage/store.ts` 及兄弟仓库 `../../pi-subagents/src/storage/owner-store.ts`、`../../pi-subagents/src/worktree/managed.ts`；`refreshed/2026-12-11-h6/offline-close.json` 记录 `workflowLoaded:true`，作为 A28/V23 sourceEvidence。
  - `probes/h7-02-a27-runtime.mjs:10-14,16-28`：实际性能测量使用兄弟仓库 worktree `.h7-runtime-candidate-e3ab22cf6c71`（结果 `a27-runtime.json` 的 `current.path`），未加载候选 tarball；默认候选路径仍指向旧 `docs/acceptance/2026-12-11-h7/candidate/result.json`（旧候选 workflow 8596471 / subagents 0e26e9c），当前 `a27-runtime.json` 仅因外部 env 才绑定 fd1e9ea。
- 违反合同：§12.8（H7-02 产品探针须实际安装/加载指定冻结 tarball，禁止从仓库 src 或未冻结 checkout 获得被测实现，记录实际 loaded bundle）；§12.5；R-SPEC-04/R-EV-02；A25/A26/UI01–UI15/V21/V22/A28/V23/A27/HC09；V24/A32。
- 关闭条件：将上述脚本/探针改为从候选包解包目录 import/加载被测实现；不加载 workflow 的纯 UI 组件探针降级为组件证据或移出强制产品 sourceEvidence；`candidateBinding` 仅在真实 load 成功后置 `workflowLoaded:true`（或 validator 校验 `loadedWorkflowBundleSha256` 与候选 bundle 一致并拒绝仅解包即声明）；`a27-runtime` 默认候选路径改为 convergence candidate 并明确测量对象；在最终候选重跑受影响 refreshed/H7-02 证据并重建 denominator/expected-evidence。

R-EV-02（P1）Host Dual-Pass primary/independent 使用同一模型 deepseek-v4.1-flash，与授权映射 luna/sol 及双模型独立审查不符

- 文件:行/证据路径：
  - `probes/h7-02-host-dual-pass.mjs:33-37,38,108`：定义了 `primaryModel`（luna）/`independentModel`（sol）但从未使用；写入 `agents/reviewer.md` 的模型默认为 `H7_HOST_REVIEW_MODEL ?? 'zkdn-ds-proxy/deepseek-v4.1-flash'`，primary/independent 共用同一 reviewer agent。
  - `docs/acceptance/2026-12-21-h7-02/host-dual-pass/result.json:17,29,61`：顶层 `model` 为 `zkdn-ds-proxy/deepseek-v4.1-flash`，两条 `hostReviews` 的 `model` 均为 `task-reviewer`；`stdout.txt` 仅出现 deepseek-v4.1-flash，未出现 luna/sol。
  - `docs/acceptance/2026-12-21-h7-convergence/model-authorization.md:16-17`：声明 Host Dual-Pass primary 为 `openai-codex/gpt-6-luna`，independent/primary 为 `openai-codex/gpt-6.1-sol`，并注明“需与 luna 不同模型”。
- 违反合同：§12.6（至少两个真实支持模型配置与真实授权）；V17（fresh blind 独立审查与独立反证）；H7-02；`model-authorization.md` fixture-模型映射；EV-H7-05。
- 关闭条件：让 primary/independent 使用授权且不同的真实模型（或记录经用户批准的映射变更），在结果中记录每个 reviewer 的真实 model/provider；在 fd1e9ea 上重跑 host-dual-pass，更新 denominator/expected-evidence 哈希。

R-EV-03（P1）H7-01 预检与审查清单时序倒置：最终预检晚于全部 H7-02/刷新证据，清单在预检后更新

- 文件:行/证据路径：
  - `docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json:3`：`generatedAt=2026-12-23T02:14:42.128Z`；`preflight/architecture.json:2`：`02:14:38.851Z`；`workflow-tests.log` mtime `02:08:48Z`，`subagents-tests.log` mtime `02:10:58Z`。
  - H7-02 证据：`docs/acceptance/2026-12-21-h7-02/a24-matrix/result.json:4` `generatedAt=02:12:13.819Z`；`d2-complex/result.json:53` `02:07:47.476Z`；`long-check/result.json:16` `02:06:17.702Z`；routing sol `02:05:11.513Z`；刷新证据集中 `01:47–01:49Z`。即全部 H7-02/刷新证据早于最终 H7-01 预检。
  - `docs/acceptance/2026-12-21-h7-03/review-checklist.md:14` 及 commit faf96d2（2026-12-23 02:15:03Z）：fd1e9ea 时清单仍为 64d757f 内容，清单在最终预检之后才更新并写入“H7-01 预检已在最终候选上重新执行并刷新”。
- 违反合同：§11.9（H7-02 依赖 H7-01）；§12.8（在 H7-01 预检前登记审查清单、风险领域、验收 ID、支持边界、缺陷台账、批准延期）；R-SPEC-06/R-EV-04 关闭条件；H7-01/H7-02/V24/A32。
- 关闭条件：在冻结候选的干净 checkout 上先完成 H7-01 preflight（architecture/performance/tests/tsc）并冻结审查清单与 binding，再运行 H7-02/刷新证据；最终 binding 生成后不得再改写被覆盖证据；随后重建 denominator/expected-evidence 并重跑 validator。

R-EV-04（P1）HC09 证据仅 Pi 1.9.1，未覆盖 Pi 1.8.0/H0 最低支持版本；HC02 旧 attemptId 拒绝缺失；C-17 open 且无批准延期

- 文件:行/证据路径：
  - `docs/acceptance/2026-12-21-h7-02/hc09-version/result.json:19`：`piVersion: "1.9.1"`；checks 仅 `versionRecorded/versionAtLeast180/candidateLoaded`，未测试 Pi 1.8.0 或 H0 确定的最低支持版本。
  - `docs/acceptance/2026-12-07-h0/contract-matrix.md:69`：HC09 `NOT_RUN`，“最低支持版本未冻结；1.8.0 已实测”；`docs/acceptance/2026-12-08-h0-v251/manifest.json:24` 记录 Pi 1.8.0。
  - `docs/acceptance/2026-12-21-h7-02/hc02-controls/result.json`：checks 含 `staleEpochRejected`、`reattachAttachedRejected` 等，但无旧 attemptId 拒绝项；`probes/h7-02-hc02-controls.mjs` 与 `probes/h1-parent-probe-v251.mjs` 未覆盖 oldAttempt 拒绝。
  - `docs/acceptance/2026-12-21-h7-convergence/defects.md:23`：C-17 仍 `open`；`docs/acceptance/2026-12-21-h7-03/review-checklist.md:13`：`已批准延期项：无`。
- 违反合同：HC09（Pi 1.8.0 及 H0 确定的最低支持发布版本）；HC02（旧 Attempt 与新 Attempt 竞态拒绝）；§12.8 退出条件（未解决 P2 须处理或经批准延期）；V24/A32。
- 关闭条件：补充 Pi 1.8.0/最低支持版本真实兼容证据与 HC02 旧 attemptId 拒绝负测，绑定 fd1e9ea；或由用户/授权发布负责人正式批准延期并记录影响分析、独立复核；否则 HC09/HC02 不应记为 PASS。

R-EV-05（P2）candidate/result.json 冻结记录中 expected-evidence.json 哈希已过期

- 文件:行/证据路径：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:217` 记录 `docs/acceptance/2026-12-11-h7/expected-evidence.json` 哈希 `0da971027d65a48d4d839278b1ec3d4c65193ffd43ee23e48fb1b526982b1ea5`；当前实际文件 SHA-256 为 `d5147ab4acde199ff9bcf9e107de7796f8fb5a69f85357796b2a40d873a3bf48`（faf96d2 重新生成；fd1e9ea 时为 0da971）。其余 113 项 fixture（96 个 probes + 17 个 scripts）哈希均与当前文件一致。
- 违反合同：§12.8（记录 fixture/probe 版本与 expected-evidence 清单 hash；冻结凭据与实际 manifest 一致）；R-SPEC-07/R-EV-09；V24/A32。
- 关闭条件：在最终 evidence/denominator 冻结后重新生成或更新 candidate result.json 的 fixtures（或把最终 manifest 哈希登记进冻结记录），确保与 validator 实际加载的 expected-evidence 一致，并重跑 candidate validator、同步引用。

R-EV-06（P2）refreshed crash 目录仍残留旧候选脏状态 inventory.json，matrix 仅弱校验

- 文件:行/证据路径：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/inventory.json:2-8`：`generatedAt=2026-12-11T04:55:28.310Z`，workflow `gitHead=1b93dfcd7fa2f441bf26646130e6d9eb66b407d2`、`dirty:true`、`allClean:false`（后续字段 workflow sha `073bc5bd…`，非候选 `1f1d4ce…`）；`refreshed/2026-12-11-h5/crash/matrix.json:17` 引用 `"inventory": "inventory.json"`；`probes/h5-02-crash-matrix.mjs:68` 的 `inventoryAllHashes` 只校验 64 位十六进制，未校验候选哈希/干净状态。
- 违反合同：§12.8（证据来源/候选身份，禁止旧候选/脏状态混入）；C-12；R-EV-05/EV-H7-08；A01–A20/V24。
- 关闭条件：在 fd1e9ea 干净 checkout 上重新生成 inventory（绑定候选包哈希且 `allClean:true`）或删除该旧文件；matrix/validator 校验 inventory 哈希与候选绑定；重跑 crash matrix 并重建 denominator/manifest（若被引用）。

R-EV-07（P2）模型授权记录仍为待授权模板，缺 required fields 且未纳入 manifest

- 文件:行/证据路径：`docs/acceptance/2026-12-21-h7-convergence/model-authorization.md:9,11-27`：第 9 行声称“仅使用已授权…”，但第 11–27 行仍是“需要授权的模型”“建议按阶段批准”“授权时请明确选择 luna+sol 还是 luna+terra”等请求/建议文本；缺 `docs/acceptance/2026-12-11-h7/h7-02-authorization-scope.md` 要求的最大请求数、token/费用上限、起止时间窗、fixture/证据目录、批准人/批准记录。`expected-evidence.json` 的 H7-02 evidence 列表（16 项）及 candidate fixtures 均未包含该文件。
- 违反合同：§12.6（真实模型执行需明确用户授权）；§12.8（已有授权覆盖当前实际目标和费用范围）；`h7-02-authorization-scope.md`；EV-H7-04；H7-02/V19/V20/V24。
- 关闭条件：补记本次真实模型授权（模型集合、最大请求/费用上限、时间窗、fixture/证据目录、批准人/批准记录），绑定最终候选并纳入 expected-evidence/H7-01 或 H7-02 manifest 哈希；确认实际调用仅限授权模型（当前证据仅见 deepseek-v4.1-flash、luna、sol，未见 terra 或未授权模型）。

R-EV-08（P2）H7-01 tests/tsc 与多条刷新证据缺 Collector 元数据，无法证明在最终候选干净源码运行

- 文件:行/证据路径：`docs/acceptance/2026-12-11-h7/preflight/workflow-tests.log:407-414`、`subagents-tests.log:603-610` 仅有 node test 计数，无 argv/cwd/commit/时间；`preflight/h7-01-binding.json` 的 artifacts 仅记录哈希，`workflow-tsc.exit`/`subagents-tsc.exit` 内容为 `wftsc:0`/`satsc:0` 等标签。JSON-only 刷新证据（`refreshed/2026-12-11-h6/h6-02-packed.json`、`h6-05-inspect.json`、`h6-04/result.json`、`refreshed/2026-12-11-h5/ui/result.json`、`performance/current.json`、`long-300.json`、`refreshed/2026-12-11-h6/offline-close.json`）无 stdout/argv/cwd/exit 记录；其中 ui、h6-02、h6-05、h6-04 与旧候选结果忽略 binding/generatedAt 后内容相同，无法仅凭当前记录独立证明重跑。
- 违反合同：§12.5（Collector 记录 argv/cwd/exit/stdout/stderr/hash、被测 pack/config/fixture/model/环境）；§12.8；EV-H7-06/EV-H7-07；H7-01/V24。
- 关闭条件：在最终候选干净 checkout 上重跑 tests/tsc 与相关刷新探针，记录 argv/cwd/commit/候选 hash/exit/stdout/stderr/时间（或 collector 记录）并纳入 binding/expected-evidence；对仅 JSON 且与旧结果同内容的条目补齐原始日志或重新运行。

## 已核对通过项

- 候选包身份：workflow tarball `1f1d4cea…3bf`、bundle `906f9768…c13`、subagents `2f0c845d…f12`、gate `a8b440a1…16d`、todo `82b59e0e…01d` 与 `candidate/result.json`、review-handoff 一致；tarball 内 bundle/package.json 哈希与记录一致；workflow tarball 内 src 文件与 fd1e9ea 树逐文件哈希一致；subagents/gate/todo tarball 文件与对应候选 gitHead 一致。
- fixtures 114 项覆盖：96 个 `probes/*.mjs` + 17 个 `scripts/*.mjs` + `expected-evidence.json` 全部在 fixtures 中，probes/scripts 113 项哈希均匹配；仅 expected-evidence 哈希过期（R-EV-05）。
- denominator/expected-evidence：108 个 denominator 全部 `PASS`、`candidateBound=true`，sourceEvidence/feasibilityEvidence 哈希 0 缺失/0 失配；expected-evidence 114 项证据哈希 0 缺失/0 失配，状态为 110 PASS / 3 NOT_RUN（H7-03、A32、V24），H7-04 production NOT_RUN。
- validator（只读）：candidate `ok=false`，PASS=110/FAIL=0/NOT_RUN=3，blockers 仅 H7-03/A32/V24 的 `independent_review_pending`；preflight `ok=true`，PASS=1。
- H7-02 真实模型/专项：d2-feature/d2-bug/d2-complex 的真实子 Agent 调用可见（例如 d2-feature 的 task tool_execution_update 记录 `modelRequests:1,input:1570,output:74` 与 deepseek-v4.1-flash）；routing luna/sol 各 64/64，fixtures 64（zh 25/en 29/mix 10）；dual-pass/dual-conflict 为 luna+sol 且带 usage；managed-writing（deepseek）、managed-investigation（luna）、chat-plan（luna）有真实 usage；long-check checkMs=305036（≥300s）且有 usage；hc-host/hc02/hc03/hc05/hc09/hc-gate-negatives/abnormal/complex-variant/a23/a24/a27/a30 结果均 allPassed 且绑定 fd1e9ea。实际模型仅见 deepseek-v4.1-flash、luna、sol，均在授权清单列出的模型集合内。
- 旧候选/手工改绑定：当前 H7-02、refreshed、preflight、denominator、expected-evidence 中 180 处 `candidateHead` 全部为 fd1e9ea；`sourceCommit` 仅见 fd1e9ea；未发现绑定字段被手工改写的直接证据；但 refreshed crash 目录残留旧候选 inventory（R-EV-06），a27-runtime 探针默认路径仍回旧候选（R-EV-01）。
- C-16/C-17 判定：`defects.md:22-23` 仍为 open P2，`review-checklist.md:13` 明确无已批准延期。C-17 的 HC09/HC02 缺口已由 R-EV-04 证实影响必做契约，必须修复或取得正式批准延期；C-16（`sdd-host` 持久化证据字段）亦无独立关闭记录或批准延期，按 §12.8 不能进入 READY。证据复审不能替代独立关闭。

最终判定：NOT_READY。R-EV-01/02/03/04 为 P1 阻断项；R-EV-05/06/07/08 为需处理的 P2/证据契约项。H7-03、A32、V24 应继续保持 NOT_RUN，待上述问题修复并重新冻结、重跑和独立复核后再判定。