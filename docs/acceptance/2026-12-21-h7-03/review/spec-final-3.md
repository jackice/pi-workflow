## 最终结论：**NOT_READY**

复审对象：最终候选 `64d757fba408101fb391e7d41e79d92023d90e42`（workflow tarball `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`，bundle `f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`）。本次只读复审，未运行付费模型、未修改仓库。

### 一、已核对通过项

- 候选身份与源码包：`candidate/result.json:4-12` 的 `sourceCommit=64d757f`、`sourceDirty=false`、tarball/bundle 哈希与文件一致；tarball 内 `package/src`、`package.json` 与 git `64d757f` 一致（tarball 内 validator 与 HEAD 不一致见 R-SPEC-10）。
- 冻结记录一致性：`candidate/result.json:122` 的 expected-evidence SHA-256 `73040d94…` 与当前 `docs/acceptance/2026-12-11-h7/expected-evidence.json` 实测一致；36 个 `fixtures` 条目哈希全部匹配当前文件。
- Validator 结果：以当前 HEAD 的 `src/validate-cli.ts` 只读运行 `--phase candidate` 得 110 PASS / 0 FAIL / 3 NOT_RUN（仅 `H7-03`、`A32`、`V24` 为 `independent_review_pending`）；`--phase preflight` 为 PASS。该结果依赖 HEAD validator，其与冻结包差异见 R-SPEC-10。
- 支持边界：`H7-04` 保持 `NOT_RUN: production_authorization_required`，未发现生产安装/发布/切换证据；工作树干净；`offline-close` 使用临时 agentDir。
- **R-SPEC-06 已关闭**：`docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json:3-12` 生成于 `2026-12-22T07:06:04Z`，晚于最新刷新证据（H5 crash 06:59:55Z、H7-02 最新 06:54Z）；binding 中 artifacts 哈希逐项匹配；`workflow-tests.log` 266/266 PASS、`subagents-tests.log` 589/589 PASS，tsc 日志 exit 0。
- **R-SPEC-07 已关闭**：expected-evidence 哈希与 candidate/result.json 一致，所有 candidate fixtures 哈希匹配。
- **R-SPEC-09 已关闭**：`review-checklist.md:3-11` 已登记候选、风险领域、A/HC/V/ARC/UI 验收、支持边界、缺陷台账、无批准延期项及补救补登记时间；其后已重跑 H7-01 预检（`h7-01-binding.json` 07:06Z，artifacts 哈希匹配）。

### 二、未关闭的 P1 阻断发现

#### R-SPEC-01 — P1 — C-16/C-17 仍 open 且无批准延期，C-17 影响必做契约
- **文件:行**：`docs/acceptance/2026-12-21-h7-convergence/defects.md:22-23`、`docs/acceptance/2026-12-21-h7-03/review-checklist.md:10`、`docs/acceptance/2026-12-21-h7-02/hc09-version/result.json:19,37-41`、`docs/acceptance/2026-12-21-h7-02/hc02-controls/result.json:20-36`、`probes/h7-05-candidate-denominator.mjs:81`。
- **证据**：C-16、C-17 仍标 `open`；审查清单明确“已批准延期项：无”，仓库无 accepted-deferred 批准表。C-17 的具体必做缺口仍在：HC09 结果 `piVersion: "1.9.1"`，仅检查 `versionAtLeast180`，无 Pi 1.8.0 及 H0 最低支持版本实际执行；HC02 结果 checks 列表无旧 attemptId 拒绝项（probe 中亦无对应 attempt 负测）；A23 分母仅映射 `a23-pack`/`d2-bug`（`h7-05-candidate-denominator.mjs:81`），未纳入 `a23-scope/result.json` 的负测；C-16 的 sdd-host 证据字段仍未修复。
- **违反契约/验收**：§12.8（未批准 P2 继续处理；P2 延期须记录影响/范围/理由并获批准且经独立 Reviewer 确认不影响必做契约）、V24、A32、HC02、HC09、A23、§9.2/H3。
- **关闭条件**：补齐 HC09 Pi 1.8.0/H0 最低支持版本、HC02 旧 attemptId 拒绝、A23 负向场景等必做证据并绑定最终候选；修复 C-16 并复验；若仍需延期，提交包含影响/范围/理由及批准记录的正式延期表并由独立 Reviewer 复核确认不影响必做契约；同步更新 `defects.md`。

