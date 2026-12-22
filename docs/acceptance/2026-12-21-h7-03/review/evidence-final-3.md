# H7-03 证据/发布独立复审报告（最终候选 `64d757f`）

**最终判定：NOT_READY**

本次仅只读核对：未修改仓库文件、未运行付费模型；运行了只读 candidate/preflight validator。结论：tarball/bundle 身份与 expected-evidence/denominator 哈希绑定基本正确，但证据候选绑定、探针冻结、H7-01 预检时序、已冻结校验器与历史证据保留仍存在违反 §12.8 的 P1/P2 问题；且 R-SPEC-01/R-SPEC-02 尚未独立关闭。

## 已核对通过项

- 候选包身份一致：四份 tgz SHA-256 与 `candidate/result.json`、handoff 一致（workflow `5262563674…9209`、subagents `e579fef293…27c`、gate `a8b440a1…616d`、todo `82b59e0e…01d`）；workflow 包内 `bundle/index.js` `f9fd84017b…e42e`、`package.json`、其他包内记录文件哈希均与 `result.json` 一致。
- `result.json` 39 个当前 fixture 文件哈希全部与当前文件匹配；`expected-evidence.json` 哈希 `73040d94…bda0` 与 `result.json` 一致；expected-evidence 114 项全部 evidence SHA-256 匹配（0 缺失、0 失配）。
- 108 个 denominator 当前全部 `PASS`、`candidateBound=true`；全部 `sourceEvidence` 的顶层 `candidateHead=64d757f…` 且 `workflowLoaded=true`。
- 只读运行 candidate validator：`ok=false`，`PASS=110/FAIL=0/NOT_RUN=3`，blockers 仅 `H7-03/A32/V24: independent_review_pending`；preflight validator `ok=true`，`PASS=1`。
- 候选/生产隔离：`~/.pi/agent` 生产安装的 workflow 仍是 2026-12-11 旧包（bundle `afa953…`，非候选 `f9fd…`），未发现候选包写入生产；H7-04 仍 NOT_RUN；offline-close 使用 `/tmp/h6-offline-*` 临时 agentDir；H6-01/H6-05 仅只读 production 配置/状态。
- R-SPEC-01/R-SPEC-02 仍为 open：C-16/C-17 仍 open 且无批准延期表；C-01..C-15 与上轮 H7-03 发现缺少独立关闭记录；历史四路审查仍为 NOT_READY（见 R-EV-10 新问题）。

## Findings

### R-EV-01（P1）冻结后修改产品校验器，最终验证未使用候选包内校验器

- 文件:行：`src/release/validate.ts:269`、`src/release/validate.ts:333`；`docs/acceptance/2026-12-21-h7-03/refresh.md:12`；`docs/acceptance/2026-12-21-h7-03/review-handoff.md:68`。
- 证据：`git diff 64d757f..HEAD -- src/release/validate.ts` 显示冻结候选后仍有 2 处源码修改。冻结 tarball 内 `package/src/release/validate.ts` SHA-256 为 `d9dfef20…bd19c`（与 git `64d757f` 相同），当前工作树为 `3a3980e1…1bab79`；新代码把 sourceEvidence 检查收紧为 `!== true`，同时从 `requiredSurfaces` 删除了 `a27-slo.json`。`refresh.md:12` 声称“只修改探针/测试夹具/证据，不修改产品源码，不修改产品源码/bundle/tarball；当前工作区重新 npm pack 与冻结候选字节一致”，`review-handoff.md:68` 声称“产品源码自候选 64d757f 后未变”，均与可证明 diff 不符；当前工作树重新 pack 出的 workflow 包会包含修改后的 `src/release/validate.ts`，不再等于冻结 tarball。最终 validator 输出（110 PASS/0 FAIL/3 NOT_RUN）是使用工作树改后校验器产生，不是候选包自带 `validate-cli` 的结果。
- 违反契约/验收：§12.8（冻结候选从干净提交构建、不得用工作树混合产物、冻结凭据从实际包采集）；§12.5/C-11（严格 schema/候选绑定）；R-SPEC-04、R-SPEC-07；V24、A32；C-11/C-12。
- 关闭条件：将 `validate.ts` 修复纳入新的候选提交并重新 pack/冻结（更新 `result.json`、tarball/bundle、expected-evidence、denominator 与受影响证据），或恢复工作树为 `64d757f` 内容；用冻结包内 `validate-cli.ts` 重新生成 candidate 输出；同步修正 handoff/refresh，不得声称工作树与冻结包等价。

