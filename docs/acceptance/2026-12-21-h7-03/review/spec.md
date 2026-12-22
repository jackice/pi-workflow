## Verdict: NOT_READY

本轮只读复审未修改任何仓库文件、未运行付费模型、未执行写入型命令。依据已核对计划 v2.5.1、候选 675a641 的证据、denominator、H7-02 结果、refreshed 证据与缺陷台账，当前不能签发 H7-03 候选通过：存在未批准的 open P2、直接产品证据未加载候选包（`workflowLoaded:false`）却被验证器接受、旧 H1–H6 证据刷新不完整、refreshed 证据身份不可完整追溯、denominator 生成器绑定来源不符合 §12.8。

### Findings

**SPEC-01 — P1 — C-16/C-17 仍为 open，无批准延期或独立复核，且 C-17 影响必做契约**
- 证据：`docs/acceptance/2026-12-21-h7-convergence/defects.md`，C-16 `open`、C-17 `open`。C-17 明确涉及 HC09 仅测 Pi 1.9.1、HC02 旧 attemptId 拒绝缺失、dual-pass 等证据 `workflowLoaded:false`、A23 负向场景不足。
- 复现/证据：
  - `docs/acceptance/2026-12-21-h7-02/hc09-version/result.json`：`piVersion: "1.9.1"`，仅验证 `versionAtLeast180`，未在 §12.1 HC09 指定的 Pi 1.8.0/最低支持版本上执行。
  - `docs/acceptance/2026-12-21-h7-02/hc02-controls/result.json`：checks 无旧 attemptId 控制拒绝项。
  - `docs/acceptance/2026-12-21-h7-02/dual-pass/result.json`、`dual-conflict/result.json`、`host-conflict/result.json`：`binding.workflowLoaded: false`。
  - 未发现针对 C-16/C-17 的批准延期记录或独立 Reviewer 关闭记录。
- 违反：§12.8（P2 延期须记录影响/范围/理由并获用户或授权发布负责人批准，且独立 Reviewer 确认不违反必做验收；未批准 P2 继续处理）、V24、A32、HC09、HC02、A23。
- 关闭条件：补齐 C-17 涉及的 HC09/HC02/A23 必做负向证据，或提交覆盖影响范围且经批准的正式延期表；C-16 修复并复验，或同样提交有批准记录的延期；两者均需独立 Reviewer 签字确认不影响必做契约。

**SPEC-02 — P1 — H7-02 顶层产品证据存在 `workflowLoaded:false`，validator 未拒绝**
- 证据：`docs/acceptance/2026-12-11-h7/expected-evidence.json` 的 H7-02 evidence 直接列入 `2026-12-21-h7-02/dual-pass/result.json`、`dual-conflict/result.json`、`host-conflict/result.json`；三者 `binding.workflowLoaded` 均为 `false`。
- 代码依据：`src/release/validate.ts:268` 仅在 `sourceEvidence` 循环内拒绝 `binding.workflowLoaded === false`；顶层 evidence 循环 `src/release/validate.ts:215-325` 未检查顶层 `binding.workflowLoaded`。`src/release/validate.ts:327-334` 还明确把 `dual-pass`、`dual-conflict`、`host-conflict` 列为 H7-02 必查 surface。
- 复现：读取上述 JSON 的 `binding.workflowLoaded`；对照 `validate.ts` 顶层校验路径，可见其不被拒绝。
- 违反：§12.8（产品探针必须实际加载冻结包、记录实际 loaded path/bundle/hash，不得以测试注入或源级探针冒充产品结果）、C-11 关闭条件“拒绝 false”、C-17、A32/V24。
- 关闭条件：在冻结候选 tarball 实际加载的产品入口重跑上述场景，证据 `binding.workflowLoaded` 为 `true` 且记录实际加载路径/bundle hash；同时修改 validator 使顶层 evidence 的 `binding.workflowLoaded === false` 也 fail closed。

