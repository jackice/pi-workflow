# H7-03 规格/验收独立复审结果（最终候选 64d757f）

## 结论：**NOT_READY**

最终候选 `64d757fba408101fb391e7d687a408101`（correct: `64d757fba408101fb391e7d41e79d92023d90e42`）的包身份本身一致：

- workflow tarball SHA-256 `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`，bundle SHA-256 `f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`；tarball 内 `package/src` 与 `package.json` 与 git `64d757f` 字节一致。
- candidate validator（`validate-cli.ts --phase candidate`）：`ok=false`，110 PASS / 0 FAIL / 3 NOT_RUN，唯一 blockers 为 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN:independent_review_pending`、`V24:NOT_RUN:independent_review_pending`；完整 manifest 114 项为 110 PASS + 4 NOT_RUN（H7-04 为 production `production_authorization_required`）。
- expected-evidence 的 110 PASS 条目共 136 个 evidence 引用，文件存在性和 SHA-256 均匹配。

但 validator 的 PASS 掩盖了下列 §12.8 / §11.11 / §9.2 验收契约问题，因此不能签发候选通过。

---

## P1 发现

### R-SPEC-01 — C-16/C-17 仍为 open，无批准延期记录，且 C-17 影响必做契约
- **证据**：
  - `docs/acceptance/2026-12-21-h7-convergence/defects.md:22-23`：C-16、C-17 状态均为 `open`。
  - `docs/acceptance/2026-12-21-h7-02/hc09-version/result.json`：`piVersion: "1.9.1"`，checks 只有 `versionRecorded`、`versionAtLeast180`、`candidateLoaded`；未在计划 §12.1 HC09 要求的 Pi 1.8.0 / H0 最低支持版本上执行。
  - `docs/acceptance/2026-12-21-h7-02/hc02-controls/result.json`：checks 中无旧 attemptId 拒绝项；`docs/acceptance/2026-12-21-h7-02/host-conflict/result.json` 仍是旧候选 `675a641` 且 `workflowLoaded:false`（已从 expected-evidence 与 `src/release/validate.ts:333` requiredSurfaces 移除，但未重跑或标注历史）。
  - 仓库内未发现覆盖 C-16/C-17 的 `accepted-deferred`/批准延期表。
- **违反**：§12.8（P2 延期必须记录影响/范围/理由并获用户或授权发布负责人批准，且独立 Reviewer 确认不违反必做验收；未批准 P2 继续处理）、V24、A32、HC02、HC09、A23。
- **关闭条件**：补齐 HC09 最低支持版本、HC02 旧 attemptId 拒绝、A23 负向场景等必做证据；C-16 修复并复验；若仍延期，提交包含影响/范围/理由且有批准记录的正式延期表，并由独立 Reviewer 复核确认不影响必做契约；同步更新 `defects.md`。

### R-SPEC-02 — C-01..C-15 与上轮 H7-03 P0/P1 发现缺少独立关闭记录，台账仍标 open/待复核
- **证据**：
  - `docs/acceptance/2026-12-21-h7-convergence/defects.md:5-20`：C-01..C-15 状态均为 `resolved（待独立复核）`，缺少修复提交、回归证据引用、独立 Reviewer 复核结果。
  - `docs/acceptance/2026-12-21-h7-convergence/defects.md:30-36`：H7-03 四路独立复审新增发现仍写“候选 675a641 状态：open（待修复并重新独立复审）”，而交接包声称 P0/P1 已修复。
  - `docs/acceptance/2026-12-21-h7-03/review/summary.json` 与 `summary.md` 仍为旧候选 `675a641` 的 NOT_READY，且无新的逐 finding 处置/关闭记录。
- **违反**：§12.8（每个 finding 使用稳定 ID，登记复现、违反契约、验收 ID、严重度、候选与证据、关闭条件、责任仓、修复提交、回归证据引用、独立复核结果；缺证据、单纯改变描述或实施者自报修复不关闭）；H7-03 Exit、V24、A32。
- **关闭条件**：在最终候选 `64d757f` 上逐项更新缺陷台账/独立关闭记录，包含修复提交、回归证据路径、独立 Reviewer 复核结论；旧 NOT_READY 归档为历史，不得作为当前关闭依据；所有 P0/P1 必须独立确认关闭，C-01..C-15 不得仅停留在“待独立复核”。

### R-SPEC-03 — H7-02 真实模型/宿主/路由探针默认加载仓库 bundle 而非冻结 tarball，`workflowLoaded` 为自报
- **证据**：
  - `probes/h7-02-production-real.mjs:17-19`、`probes/h7-02-managed-writing.mjs:56`、`probes/h7-02-managed-investigation.mjs:52`、`probes/h7-02-chat-plan.mjs:20`、`probes/h7-02-long-check.mjs:16`、`probes/h7-02-abnormal.mjs:62-64`、`probes/h7-02-host-dual-pass.mjs:37`、`probes/h7-02-routing-run.mjs:14-15` 均默认使用 `repo/bundle/index.js`、兄弟仓库工作树 bundle 或 `../pi-approval-gate/index.ts`，未解包/安装冻结 tarball。
  - `probes/h7-candidate-binding.mjs:20`：`workflowLoaded` 默认直接置 `true`，不反映实际加载路径；`docs/acceptance/2026-12-21-h7-02/d2-feature/result.json` 等结果只含自报 `workflowLoaded:true`，无 `loadedWorkflowBundle` 路径与 SHA-256。对照 `probes/h7-02-dual-pass.mjs:11-14` 才真正解包 tarball 并记录 loaded bundle。
- **违反**：§12.8（所有 H7-02 产品探针必须在独立临时 agentDir/project 中实际安装、加载指定冻结 tarball，禁止以仓库工作树实现冒充产品结果；必须记录实际 loaded path/bundle/hash）、H7-02、A21–A24/A27、HC03/HC06/HC10、C-12。
- **关闭条件**：所有 H7-02 探针从冻结 tarball 校验 SHA-256 并解包/安装到临时 agentDir，显式加载提取后的 bundle；结果记录 `loadedWorkflowBundle` 路径及 SHA-256；在最终候选 64d757f 上重跑受影响的真实模型/宿主/路由 fixture 并归档原始证据（需授权后执行）。

### R-SPEC-04 — 专项/刷新探针仍直接 import 仓库 src 或工作树哈希；H5 crash 嵌套证据仍为 working-tree 且无绑定；validator/denominator 接受缺失 `workflowLoaded`
- **证据**：
  - `probes/h7-02-a24-matrix.mjs:6-9` 直接 import `../src/playbooks/defaults-v2.ts`、`builtin.ts`、`../src/registry/v2.ts`，`:21` 从工作树 `bundle/index.js` 取哈希；`docs/acceptance/2026-12-21-h7-02/a24-matrix/result.json` binding 无 `workflowLoaded`，被 A24/HC08 引用。
  - `probes/h7-02-a27-slo.mjs:5-9` 直接 import 仓库 src，`:21` 声明 `workflowLoaded:true`；`docs/acceptance/2026-12-21-h7-02/a27-slo.json` 是 H7-02 直接证据与 A27 来源，却未加载任何 bundle。
  - `probes/h7-02-a23-scope.mjs:14` 从仓库工作树取 bundle 哈希，binding 无 `workflowLoaded`；被 A23 引用。
  - `probes/h5-05-paired-bench.mjs:5-8` 直接 import 仓库 src（刷新证据 `refreshed/2026-12-11-h5/h5-05/paired-bench.json`，V01–V13）；`probes/h6-05-inspect.mjs:4-5` 直接 import 仓库 src（刷新证据 `refreshed/2026-12-11-h6/h6-05-inspect.json`，V23）。
  - `probes/h5-02-crash-matrix.mjs` 调用子探针生成的 19 个嵌套 JSON 无候选 binding，且仍写 `"candidate": "working-tree"`：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/h1-parent-crash/result.json:3`、`.../combined/h1/result.json:3`、`.../matrix.json` 内嵌 scenario stdout。
  - `src/release/validate.ts:269` 对 sourceEvidence 只拒绝 `workflowLoaded === false`，不要求 `=== true`；`probes/h7-05-candidate-denominator.mjs:113` 同样只拒绝 false，并在 `:16/:154` 为合成 denominator 记录写入 `workflowLoaded:true`，掩盖了 sourceEvidence 未加载包的问题。