### R-EV-02（P1）R-SPEC-04 未关闭：刷新探针仍从工作树构建/加载或直接 import src，`workflowLoaded:true` 自报

- 文件:行：`probes/h2-a34-probe.mjs:16-23`；`probes/h4-02-fanout-probe.mjs:13-23`；`probes/h5-01-projection-probe.mjs:14-24`；`probes/h5-01-ui-gallery.mjs:53`；`probes/h6-02-packed.mjs:11,18`；`probes/h6-04-rollback.mjs:47-56`；`scripts/h5-performance.mjs:4,20`；`scripts/h6-offline-close.mjs:5-7`。
- 证据：上述探针/脚本在刷新运行中仍执行工作树 `bun run build`/`npm pack`（H2、H4、H5 projection、H6-04、H6-02 硬编码 `/Users/jackice/dev/src/github.com/jackice/pi-subagents/bundle/index.js`），或直接 import 仓库 `../src/...`/兄弟仓库 src（`h6-offline-close` 导入 `../src/storage/store.ts`、`../../pi-subagents/src/storage/owner-store.ts`、`../../pi-subagents/src/worktree/managed.ts`；`h5-performance` 导入 `../src/performance/benchmark.ts`）；`h5-01-ui-gallery` 从未加载 workflow 包却写入 `candidateBinding(..., { workflowLoaded: true })`。对应刷新证据（如 `refreshed/2026-12-10-h2/v10-v12/result.json`、`refreshed/2026-12-11-h4/fanout-dispatch/result.json`、`refreshed/2026-12-11-h5/ui/result.json`、`refreshed/2026-12-11-h6/h6-02-packed.json`、`refreshed/2026-12-11-h6/h6-04/result.json`、`refreshed/2026-12-11-h5/performance/current.json`、`refreshed/2026-12-11-h6/offline-close.json`）只有 `workflowLoaded:true` 自报，无 `loadedWorkflowBundle`/SHA；它们被 denominator 映射为 A34/A36/V10–V13/V20/V21/V22/V23/A25/A26/A28/A29/A31/UI01–UI15 等 sourceEvidence。R-SPEC-04 修复只覆盖了 a24/a27-slo/a23/h5-05/h6-05，遗漏这些刷新探针。
- 违反契约/验收：§12.8（所有产品探针在独立临时 agentDir/project 实际安装、加载指定冻结 tarball；禁止从仓库 src/未冻结 checkout 获得被测实现；记录实际 loaded path/hash）；C-12；R-SPEC-04；A01–A20、A25/A26/A28/A29/A31/A34/A36、V10–V23、UI01–UI15、A32/V24。
- 关闭条件：把刷新探针/脚本改为解包并加载 `docs/acceptance/2026-12-21-h7-convergence/candidate/packages/*.tgz`，在独立临时 agentDir/project 内运行并记录实际 `loadedWorkflowBundle`/SHA；不加载 workflow 的纯 UI/组件探针应降级为组件证据或移出强制产品 sourceEvidence；重跑刷新证据、重建 denominator/manifest，并让 validator 要求强制证据的 loaded bundle 哈希等于候选 bundle 哈希，拒绝仅自报 `workflowLoaded:true`。

### R-EV-03（P1）H7-02 关键路由证据未用“解包候选 tarball”探针重跑，缺 loaded bundle 字段