#### R-SPEC-02 — P1 — C-01..C-15 与上轮 H7-03 P0/P1 发现缺少独立关闭记录
- **文件:行**：`docs/acceptance/2026-12-21-h7-convergence/defects.md:7-21`（C-01..C-15 全为 `resolved（待独立复核）`）、`:30-36`（675a641 四路复审新增发现仍 `open`）、`:47`（R-SPEC-01/02 未自行关闭）、`docs/acceptance/2026-12-21-h7-03/review/summary.json:1-36`。
- **证据**：台账未给出每个 C-01..C-15 的修复提交、逐项回归证据引用、独立 Reviewer 复核结论；上轮 675a641 的 H7-03-AS-01..AS-10、H7-03-IR-01..IR-07 及 SPEC/EV 发现仍无逐 finding 关闭记录。`review/summary.json` 仅保留旧 675a641 四路 NOT_READY 报告（reviewer 文件 SHA 对应旧报告），不是最终候选的独立关闭依据；实施者自报“已修复”不满足 §12.8 关闭标准。
- **违反契约/验收**：§12.8（每 finding 需稳定 ID、复现、违反契约/验收 ID、修复提交、回归证据、独立复核结果；缺证据/自报修复不关闭）、H7-03 Exit、V24、A32。
- **关闭条件**：在最终候选 64d757f 上逐项形成缺陷关闭记录，包含责任仓、修复提交、回归证据路径及独立 Reviewer 复核结论；所有 P0/P1 必须独立确认关闭，旧 NOT_READY 报告仅作历史归档。

#### R-SPEC-03 — P1 — H7-02 真实模型路由证据及专项证据仍未完整满足冻结 tarball 加载/记录要求
- **文件:行**：`docs/acceptance/2026-12-21-h7-02/routing/openai-codex-gpt-6-luna.json:2,4-10`、`docs/acceptance/2026-12-21-h7-02/routing/openai-codex-gpt-6-1-sol.json:2,4-10`、`docs/acceptance/2026-12-21-h7-02/complex-variant/result.json:4-12`、`probes/h7-02-complex-variant.mjs:131`、`probes/h7-02-routing-run.mjs:15,117`。
- **证据**：routing 两份证据 `generatedAt` 为 02:52Z/02:56Z，早于探针改为加载候选 tarball 的提交 `4d89324`（本地 13:42）；其 `binding` 只有自报 `workflowLoaded: true`，无 `loadedWorkflowBundle`/`loadedWorkflowBundleSha256`。改动前 routing 探针默认使用仓库 `bundle/index.js` 及兄弟仓库工作树（`4d89324^:probes/h7-02-routing-run.mjs:14-16`），因此不能证明最终候选真实模型 64/64 证据实际加载冻结 tarball。`complex-variant` 虽在探针中解包候选 tarball（`h7-02-complex-variant.mjs:20-35`），但结果只调用 `candidateBinding(repo, { workflowLoaded: true })`（`:131`），未记录实际 loaded bundle 路径/SHA。
- **违反契约/验收**：§12.8（H7-02 产品探针必须实际安装/加载指定冻结 tarball；检查 actual loaded path/bundle/hash）、H7-02、A24、C-12、V24。
- **关闭条件**：用已改为加载冻结 tarball 的探针在最终候选上重跑 routing（需授权范围内真实模型）及 complex-variant，结果写入实际 `loadedWorkflowBundle` 路径及 SHA-256 并与候选包哈希核对；确认所有 H7-02 产品/路由证据的 `generatedAt` 晚于对应探针修复提交。

#### R-SPEC-04 — P1 — 刷新/专项探针仍从工作树或仓库 src 获取被测实现，且仅自报 workflowLoaded
- **文件:行**：`scripts/h5-performance.mjs:4,20`、`probes/h6-02-packed.mjs:11,18`、`probes/h2-a34-probe.mjs:16-29,86`、`probes/h4-02-fanout-probe.mjs:13-23,42`、`probes/h5-01-projection-probe.mjs:8-20,49`、`probes/h6-04-rollback.mjs:47-63,91`、`probes/h6-01-preflight.mjs:31`、`probes/h7-02-a27-runtime.mjs:9,12-18`、`docs/acceptance/2026-12-21-h7-02/a27-runtime.json:49-52`、`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-10-h2/a34/result.json:3-9`、`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/ui/result.json:3-9`。
- **证据**：
  - `scripts/h5-performance.mjs:4` 仍直接 import 仓库 `../src/performance/benchmark.ts`，`:20` 仅以 `candidateBinding(..., { workflowLoaded: true })` 自报；
  - `probes/h6-02-packed.mjs:11` 加载兄弟仓库工作树 `/Users/jackice/.../pi-subagents/bundle/index.js`，`:18` 自报 `workflowLoaded: true`；
  - H2/H4/H5/H6 刷新探针均以 `npm pack` / `bun run build` 从仓库工作树打包并加载（如 `h2-a34-probe.mjs:16-29`、`h4-02-fanout-probe.mjs:13-23`、`h6-04-rollback.mjs:47-63`），并非解包指定冻结候选 tarball；结果 binding 只自报 `workflowLoaded: true` 且无 `loadedWorkflowBundle` 路径/SHA（如 `refreshed/.../a34/result.json:3-9`）；`h6-01-preflight.mjs:31` 读取生产 agentDir 并自报 `workflowLoaded: true`，实际未加载任何 workflow bundle；
  - `h7-02-a27-runtime.mjs:9` 以兄弟仓库工作树为 `current` 运行性能测量，结果 `a27-runtime.json:49-52` 的 `current.path` 指向 `/Users/jackice/.../pi-subagents`，不是冻结 tarball；binding 自报 `workflowLoaded: true` 却无 loaded 路径/SHA。