**SPEC-03 — P1 — 旧 H1–H6 证据未完整刷新，且无 §12.8 要求的复用记录/依赖闭包证明**
- 证据：`docs/acceptance/2026-12-21-h7-03/refreshed/` 仅包含 H2 的 a34/v10-v12/v11-v13/v12-reverse/v20-ab、H4 fanout-dispatch、H5 crash/h5-05/performance/projection/ui、H6 的 h6-02-packed/h6-04/h6-05/offline-close/preflight；**没有刷新 H1（`2026-12-10-h1*`）和 H3（`2026-12-10-h3`）证据**，也未发现 `refresh.md`/复用记录/等价性声明。
- 证据映射：`probes/h7-05-candidate-denominator.mjs:44-55, 87` 的 `common` 仍大量引用旧 markdown：`2026-12-10-h1-exit/h1-exit.md`、`2026-12-10-h2/h2-exit-summary.md`、`2026-12-10-h3/h3-exit-summary.md`、`2026-12-11-h4/...`、`2026-12-11-h5/...`、`2026-12-11-h6/h6-exit-summary.md`。统计：denominator `sourceEvidence` 中 refreshed JSON 153 条、old JSON 78 条、old MD 235 条；`h3-exit-summary.md` 被 29 个 ID 引用，`h5-05.md` 被 22 个 ID 引用，`h2-exit-summary.md` 等被 20 个 ID 共用。示例：`docs/acceptance/2026-12-11-h7/candidate/denominator/A02.json`、`A08.json` 的 sourceEvidence 只有通用旧文档加 `refreshed/2026-12-11-h5/crash/matrix.json`。
- 变更范围：`8596471..675a641` diff 显示共享实现发生改动（`src/core/reducer.ts`、`src/core/gates.ts`、`src/integrations/host.ts`、`src/execution/review-port.ts`、`src/execution/serial-sdd.ts`、`src/evidence/*`、`src/execution/finalize.ts` 等），不能仅凭旧候选证据假设依赖闭包未变。
- 违反：§12.8（候选包变化后必须重跑映射至变更的产品 fixture/故障测试/reviewer；无法证明依赖闭包未受影响按受影响处理；复用旧证据须有冻结规则允许且带独立复核的复用记录）、V24、A32。
- 关闭条件：对受共享实现变更影响的 H1–H6 证据在 675a641 最终候选上重跑并归档到当前候选；或为每条复用证据提交可独立复核的输入/执行依赖闭包等价证明，并明确保留原候选与等价依据。

**SPEC-04 — P1 — denominator 生成器从工作树取 bundle hash，且仅对 HC 强制候选绑定，A/ARC/UI/V 映射过弱**
- 证据：`probes/h7-05-candidate-denominator.mjs:10-16` 计算 `workflowBundleSha256: sha256File(path.join(repo,'bundle/index.js'))`、`subagentsBundleSha256: sha256File('../pi-subagents/bundle/index.js')`、`gateSha256: sha256File('../pi-approval-gate/index.ts')`，并非取自冻结候选 tarball 解包产物。当前工作树 hash 与 candidate 恰好一致（848d…、b634…、3cf07f…），但生成来源不可信。
- 绑定检查：`probes/h7-05-candidate-denominator.mjs:104-115` 的 `hasCandidateBinding` 仅在 `:148` 对 `id.startsWith('HC')` 执行（`hcBound = ... : true`）；A/ARC/UI/V ID 不要求 sourceEvidence 具备候选绑定。`sourceOk`（`:122-142`）仅检查若干失败字段，非 JSON 直接为 true，缺乏逐 ID 严格正例 schema。
- 复现：按 `sourceFor` 逻辑，许多 A/V/UI ID 落到 `common`，例如 `A02.json`、`A08.json` 只有通用旧文档 + 单一 refreshed crash matrix，无法证明对应 A02/A08 场景在最终候选上实际通过。
- 违反：§12.8（冻结凭据从实际包采集；证据须绑定候选、实际 loaded path/bundle/hash）、§12.5、C-11（严格 schema/候选绑定、分母逐项绑定）、A32/V24。
- 关闭条件：从冻结候选 tarball/解包 bundle 派生所有 hash；对全部 A/ARC/UI/V/HC 强制 `hasCandidateBinding` 与正例 schema；为每个 ID 提供对应场景的实际可执行证据源，重生成并复核 denominator。