- 文件:行：`docs/acceptance/2026-12-21-h7-02/routing/openai-codex-gpt-6-luna.json:2-9`（同 sol）；`docs/acceptance/2026-12-21-h7-02/complex-variant/result.json`；`docs/acceptance/2026-12-21-h7-02/a23-pack/result.json`；`docs/acceptance/2026-12-21-h7-02/a27-runtime.json`；`probes/h7-02-a27-runtime.mjs:7,10,18`；`docs/acceptance/2026-12-21-h7-03/review-handoff.md:63-65`。
- 证据：路由结果 `generatedAt` 为 `2026-12-22T02:52:24.884Z` 与 `02:56:46.637Z`，早于 `probes/h7-02-routing-run.mjs` 在 `4d89324`（05:42Z）改为 `resolveCandidateBundles` 的时间；结果 binding 只有 `workflowLoaded:true` 及候选哈希，无 `loadedWorkflowBundle`/`loadedWorkflowBundleSha256`，说明仍由旧工作树加载探针产生，而 routing 是 H7-02 validator 要求的必需 surface。`complex-variant`（A24 source）`generatedAt 02:57Z`、`a23-pack`（A23 source）`generatedAt 04:30Z` 同样无 `loadedWorkflowBundle`；`a23-pack` 的 `bundles` 指向旧 `h9-packages-*` 提取路径，不是当前冻结 fixture hash 对应探针输出（当前 h9 探针写 `loadedWorkflowBundle`）。`a27-runtime.json:2`（H7-02 evidence）无 loaded 字段，且 `probes/h7-02-a27-runtime.mjs:10` 默认读取旧 `docs/acceptance/2026-12-11-h7/candidate/result.json`，`:18` 自报 `workflowLoaded:true`，实际只测 subagents 工作树。handoff `:63-65` 声称全部 H7-02 最终候选证据已绑定，与上述结果不符。
- 违反契约/验收：§12.8（H7-02 所有产品探针实际加载冻结 tarball、记录 actual loaded bundle/path/hash；默认候选路径不得回旧候选）；R-SPEC-03；H7-02、A21–A24/A27/A30、V17/V19/V20/V24。
- 关闭条件：在最终候选上重新运行 routing（luna/sol 64 条）、complex-variant、a23/a30 等缺失或旧探针版本产生的 H7-02 fixture，使用加载冻结 tarball 的探针并在 binding 写入 `loadedWorkflowBundle` 路径与 SHA-256；修正 `a27-runtime` 默认路径与真实加载对象；更新 expected-evidence/denominator 哈希并收紧 validator 要求 loaded 字段。

### R-EV-04（P1）H7-01 预检仍晚于 H7-02，且测试日志不能证明在候选包/干净源码运行（最终证据变更晚于预检）

- 文件:行：`docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json:3-5`；`docs/acceptance/2026-12-11-h7/preflight/workflow-tests.log:421-423`；`docs/acceptance/2026-12-21-h7-03/review-checklist.md:11`。
- 证据：最终 `h7-01-binding.json` `generatedAt=2026-12-22T07:06:04.710Z`，而 H7-02 最新证据 `a24-matrix/result.json` 为 `06:54:14Z`（其余 06:08–06:52Z），因此 H7-01 preflight 仍晚于全部 H7-02 证据与审查清单（13:21 本地=05:21Z）；并且旧 H5 crash 证据在 `07:06:56–07:07:43Z` 被改写，晚于 binding `07:06:04Z`，证明最终 preflight 未覆盖最终证据状态。`workflow-tests.log`（07:05Z）与 `subagents-tests.log` 已重新生成，但日志只有 node test 输出（tests 266/pass 266、tests 589/pass 589），没有 argv/cwd/commit/包路径；冻结 workflow tarball 不含 `tests/`（tar 列表已核），所以 defects.md `:52` “候选包内 workflow 266 测试通过”无法从候选包证明，且 07:03–07:05Z 工作树 HEAD 已含冻结后 `validate.ts` 修改，不能证明测试针对冻结 `64d757f` 干净 checkout。
- 违反契约/验收：计划 §11.9 H7-02 依赖 H7-01、H7-01 “后续条目 NOT_RUN”；§12.8 预检/变更影响/原始证据来源；§12.5 Collector argv/cwd/exit/stdout；R-SPEC-06、EV-H7-07；H7-01/H7-02/V24/A32。
- 关闭条件：在冻结/重建候选的干净 checkout 上先完成完整 H7-01 预检（architecture/performance/tests/tsc），归档带 argv/cwd/commit、tarball/bundle 哈希、时间、exit、stdout/stderr 的原始日志并刷新 binding/manifest；之后才运行依赖的 H7-02/刷新证据；最终 binding 生成后不得再改写任何被覆盖证据；修正 defects/handoff 中“候选包内测试”的表述。