- **违反**：§12.8（禁止从仓库 src/未冻结工作树获取被测实现；禁止以测试注入或源级探针冒充产品结果；所有证据须绑定候选与实际 loaded bundle）、C-12、A23/A24/A27/HC08/V01–V13/V23/A01–A20、A32/V24。
- **关闭条件**：将这些探针改为解包冻结 tarball 并加载实际 bundle，或降级为组件证据并移出产品 sourceEvidence；重跑受影响证据，写入完整 binding、loaded path/hash 与真实 `workflowLoaded:true`；删除/重跑 working-tree 嵌套证据；收紧 validator 与 denominator，使受强制检查的 sourceEvidence 缺失或非 true 的 `workflowLoaded` 直接 fail closed。

### R-SPEC-05 — 旧 H1–H6 证据刷新不完整（无 H1/H3），A01–A20 denominator 仅映射单一 crash matrix，变更影响未复验
- **证据**：
  - `docs/acceptance/2026-12-21-h7-03/refreshed/` 仅含 `2026-12-10-h2`、`2026-12-11-h4`、`2026-12-11-h5`、`2026-12-11-h6`，无 `2026-12-10-h1*`、`2026-12-10-h3` 刷新目录；`refresh.md:17` 却声称旧 H1–H6 全部重跑。
  - `675a641..64d757f` 修改了共享实现：`src/core/gates.ts`、`src/core/reducer.ts`、`src/integrations/host.ts`、`src/integrations/coding-loop.ts`、`src/execution/managed-check.ts`、`src/execution/finalize.ts`、`src/execution/serial-sdd.ts`、`src/integrations/runtime-ports.ts`、`src/integrations/production-evidence.ts` 等 14 个源文件；按 §12.8 不能假设 H1/H3 等旧证据不受影响，且无复用等价证明。
  - `probes/h7-05-candidate-denominator.mjs:48-91`：`common` 只保留 JSON，`sourceForRaw` 未单列的 A01–A20 全部落入 `common`，实际每个 `2026-12-11-h7/candidate/denominator/A01..A20.json` 的 `sourceEvidence` 都只有单一 `refreshed/2026-12-11-h5/crash/matrix.json`；这些 ID 要求的 Task/Facade 委派、envelope/epoch、stale cancel、claim/ACK、managed open、review 边界等场景并未被该 crash matrix 覆盖。V14–V22 则仅映射 `performance/current.json` 与 `performance/long-300.json`。