**SPEC-05 — P1 — refreshed H5 crash 证据身份不完整：嵌套结果无候选绑定且场景记录 working-tree**
- 证据：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/matrix.json` 顶层 `binding.candidateHead` 为 675a641，但其中 `h1-parent-crash` 场景 stdout 含 `"candidate": "working-tree"`（非冻结候选身份）。
- 嵌套证据缺口：以下 19 个 JSON 无 `binding.candidateHead`/`candidateHead`：`crash/combined/cleanup-evidence.json`、`combined/h1/crash-state.json`、`combined/h1/result.json`、`combined/repair-apply.json`、`combined/repair-dry-run.json`、`combined/result.json`、`combined/workflow-recover-apply.json`、`combined/workflow-recover-dry-run.json`、`combined/workflow-recover-second.json`、`h1-parent-crash/result.json`、`inventory.json`、`managed-check/crash-state.json`、`managed-check/result.json`、`two-runtime/hold-done.json`、`two-runtime/hold-state.json`、`two-runtime/peer-ready.json`、`two-runtime/peer-result.json`、`two-runtime/result.json`、`workspace/result.json`。
- 违反：§12.8（所有产品探针记录实际候选、loaded path/bundle/hash、原始记录；禁止未冻结工作树实现冒充产品）、C-12、A32/V24。
- 关闭条件：用冻结候选 tarball/解包 bundle 重跑 crash 场景，所有嵌套结果与顶层证据写入一致的候选 binding 与 loaded path/hash；删除或明确标记旧的 `working-tree` 候选字段来源。

**SPEC-06 — P1 — H7-02 A24 matrix 探针直接 import 仓库 src，不符合 packed 产品证据要求**
- 证据：`probes/h7-02-a24-matrix.mjs`（`675a641..HEAD` diff 第 9 行附近）存在 `import { builtinPlaybooks } from '../src/playbooks/builtin.ts';`。该探针结果 `docs/acceptance/2026-12-21-h7-02/a24-matrix/result.json` 被 H7-02 expected-evidence、`A24.json`、`HC08.json` 作为 sourceEvidence 引用。
- 违反：§12.8（禁止从仓库 src 或链接指向未冻结 checkout 获得被测实现；源级测试单独登记为组件证据，正式产品验收不得以其代替实际执行）、C-12、A24/HC08。
- 关闭条件：A24/HC08 的产品证据改为从冻结 tarball 加载实际 bundle 执行，记录 loaded path/bundle/hash；源级 `builtinPlaybooks` 测试仅作为独立组件证据，不进入正式 product sourceEvidence 或明确降级用途后重跑。

**SPEC-07 — P1 — C-01–C-15 仅“resolved（待独立复核）”，独立关闭记录与 H7-03/V24/A32 审查产物尚未形成**
- 证据：`docs/acceptance/2026-12-21-h7-convergence/defects.md` 中 C-01..C-15 全部为 `resolved（待独立复核）`；`docs/acceptance/2026-12-11-h7/expected-evidence.json` 中 `H7-03.status=NOT_RUN`（`independent_review_pending`）、`A32.status=NOT_RUN`、`V24.status=NOT_RUN`。当前未见四路独立 Review 关闭记录、review summary（`src/release/validate.ts:168-187, 335-360` 要求 >=4 名 reviewer 且各自 verdict READY）。
- 违反：§11.9 H7-03 放行条件、§12.8（P0/P1 必须由独立 Reviewer 确认关闭条件及影响回归；“待独立复核”不构成关闭）、A32/V24。
- 关闭条件：完成四路独立审查并归档具名 Review 记录/Review summary，逐项记录 C-01..C-15 的复现、修复提交、回归证据和独立确认结果；P0/P1 清零后再运行 candidate validator 产生 H7-03/A32/V24 状态。

**SPEC-08 — P2 — H7-01/H7-02 时间顺序及 sourceCommit 追溯需澄清**
- 证据：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json` generatedAt `2026-12-21T08:40:08.591Z`；H7-02 结果生成时间约 `08:47-09:21Z`（如 `managed-writing` 08:48、`d2-complex` 09:02、`d2-feature` 09:12）；`docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json` generatedAt `2026-12-21T09:27:28.060Z`。`docs/acceptance/2026-12-21-h7-02/a23-pack/result.json` 的 `sourceCommit` 是 `3c5929aa0caa22ee58d9902183f57c6cc52b34ce`（证据提交），不是候选 head 675a641（虽其 `binding.candidateHead` 为 675a641）。
- 违反：§11.9 H7-02 依赖 H7-01、§12.8 冻结候选/证据时序与来源追溯。
- 关闭条件：确认并记录可接受的预检先后顺序（或在最终候选上先完成 H7-01 preflight 再重跑 H7-02）；对 a23-pack 等 evidence 记录候选构建提交与证据提交的不可变映射，证明 tarball/bundle 确为 675a641 候选。

**SPEC-09 — P2 — 其余 H7-03 证据文档仍含旧候选身份，需清理或明确历史归档**
- 证据：
  - `docs/acceptance/2026-12-21-h7-convergence/review-handoff.md` 仍写候选源码提交 `2df73e7`，验证摘要为旧轮次。
  - `docs/acceptance/2026-12-21-h7-convergence/reference.md` 基线仍为 `1dca238` / 最后冻结候选 `8596471`。
  - `docs/acceptance/2026-12-21-h7-convergence/packed-e2e/result.json` `sourceCommit: "2df73e7e..."`、tarball sha `ae2abff...`，非 675a641。
  - `docs/acceptance/2026-12-21-h7-convergence/model-authorization.md` 仍写候选 `e3bc25f` 与 tarball `ae2abff...`。
  - 主审 IRC 通知 `2026-12-21-h7-03/review-handoff.md` 与 `refresh.md` 已在 commit `b3edd05` 补齐；按“不要再探索”要求，本轮报告未读取这两份新文档，仅基于已审计证据文件提出其余旧文档问题。