### R-EV-05（P2）刷新 crash 证据夹带旧候选脏状态 `inventory.json`，且矩阵检查过弱

- 文件:行：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/inventory.json:2-8`；`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/matrix.json:17,657`；`probes/h5-02-crash-matrix.mjs:10,68`。
- 证据：该 inventory `generatedAt=2026-12-11T04:55:28Z`，workflow `gitHead=1b93dfcd…`、`dirty=true`（含旧 dirtyPaths）、workflow sha `073bc5bd…`（不是候选 `526256…`）、subagents `eb992615…`/`4e908…`（不是候选 `0e26e9c…`/`e579…`），`allClean=false`。矩阵仅写 `"inventory": "inventory.json"`，check `inventoryAllHashes` 只要求 64 位十六进制，未与候选包哈希/干净状态比对；矩阵是 A01…A20 的 sourceEvidence。上轮 EV-H7-08 明确要求删除/重生成，仍残留于 refreshed 与旧 crash 目录。
- 违反契约/验收：§12.8 证据来源/候选身份；C-12；A01–A20；EV-H7-08。
- 关闭条件：在最终候选干净 checkout 上重新生成 crash inventory，绑定 `64d757f`/tarball/subagents bundle 哈希且 `allClean=true`；把 inventory 哈希纳入矩阵/denominator 并让 validator 校验；删除旧候选脏 inventory，重跑 crash matrix、刷新 denominator/manifest。

### R-EV-06（P1）刷新 crash `a23-packed` 仍记录 `sourceDirty:true`/非候选 `sourceCommit`，违背干净冻结要求

- 文件:行：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/a23-packed/result.json:19-20`；`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/matrix.json:594-595`。
- 证据：`a23-packed/result.json` 的 `sourceCommit=95d63fbf87af43a54e92198fe90386192e644e88`、`sourceDirty=true`（generated 06:59:55Z），不是冻结候选 `64d757f` 且工作树脏；`matrix.json` 内嵌该场景 summary 同样含 `sourceCommit:95d63fbf…`、`sourceDirty:true`。该矩阵/a23-packed 是 A01/A04/A23 denominator sourceEvidence；旧 crash 目录同样 `sourceDirty:true`。上轮 EV-H7-03 的关闭条件明确要求替换 `sourceDirty:true` 与 `sourceCommit != 候选` 的记录，按 R-SPEC-05 修复记录仍未达成。
- 违反契约/验收：§12.8（候选冻结须干净可追溯 checkout，禁止工作树脏状态混合证据）；C-12；R-SPEC-05；A01/A04/A23/V24。
- 关闭条件：在干净已提交 checkpoint（工作树无未提交探针/证据改动，或记录与候选分离的探针提交身份）上重跑 A23/标准路径与 crash matrix，使 `sourceDirty=false` 并记录候选/探针双向身份；更新 95d63fb 相关 summary/证据哈希、矩阵与 denominator/manifest。

### R-EV-07（P2）旧 H5 crash 证据被原地覆盖，违背“保留旧候选与 hash”及 refresh/handoff 声明

- 文件:行：`docs/acceptance/2026-12-11-h5/crash/matrix.json:2-5`；`docs/acceptance/2026-12-21-h7-03/refresh.md:16`；`docs/acceptance/2026-12-21-h7-03/review-handoff.md:48`。
- 证据：`git show 64d757f:docs/acceptance/2026-12-11-h5/crash/matrix.json` 原始 `generatedAt=2026-12-22T02:24:56Z`、`binding.candidateHead=26cb2d80…`；当前旧目录 `matrix.json` 与 8 个子结果均改为 `generatedAt=2026-12-22T07:06–07:07Z`、`candidateHead=64d757f…`（a23-packed 07:07:43Z，matrix 07:07:43Z），旧 artifact 历史被覆盖而非写入 `refreshed/`。refresh.md:16 与 handoff:48 声称旧证据原文件/旧 candidate/hash 保持不动，实际 false；`docs/acceptance/2026-12-21-h7-03/refreshed/` 已有同名新副本。
- 违反契约/验收：§12.8（保留历史证据原始 candidate 与 hash，禁止用新绑定掩盖历史运行）；C-12；R-SPEC-08；A01/V04/V24。
- 关闭条件：从 git 历史恢复 `2026-12-11-h5/crash/**` 原始 `26cb2d8…` 内容，新运行只保留在 `refreshed/`；将 H5 crash 默认输出改为/强制 `refreshed` 路径以防再次覆盖旧证据；同步修正 refresh.md/handoff 的“未改写”声明与证据清单。