- **违反契约/验收**：§12.8（禁止从仓库 src 或未冻结 checkout 获取被测实现；禁止仅以自报 boolean 冒充加载记录；必须检查 actual loaded path/bundle/hash）、C-12、A03/A27/A29/A31/V22/ARC/UI/V23、A32/V24。
- **关闭条件**：所有作为产品 sourceEvidence 的探针改为解包 `candidate/packages/*.tgz`、校验 tarball SHA、加载提取后的 bundle，并在结果中记录 `loadedWorkflowBundle` 及 SHA-256；无法证明加载冻结包的源级/UI 探针应降级为组件证据并移出产品 sourceEvidence；同时收紧 validator/denominator 要求 enforced sourceEvidence 的 loaded 路径与 bundle hash 匹配候选，而非仅检查 `workflowLoaded === true`；在最终候选上重跑受影响证据并重建分母。

#### R-SPEC-05 — P1 — A01–A20/V01–V22 的 denominator 证据映射仍与场景不匹配，H1/H3 无实际重跑或等价证明
- **文件:行**：`probes/h7-05-candidate-denominator.mjs:58-63,106`、`docs/acceptance/2026-12-11-h7/candidate/denominator/V02.json:15-31`、`V05.json:15-31`、`V07.json:15-31`、`A02.json:15-27`、`A04.json:15-27`；`docs/acceptance/2026-12-21-h7-03/refresh.md:17`。
- **证据**：
  - V01–V13 全部映射到同一组四个 H2 文件（`h7-05-candidate-denominator.mjs:106`）：`v10-v12`、`v11-v13`、`v12-reverse`、`v20-ab` 的 checks 仅覆盖 active run/autoInline/session Plan/同批写入/聊天开销，未覆盖 V02（8 个默认文件及三层可信来源替换）、V05（坏 YAML/未知 ID/重复/合并等诊断）、V07（删除 mandatory review、Main 自审、Direct write、降低风险等）、V06 自定义 Workflow、V08 定义/Skill 漂移、V09 selector/use/pin 语义；V01 的 100 轮 Chat、致谢等亦无对应场景检查。已重跑的 `refreshed/.../h5-05/paired-bench.json` 和旧 H4-05 证据也未映射到这些 ID。
  - A02 映射 `h1-parent-crash`/`combined/h1`/`v11-v13`，但 A02 要求的 envelope/owner/epoch、open ACK 丢失、同 session 显式恢复、fork、无 UI、旧 controller unknown 均不在这些 checks 中；A04 映射 `h1-parent-crash`/`a23-packed`/`v12-reverse`，未覆盖 stale cancel/steer/resume/wait 与新 attempt 竞争、历史 inspect、late callback 等。
  - `refreshed/` 仅包含 H2/H4 fanout/H5/H6，无 H1/H3 总目录，H4-05/registry/project-trust 等也未重跑；仅 `refresh.md:17` 一行声明 H1/H3 受影响表面由 H5 crash 与 H2/H4/H5/H6 覆盖，未见共享实现变更（`675a641..64d757f` 的 gates/reducer/host/coding-loop/managed-check/finalize/serial-sdd 等）到验收 ID/证据的依赖闭包分析或独立复核的复用记录。
- **违反契约/验收**：§12.8（变更影响复验；无法证明依赖闭包未受影响按受影响处理；旧证据复用须有冻结规则及独立复核记录）、A01–A20、V01–V22、A32/V24。
- **关闭条件**：为每个 A01–A20 与 V01–V22 提供真正覆盖其验收场景的候选绑定证据映射，确保 checks 与验收要求对应；在最终候选上重跑 H1/H3/H4-05 及其他受影响产品 fixture，或提交逐项依赖闭包等价证明和独立复核复用记录；重新生成 denominator 并删除当前不相关映射。