- 违反：§12.8 候选冻结身份/证据来源一致、V24 审查记录完整性。
- 关闭条件：确保最终 H7-03 引用的所有 handoff/reference/packed-e2e/model-authorization 或归档说明明确绑定 675a641 及最终证据；旧候选文档标注历史不可作为当前 H7-03 依据。

### 已核对证据摘要

- 计划：`/Users/jackice/dev/src/github.com/jackice/dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md` SHA-256 实测 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`，与 `reference.md`/预期一致；已核对 §9.2、§11.9、§11.11、§12.1、§12.2、§12.5、§12.6、§12.8。
- 候选冻结：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json` `sourceCommit=675a641...`、`sourceDirty=false`、`allPassed=true`；workflow tarball sha `acddcfa...`、bundle `848d...`；subagents bundle `b634...`；gate `3cf07f...`；工作树对应 bundle hash 抽查一致。候选 `packages` 的 load checks 与 isolatedAgentDir 均 true。
- expected-evidence：`docs/acceptance/2026-12-11-h7/expected-evidence.json` 共 114 items；H7-01/H7-02 PASS，H7-03/A32/V24 `NOT_RUN`（`independent_review_pending`），H7-04 `NOT_RUN`（`production_authorization_required`）；其余 A/ARC/HC/UI/V 全部 PASS。证据引用文件存在性及 SHA-256 核对结果：137 项匹配、0 missing、0 mismatch。
- denominator：108 个 `docs/acceptance/2026-12-11-h7/candidate/denominator/*.json` 均 PASS；逐项 `binding`（candidateHead/tarball/bundle）与候选匹配；所有 `sourceEvidence` 路径存在且哈希匹配（0 异常）。但生成来源与映射弱化见 SPEC-03/SPEC-04。
- H7-02 真实模型/专项证据（均绑定候选 675a641）：
  - `d2-feature/result.json`：feature-simple，deepseek-v4.1-flash，completed/passed，files 含 delivery-receipt/final-review/regression/snapshot/report/task-evidence。
  - `d2-complex/result.json`：feature-complex，completed/passed，files 含 task-evidence；但本次未逐行展开其原始两 Task 子证据，需实现/证据复审确认。
  - `d2-bug/result.json`：bug-fix-standard，completed/passed。
  - `managed-writing/result.json`、`managed-investigation/result.json`：writing/investigation standard completed，checks 全 true。
  - `chat-plan/result.json`：gpt-6-luna，chat/use/pin/plan/override checks 全 true。
  - `routing/openai-codex-gpt-6-luna.json`、`...-sol.json`：各 64/64 passed，绑定候选，workflowLoaded true。
  - `long-check/result.json`：checkMs `305048`（>=300000），slo checkPassed true；`a27-slo.json`/`a27-runtime.json` allPassed true。
  - `host-dual-pass/result.json`：主审 fail、独立 pass 的 blocked 结果，workflowLoaded true。
  - `hc09-version/result.json`：仅 Pi `1.9.1`（C-17）；`hc02-controls/result.json` 无旧 attemptId 拒绝项（C-17）。
  - `dual-pass`、`dual-conflict`、`host-conflict`：`binding.workflowLoaded=false`（SPEC-02）。
  - `a23-pack/result.json`：standard 失败重修后重审通过（reviewFailures 1/reviewPasses 2），complex completed；sourceCommit 为证据提交 3c5929a（SPEC-08）。
- H7-01 preflight：`docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json` 绑定 675a641，allPassed true；`architecture.json` 5 项 checks 均 true；时间晚于 H7-02 结果（SPEC-08）。
- refreshed 证据：顶层结果多数绑定 675a641 且 allPassed true；缺 H1/H3 刷新；H5 crash 存在 19 个无绑定嵌套 JSON 和 `"candidate":"working-tree"` 记录（SPEC-03/SPEC-05）；`refreshed/2026-12-11-h6/preflight.json` 使用真实 `/Users/jackice/.pi/agent` 并含 7 个历史 cancelled workflows/owners/workspaces，若作为隔离产品 fixture 需复核其用途。
- 缺陷台账：C-01..C-15 全部 `resolved（待独立复核）`；C-16/C-17 `open`；未发现批准延期表（SPEC-01/SPEC-07）。
- 探针适配核对：`675a641..HEAD` 探针差异主要是证据根路径改到 `2026-12-21-h7-02`、candidate 路径改到 convergence candidate、补 `.gitignore`/`.test-output` 报告写入等；已确认 `probes/h7-02-a24-matrix.mjs` 直接 import `../src/playbooks/builtin.ts` 的产品证据问题（SPEC-06），其余未完成逐文件全量逐断言审阅。