### R-EV-08（P2）`host-conflict` 旧候选/未加载证据仍留在 H7-02，且分母硬编码排除；handoff 声明不实

- 文件:行：`probes/h7-05-candidate-denominator.mjs:47`；`docs/acceptance/2026-12-21-h7-02/host-conflict/result.json:2-10`；`probes/h7-02-host-conflict.mjs:4-6,80`；`docs/acceptance/2026-12-21-h7-03/review-handoff.md:63-65`。
- 证据：`host-conflict/result.json` binding `candidateHead=675a641…`、`workflowTarballSha256=acddcfa6…`、`workflowLoaded:false`、`generatedAt=2026-12-21T08:46:57Z`；但 `review-handoff.md:63,65` 将其列为最终候选 `64d757f` 已归档证据（“全部 binding.candidateHead=64d757f…”）。`probes/h7-05-candidate-denominator.mjs:47` 硬编码 `h7ConflictExcluded` 隐藏该旧结果；`probes/h7-02-host-conflict.mjs:4-6` 仍直接 import 仓库 src，`:80` 写入 `workflowLoaded:false`，若重跑仍是工作树/旧候选污染。
- 违反契约/验收：§12.8（所有证据最终候选绑定、加载冻结包）；R-SPEC-03/07；C-17/C-12；H7-02/V24。
- 关闭条件：用候选冻结 tarball 的 host bundle 重写并重跑 `h7-02-host-conflict`（不再 import `../src`，写入真实 loaded path/hash/`workflowLoaded:true`），或将旧 `host-conflict/result.json` 移出当前证据目录并标注历史；移除 denominator 中硬编码排除；修正 handoff 声明并更新相关引用哈希。

### R-EV-09（P2）冻结记录 fixture/probe 覆盖不完整且为事后手工更新，与实际证据探针版本不一致