#### R-SPEC-10 — P1 — 候选冻结后修改了包内 `src/release/validate.ts`，冻结候选自带 validator 与最终验收 validator 不一致
- **文件:行**：`src/release/validate.ts:269,333`；候选 tarball 内 `package/src/release/validate.ts:269,333`（旧逻辑为 `=== false` 且 requiredSurfaces 仍含 `a27-slo.json`）；`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:4-5`；`docs/acceptance/2026-12-21-h7-03/review-handoff.md:47,68`；`docs/acceptance/2026-12-21-h7-convergence/reference.md:12`。
- **证据**：候选冻结记录生成于 `2026-12-22T02:47Z`、sourceCommit 64d757f；提交 `7d2200c`（本地 13:31）在冻结后修改 `src/release/validate.ts`（workflowLoaded 检查改为 `!== true`，移除 `a27-slo.json` requiredSurface）。但 `candidate/packages/jackice-pi-workflow-0.2.0.tgz` 仍包含 64d757f 的旧 validator（SHA `d9dfef…`），HEAD 为 `3a3980…`；本轮 candidate/pass 结果是用 HEAD validator 运行，而交付包内 validator 仍会接受缺失 `workflowLoaded` 的 sourceEvidence。这同时推翻了 handoff `:47`“不改产品源码/bundle/tarball”、`:68`“产品源码自 64d757f 后未变”和 reference `:12` 的声明。
- **违反契约/验收**：§12.8（候选冻结记录 commit/tarball/bundle/工具来源/fixture 须对应同一冻结候选；冻结后变更须重新打包、核验安装与受影响复验）、§12.5/§11.9、A32/V24、R-SPEC-04 关闭条件。
- **关闭条件**：将 validator 变更纳入新的干净冻结候选：重建/重新打包 workflow tarball、更新 candidate/result.json 与 fixtures/expected-evidence 哈希、同步 package/src 与 HEAD 源码，并在新候选上重跑受影响 preflight/测试/证据与 candidate validator；或回退冻结后的 validator 变更并如实记录，确保验收使用的 validator 与被冻结包内 validator 完全一致。

#### R-SPEC-11 — P1 — `a30-candidate` 结果仅手工改 `workflowLoaded` 字段，探针本身不产生该字段/loaded 路径记录
- **文件:行**：`docs/acceptance/2026-12-21-h7-02/a30-candidate/result.json:2,9`、`probes/h6-03-candidate.mjs:66-73`、`probes/h7-candidate-binding.mjs:69`、`src/release/validate.ts:269`；提交 `7d2200c` 的 diff（仅向 result JSON 增加 `"workflowLoaded": true`）。
- **证据**：`h6-03-candidate.mjs:66-73` 构造 binding 时完全没有 `workflowLoaded` 或 loaded bundle 路径/SHA；`a30-candidate/result.json:2` 的 `generatedAt` 仍是 04:47Z，提交 `7d2200c` 直接插入了 `:9` 的 `"workflowLoaded": true`，并未重跑探针。这属于 §12.8 禁止的“仅改绑定字段”；`h7-candidate-binding.mjs:69` 还默认在未传选项时令 `workflowLoaded: true`，使 validator 的布尔检查可被自报/手工修改满足。A30 分母（`h7-05-candidate-denominator.mjs:88`）即依赖该文件。
- **违反契约/验收**：§12.8（禁止只改绑定字段伪造新运行；检查 actual loaded path/bundle/hash；源级/组件证据须单独登记）、A30、A32/V24。
- **关闭条件**：修改 `h6-03-candidate` 探针使用 `resolveCandidateBundles`/候选 tarball 解包并显式记录 `loadedWorkflowBundle` 路径与 SHA-256（并令探针直接产生 `workflowLoaded`），在最终候选上重跑 a30-candidate 生成新结果；禁止手工补写证据字段；validator/denominator 对 enforced 产品证据要求实际加载路径与 bundle/hash 一致，不能只检查自报布尔。

### 三、P2 发现