- **违反**：§12.8（候选包变化后必须重跑映射至变更的产品 fixture、故障测试和 reviewer；无法证明依赖闭包未受影响按受影响处理；旧证据复用须有冻结规则和独立复核记录）、A01–A20、V14–V22、A32/V24。
- **关闭条件**：列出 675a641..64d757f 变更影响的验收 ID/入口/证据依赖；在冻结 64d757f 上重跑 H1/H3 及所有受影响产品/故障 fixture（或提交可独立复核的依赖闭包等价证明并记录复用依据）；为 A01–A20、V14–V22 等每个 ID 提供对应场景的候选绑定证据并重新生成 denominator。

### R-SPEC-06 — 最终候选 H7-01 预检晚于 H7-02 证据生成，且预检测试日志未在最终候选重跑
- **证据**：
  - `docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json:3,5`：`generatedAt: 2026-12-22T04:43:13.186Z`，`candidateHead: 64d757f...`。
  - H7-02 证据生成时间早于该时点：`hc-host/result.json` `02:48:14Z`、`d2-feature/result.json` `03:31:33Z`、`host-dual-pass/result.json` `03:40:48Z`、`dual-pass/result.json` `04:27:32Z`、`a23-pack/result.json` `04:30:09Z`；仅 `a30-candidate/result.json` 为 `04:47:44Z`。
  - 在提交 `64d757f` 中 `h7-01-binding.json` 绑定的是 `26cb2d8...`（generatedAt `02:22:04Z`）；`0663a23` 才把绑定改为 `64d757f`，且该提交只更新了 `preflight/architecture.json`、`performance.json`、`h7-01-binding.json`，未重跑 `preflight/workflow-tests.log`（最后更新于 `5faea3b`，12-21 17:27）和 `preflight/subagents-tests.log`（12-19 10:50）。