- 文件:行：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:103-140`；`probes/h9-candidate-freeze.mjs:124-140`；`docs/acceptance/2026-12-21-h7-03/refresh.md:12`。
- 证据：`result.json` fixtures 现为 39 项，但漏掉实际生成刷新证据的探针/脚本哈希：`probes/h2-a34-probe.mjs`、`h2-v10-v12-probe.mjs`、`h2-v11-v13-probe.mjs`、`h2-v12-reverse-probe.mjs`、`h2-v20-ab-probe.mjs`、`h4-02-fanout-probe.mjs`、`h5-01-projection-probe.mjs`、`h5-01-ui-gallery.mjs`、`h6-01-preflight.mjs`、`h6-02-packed.mjs`、`h6-04-rollback.mjs`、`scripts/h5-performance.mjs`、`scripts/h6-offline-close.mjs`、`probes/h5-02-inventory.mjs`、`h5-02-journal-writer.mjs`、`probes/h7-02-complex-variant.mjs`；而 `probes/h9-candidate-freeze.mjs` 脚本只固定枚举 19 项，当前 result.json 的 39 项无法由该脚本复现（脚本重跑也会从 HEAD 重新 pack 并覆盖候选包）。`result.json` 的 `generatedAt=2026-12-22T02:47:34Z`/`sourceCommit=64d757f` 未随事后更新 fixtures 推进；例如 h9 探针记录哈希 `2a2b50fa…`（cd3a592 后版本），但 H7-02 `a23-pack/result.json` 生成于 04:30:09Z、结果缺 loaded bundle 字段，显示由旧探针版本产生，未记录其版本。`refresh.md:12` 当前工作树 npm pack 等于冻结候选也不成立（R-EV-01）。
- 违反契约/验收：§12.8（记录 fixture/probe 版本、expected-evidence 清单 hash；冻结凭据与证据版本对应同一冻结候选）；R-SPEC-04/R-SPEC-07；EV-H7-03；V24/A32。
- 关闭条件：补齐全部实际探针/脚本（含刷新用 H2/H4/H5/H6、h7-02-complex-variant、helpers/scripts）的版本哈希并将其纳入冻结记录/证据 binding；用干净候选 checkout 重新生成 freeze 记录，禁止仅手工打补丁且保留旧 generatedAt/sourceCommit；为每条证据记录实际探针哈希/版本；同步更新 refresh.md 事实。

### R-EV-10（P2）历史四路复审 `summary.json` 被改写成最终候选 `64d757f`，与归档报告矛盾

- 文件:行：`docs/acceptance/2026-12-21-h7-03/review/summary.json:3-4,36`；`docs/acceptance/2026-12-21-h7-03/review/summary.md:3`；`docs/acceptance/2026-12-21-h7-03/review/spec.md:3`。
- 证据：`85a70fb` 将 `summary.json` 的 `candidateHead` 从 `675a641…` 改为 `64d757f…` 并加 `historical:true`，但未更新 `generatedAt=2026-12-22T01:01:30.787Z`（早于 `64d757f` 提交 `2026-12-22T02:47:31Z`）；四份被引用 reviewer 报告仍写候选 `675a641`（如 `spec.md:3`、`summary.md:3`），文件哈希与 summary 一致但内容针对旧候选。历史复审记录被错误标记为对最终候选的审查，违反证据身份一致性与 §12.8 历史证据保留。
- 违反契约/验收：§12.8 冻结证据/候选身份与历史记录真实性；R-SPEC-02/R-SPEC-08；V24/A32。
- 关闭条件：恢复 `summary.json` 的历史 `candidateHead=675a641`（或明确逐报告候选字段）；不得修改历史审查报告/候选；在最终候选上重新登记新的四路独立审查与关闭记录；同步 `summary.md` 与 defects。

## R-SPEC-03..09 复核结论与最终 Verdict

- R-SPEC-03：部分修复，未关闭——必测 routing 等仍为旧探针产物且缺 loaded 字段；`a27-runtime` 默认回旧候选路径/工作树测量（R-EV-03）。
- R-SPEC-04：未关闭——H2/H4/H5/H6 刷新探针仍从工作树 pack/加载或直接 import repo src，`workflowLoaded` 仍为自报；且“validator 收紧”仅存在于冻结后工作树，不在候选 tarball（R-EV-01/02）。
- R-SPEC-05：部分成立——H2/H4/H5/H6 已重跑且 denominator 已按场景绑定，无旧候选绑定引用；但 refreshed crash 仍存在旧候选脏 inventory、`a23-packed` `sourceDirty:true`/非候选 sourceCommit、历史旧 H5 目录被覆盖（R-EV-05/06/07）。
- R-SPEC-06：未关闭——最终 H7-01 preflight 仍晚于全部 H7-02 证据，且 binding 之后又有 crash 证据改写；tests/tsc 日志无 cwd/argv/候选包来源，tarball 无 tests，无法证明“候选包内 266 测试”（R-EV-04）。
- R-SPEC-07：部分修复——`expected-evidence.json` 哈希与当前文件一致、39 项当前 fixture 哈希均匹配（已核对）；但冻结 probe 清单遗漏刷新/复杂变体探针，freeze 记录为事后手工更新且无法由 h9 脚本复现（R-EV-09）。
- R-SPEC-08：部分修复——handoff/refresh/reference/model-authorization 已统一到 `64d757f`；但 handoff/refresh 仍含“产品源码未变/当前 npm pack 字节一致/旧证据未动/所有 H7-02 证据已绑定”等可证伪陈述（R-EV-01/07/08/10）。
- R-SPEC-09：审查清单已建立并记录风险/验收/支持边界/缺陷台账/无批准延期及补救时间；但“在 H7-01 预检前登记”的重跑仍晚于 H7-02 及最终证据变化，时序问题并入 R-EV-04。
- R-SPEC-01/R-SPEC-02：保持 open；C-16/C-17 无批准延期，C-01..C-15 无独立关闭记录；本次证据复核不替代独立关闭。

**Verdict：NOT_READY**。上述 R-EV-01/02/03/04/06 为候选通过前必须修复或以 §12.8 正式批准并独立复核的 P1 证据/发布问题；R-EV-05/07/08/09/10 以及 R-SPEC-01/02 open 状态亦使最终候选不满足 READY 条件（H7-03/A32/V24 继续保持 NOT_RUN）。