#### R-SPEC-08 — P2 — 身份文档已统一到 64d757f，但历史复审记录标记错误、旧证据被原地改写且多处说明与实际不符
- **文件:行**：`docs/acceptance/2026-12-21-h7-03/review/summary.json:3-36`（candidateHead 改为 64d757f、historical true，但 reviewer 文件 SHA 对应 675a641 旧报告）、`review/summary.md:3`（仍写候选 675a641 且未标历史）、`reference.md:7-9`（“上一轮冻结候选包（历史）”却重复列出当前 64d757f）、`review-handoff.md:48,68,71`、`refresh.md:16`、`docs/acceptance/2026-12-11-h5/crash/h1-parent-crash/result.json:2-5`。
- **证据**：四份 reviewer 原始报告内容均为 675a641，`summary.json` 却标 `candidateHead=64d757f`，造成历史审查身份错标；`summary.md` 未注明历史。H7-03 handoff/refresh 宣称“旧证据原文件与旧 candidate/hash 保持不动”（handoff `:48`、`:71`、refresh `:16`），但 `docs/acceptance/2026-12-11-h5/crash` 下 34 个文件在 07:06-07:07Z 被改写为新 64d757f 结果（原 `git show 64d757f:.../crash/matrix.json` 为 26cb2d8，当前 `matrix.json` 为 64d757f；`h1-parent-crash/result.json` 原 `candidate: working-tree` 已丢失），违反 §12.8 历史证据保留原候选与 hash 的要求。
- **违反契约/验收**：§12.8 候选/历史身份一致、历史证据保留原 candidate/hash、V24 审查记录完整性。
- **关闭条件**：将 `review/summary.json` 恢复为原始 675a641 并标历史（或重新归档到明确历史目录），`summary.md` 明确历史候选；修正 reference 重复条目；恢复 `2026-12-11-h5/crash` 原始文件至 64d757f 版本（新运行只保留在 `refreshed/`）或提交经独立复核的改写记录；修正 handoff/refresh 中不实声明。

#### R-SPEC-12 — P2 — H7-02 真实模型授权记录缺少必需字段且未绑定进证据清单
- **文件:行**：`docs/acceptance/2026-12-21-h7-convergence/model-authorization.md:20-25`、`docs/acceptance/2026-12-11-h7/h7-02-authorization-scope.md:66-73`、`docs/acceptance/2026-12-11-h7/expected-evidence.json`（无 model-authorization 引用）。
- **证据**：`h7-02-authorization-scope.md:66-73` 要求记录模型 ID、最大模型请求数、token/费用上限、子 Agent 授权、显式起止时间窗、fixture 与证据目录及批准人；`model-authorization.md:20-25` 仅有“建议按阶段批准”及通用说明，无本次实际批准额度/时间窗/批准人记录，且该授权文档未列入 H7-02 evidence 或 expected-evidence。上轮 EV-H7-04 的授权绑定问题未在本次修复记录中关闭。
- **违反契约/验收**：§11.9 H7-02（用户明确授权真实模型）、§12.8（已有授权须覆盖当前实际目标和费用范围；证据记录模型/授权来源）、V24。
- **关闭条件**：补充本次真实模型授权的实际模型集合、请求/费用上限、起止时间窗、fixture/evidence 目录及用户批准记录（或明确已有的批准来源），将授权文档纳入 H7-02 expected-evidence/证据哈希绑定；无授权时不得维持 H7-02 PASS。

### 四、R-SPEC-01..09 复核状态汇总

- R-SPEC-01：**未关闭**（C-16/C-17 open、无批准延期，影响 HC09/HC02/A23）。
- R-SPEC-02：**未关闭**（C-01..C-15 及上轮 H7-03 findings 缺独立关闭记录）。
- R-SPEC-03：**未关闭**（routing 证据旧探针/无 loaded 记录；complex-variant 无 loaded 路径）。
- R-SPEC-04：**未关闭**（刷新/专项探针仍从仓库工作树/仓库 src 取被测实现，自报 workflowLoaded）。
- R-SPEC-05：**未关闭**（A01–A20/V01–V22 映射与场景不符；H1/H3/H4-05 未重跑或无等价复核记录）。
- R-SPEC-06：**已关闭**（预检晚于刷新证据，测试日志/tsc/binding artifacts 哈希匹配）。
- R-SPEC-07：**已关闭**（fixture 与 expected-evidence 哈希一致）。
- R-SPEC-08：**部分修复，P2 残留**（文档身份已统一，但历史记录错标、旧 crash 证据被改写、多处声明与实际不符）。
- R-SPEC-09：**已关闭**（审查清单内容完整且补救补登记后已重跑 H7-01 预检）。

### 最终判定

**NOT_READY**。存在未关闭的 P1 发现（R-SPEC-01、R-SPEC-02、R-SPEC-03、R-SPEC-04、R-SPEC-05、R-SPEC-10、R-SPEC-11）及未批准/影响必做契约的 P2；不满足 §12.8 的“无未解决 P0/P1、延期项均已批准且不影响必做契约、审查记录完整”的候选通过条件，`H7-03/A32/V24` 应继续保持 NOT_RUN。