- **违反**：计划 §11.9/§12 矩阵 H7-02 依赖 H7-01、H7-01“后续条目 NOT_RUN 并明确待办”、§12.8 变更影响复验与预检冻结要求；交接包声称“H7-01 预检均已在最终候选上重跑并绑定”与证据不符。
- **关闭条件**：先在冻结 64d757f 上完成完整 H7-01 预检（`validate --phase preflight`、architecture/performance、workflow/subagents 测试与 tsc），归档带候选绑定的新日志/结果，再重跑或接受依赖的 H7-02 fixture；如存在可复用旧日志，需补充 §12.8 允许的复用依据与独立记录。

---

## P2 发现

### R-SPEC-07 — 候选冻结记录的 expected-evidence 哈希已过期
- **证据**：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:122` 的 `fixtures["docs/acceptance/2026-12-11-h7/expected-evidence.json"]` 为 `0a46c222dcd30e09125555eee2a367274c5de18f0d796c4839489a22b55b3c6a`；当前 `expected-evidence.json` 实测 SHA-256 为 `1f53f76612b340d774427717905fe2a9159e032999e814d5fee78f325681b457`。`0663a23` 同时更新了 candidate/result.json 与 expected-evidence.json，但 fixtures 字段仍保留 64d757f 时的旧 manifest 哈希（`git show 64d757f:docs/acceptance/2026-12-11-h7/expected-evidence.json` 正是 `0a46c...`）。
- **违反**：§12.8（候选冻结记录 commit、tarball、bundle、fixture/probe 版本与 expected-evidence 清单 hash 必须对应同一冻结候选）、A32/V24 证据身份绑定。
- **关闭条件**：重新生成候选冻结记录，写入最终 `expected-evidence.json` 及 fixtures/probes 的最新 SHA-256，并记录 0663a23 刷新 denominator/manifest 的变更影响与复验结果；确保冻结记录与实际验证输入一致。

### R-SPEC-08 — 交接包/刷新文档仍含旧候选身份且相互矛盾；handoff 修改未提交
- **证据**：
  - `docs/acceptance/2026-12-21-h7-03/review-handoff.md:18,24-26,51` 仍写候选 `675a641`、tarball `acddcfa...`、bundle `848d...`、H7-01 绑定 `675a641`，而文件头 `:1,5-7` 写最终候选 `64d757f`/`526256`/`f9fd`；`:34,48,71` 声称 H1–H6 已重跑。
  - `docs/acceptance/2026-12-21-h7-03/refresh.md:5-7,17` 仍以 `675a641`/`acddcfa`/`848d` 为候选身份。
  - `docs/acceptance/2026-12-21-h7-convergence/review-handoff.md:10,38,43` 仍为 `2df73e7`；`model-authorization.md:1` 仍为 `e3bc25f`；`reference.md:3,6,12` 仍为 `1dca238`/`8596471`；`docs/acceptance/2026-12-21-h7-03/review/summary.json` 仍为 `675a641` NOT_READY（未标历史）。
  - `git status` 显示 `M docs/acceptance/2026-12-21-h7-03/review-handoff.md` 未提交。
- **违反**：§12.8 候选/证据身份一致、V24 审查记录完整性；前轮 SPEC-09 未关闭。
- **关闭条件**：统一更新或明确标注历史归档，使最终 H7-03 引用的所有 handoff/reference/model-authorization/refresh 文档一致指向 `64d757f`/`526256`/`f9fd`；如实记录本次刷新范围（含未刷新项）；提交最终 handoff 修改，历史 NOT_READY 报告保留并明确标注历史 candidate。

### R-SPEC-09 — 最终候选的 §12.8 审查清单/风险领域/验收映射/支持边界/批准延期未在 H7-01 预检前登记
- **证据**：仓库内未发现针对最终候选 64d757f、在 H7-01 预检前登记的审查清单或 `review-checklist` 文件；`docs/acceptance/2026-12-21-h7-03/review-handoff.md` 仅有四路分工与旧候选章节，且本次修改未提交；`defects.md` 未包含已批准延期项章节。
- **违反**：§12.8（“在 H7-01 预检前登记该次候选的审查清单、风险领域、对应验收 ID、明确支持边界、缺陷台账和已批准延期项”）、A32/V24。
- **关闭条件**：建立并提交针对 64d757f 的审查清单，明确风险领域、对应 A/HC/V/ARC/UI 验收 ID、支持边界、缺陷台账和已批准延期项，并记录其相对于 H7-01 预检的登记时间；如作为补救后补登记，需在记录中明确说明并重新执行受影响预检/审查。

---

## 已核对通过/正常项摘要

- **候选包与源码身份**：workflow tarball SHA-256 `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`；tarball 内 `package/bundle/index.js` SHA-256 `f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`；tarball 内 `package/src` 与 `package.json` 和 git `64d757f` 一致；candidate/result.json `sourceCommit=64d757f`、`sourceDirty=false`。
- **expected-evidence / denominator**：114 项 manifest 中 110 PASS、4 NOT_RUN（H7-03/A32/V24 为 `independent_review_pending`，H7-04 为 `production_authorization_required`）；108 个已生成 denominator 均 PASS 且 `candidateBound=true`；110 PASS 条目的 136 个 evidence 引用均存在、哈希匹配、顶层 JSON binding 与最终候选 identity 一致，无 `workflowLoaded:false` 顶层引用。
- **§9.2 相关证据**：`docs/acceptance/2026-12-21-h7-02/hc05-check-runner/result.json` 覆盖 Node/Python/Rust/Java/Go、cwd、signal、compileError、redContract、reportContract、skip、timeout、cleanup 且全 true；C-05 的无报告 Red 退路已有对应测试记录；但 C-16/C-17 与独立关闭记录问题仍未解决（见 R-SPEC-01/R-SPEC-02）。
- **H7-02 局部通过项**：`d2-feature`、`d2-bug`、`d2-complex`、`managed-writing`、`managed-investigation`、`chat-plan`、`long-check`（checkMs 305046 >= 300000）、routing 64/64 ×2、`dual-pass`/`dual-conflict`/`host-dual-pass`（workflowLoaded true 且 dual 系列记录 loaded bundle）、`a23-pack`（standard reviewFailures 1/reviewPasses 2，complex reviewPasses 7）、`hc-host`、`hc-gate-negatives`、`hc02-controls`、`hc09-version` 均已生成并绑定 `64d757f`；但其产品探针加载来源与证据冻结问题见 R-SPEC-03/R-SPEC-04。
- **H7-04 production**：保持 NOT_RUN（`production_authorization_required`），未发现越权生产授权证据；本复审未运行付费模型、未修改仓库文件。

**最终判定：NOT_READY**。上述 P1 发现（R-SPEC-01..R-SPEC-06）均为候选通过前必须修复或按 §12.8 正式批准延期并完成独立复核的事项；R-SPEC-07..R-SPEC-09 需在最终 H7-03 归档前修正证据/文档一致性。