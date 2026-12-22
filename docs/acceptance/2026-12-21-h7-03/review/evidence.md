Verdict: **NOT_READY**

本次为只读复审；未修改任何仓库文件、未运行会写入仓库的命令、未调用付费模型。

## Findings

### EV-H7-01 (P1) — H7-02 证据并非从冻结 tarball 加载，而是直接加载工作树 bundle/src

- **文件**：
  - `probes/h7-02-production-real.mjs:17-19,66`（`workflowBundle`/`subagentsBundle`/`gateBundle` 指向仓库及兄弟仓库工作树文件）
  - `probes/h7-02-routing-run.mjs:14-15`、`probes/h7-02-chat-plan.mjs:20`、`probes/h7-02-managed-writing.mjs:56`、`probes/h7-02-managed-investigation.mjs:52`、`probes/h7-02-long-check.mjs:16`、`probes/h7-02-host-dual-pass.mjs:37`
  - `probes/h7-02-host-conflict.mjs:4-6`（直接 import `../src/integrations/host.ts`）
  - `probes/h7-02-dual-pass.mjs:18,49`（不加载任何扩展，却写入 `workflowLoaded:false` 的候选绑定）
  - `probes/h7-candidate-binding.mjs:7-18`（从工作树读取 bundle 哈希，`workflowLoaded` 由调用方常量传入，默认硬编码 `true`）
  - 刷新旧证据探针：`probes/h2-a34-probe.mjs`、`h2-v10-v12-probe.mjs`、`h5-02-a03-a05-probe.mjs`、`h6-04-rollback.mjs:49-50` 等重新 `npm pack`/`bun run build` 工作树；`probes/h6-05-inspect.mjs:4-5` 直接 import 仓库 src；`probes/h6-02-packed.mjs:8` 直接加载兄弟仓库 `bundle/index.js`。
- **违反契约/验收**：§12.8“所有 H7-02 产品探针在独立临时 agentDir/project 中实际安装、加载指定冻结 tarball，禁止从仓库 src 或链接指向未冻结 checkout 获得被测实现”；C-12 关闭条件；C-12 台账标“resolved（待独立复核）”与证据不符。
- **复现/证据**：上述探针路径直接可核对；`h7-02` 结果下的 `binding.workflowTarballSha256` 取自 `candidate/result.json`，而实际执行路径是 `bundle/index.js`/`src`，并非解包候选 tarball。产品源码在 `675a641..HEAD` 未变、当前 bundle 与 tarball 哈希与候选一致，只能证明字节等价，不能证明遵守“只加载冻结 tarball”的取证契约。
- **关闭条件**：H7-02 与受影响的旧矩阵探针统一改为解包并加载 `2026-12-21-h7-convergence/candidate/packages/*.tgz`，在独立临时 agentDir/project 运行，记录实际加载路径与哈希；在最终候选 `675a641` 上重跑受影响证据并撤销当前工作树加载证据。

### EV-H7-02 (P1) — Validator 未拒绝直接 H7-02 证据的 `workflowLoaded:false`，C-11 关闭结论不成立

- **文件**：`src/release/validate.ts:266-268`（`workflowLoaded === false` 检查只存在于 `record.sourceEvidence` 循环，外层的 `item.evidence` 检查未覆盖）；`src/release/validate.ts:245-248,303-329`。
- **证据路径**：
  - `docs/acceptance/2026-12-21-h7-02/dual-pass/result.json` → `binding.workflowLoaded: false`
  - `docs/acceptance/2026-12-21-h7-02/dual-conflict/result.json` → `binding.workflowLoaded: false`
  - `docs/acceptance/2026-12-21-h7-02/host-conflict/result.json` → `binding.workflowLoaded: false`
  - 另外 `a23-scope/result.json`、`a24-matrix/result.json`、`a27-slo.json`、`a27-runtime.json`、`a30-candidate/result.json` 的 `binding` 根本没有 `workflowLoaded` 字段，外层也未要求必须为 `true`。
- **违反契约/验收**：§12.5/§12.8 严格 schema、来源和候选绑定；C-11（“拒绝 `workflowLoaded:false`”）与 C-17（`dual-pass` 等证据仍 `workflowLoaded:false`）；V24。
- **复现/证据**：实际运行 candidate validator（只读）输出 `{"ok":false,"counts":{"PASS":110,"FAIL":0,"NOT_RUN":3},"blockers":["H7-03:NOT_RUN:independent_review_pending","A32:NOT_RUN:independent_review_pending","V24:NOT_RUN:independent_review_pending"]}`；H7-02 被判 PASS，上述三个直接证据未被阻断。`docs/acceptance/2026-12-11-h7/expected-evidence.json` 的 H7-02 证据列表明确包含 `dual-pass/result.json`、`dual-conflict/result.json`、`host-conflict/result.json`。
- **关闭条件**：Validator 对直接 `item.evidence` 同样强制 `workflowLoaded === true`（或拒绝 `false`/缺失），并在 `dual-pass`/`dual-conflict`/`host-conflict` 等探针真实加载候选包后重跑或移出 H7-02 通过证据；重跑 validator 输出无 `FAIL` 且 H7-02 不再依赖未加载候选包证据。

### EV-H7-03 (P1) — 探针/fixture/manifest 身份未冻结，H7-02 与刷新证据产生于脏工作树

- **文件/证据**：
  - `docs/acceptance/2026-12-21-h7-convergence/candidate/result.json` 的 `fixtures` 仅冻结 19 个探针，未包含实际使用的 10 个 H7-02 探针：`h7-02-a23-scope.mjs`、`h7-02-a24-matrix.mjs`、`h7-02-a27-pi-slo.mjs`、`h7-02-complex-variant.mjs`、`h7-02-hc-gate-negatives.mjs`、`h7-02-hc-host.mjs`、`h7-02-hc02-controls.mjs`、`h7-02-hc03-payload.mjs`、`h7-02-hc05-check-runner.mjs`、`h7-02-hc09-version.mjs`；也未冻结任何刷新用 H2/H4/H5/H6 探针。
  - 候选冻结的 fixture 哈希与当前文件不一致：`probes/h9-convergence-packed-e2e.mjs` 冻结 `8ed502ab…`，当前 `69085103…`；`probes/h7-candidate-binding.mjs` 冻结 `b102bc3e…`，当前 `00f48fe8…`；`docs/acceptance/2026-12-11-h7/expected-evidence.json` 冻结 `d9a8d040…`，当前 `69684e26…`。这些修改发生在 `3c5929a`（18:14），晚于刷新运行时间（09:49–09:57Z）及 H7-02 运行（08:46–10:11Z）。
  - `docs/acceptance/2026-12-21-h7-02/a23-pack/result.json`：`sourceCommit: 3c5929aa…`，不是候选 `675a641…`；使用的是被 `3c5929a` 修改后的 h9 探针，而非候选冻结的 `8ed502ab…`；该文件是 A23 denominator 的 `sourceEvidence`。
  - `docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/a23-packed/result.json`：`sourceCommit: 5faea3b…`、`sourceDirty: true`；`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/matrix.json` 内嵌的 `a23-packed-fail-replay` summary 同样为 `sourceCommit: 5faea3b…`、`sourceDirty: true`，而该矩阵是 A01 denominator 的 `sourceEvidence`。
- **违反契约/验收**：§12.8“冻结凭据从实际包采集；工作树有未提交改动时，在干净、可追溯的隔离 checkout 构建，不能用工作树混合产物发布”“记录 fixture 与 probe 版本、expected-evidence 清单 hash”“禁止只改绑定字段伪造新运行”；C-12/C-11；V24；A01/A23。
- **关闭条件**：冻结候选记录实际使用的全部探针、脚本文本哈希与当前 expected-evidence manifest 哈希；在干净隔离 checkout 上重跑受影响的 H7-02/刷新证据，替换 `sourceDirty:true` 与 `sourceCommit != 675a641` 的记录；对完整证据重新计算 denominator/manifest 哈希后再跑 validator。

### EV-H7-04 (P1) — 真实模型授权清单绑定旧候选 `e3bc25f`，未覆盖最终候选 `675a641`，且未纳入证据清单

- **文件**：`docs/acceptance/2026-12-21-h7-convergence/model-authorization.md:1-8,13-15`；`docs/acceptance/2026-12-11-h7/expected-evidence.json`（未收录该文件，H7-02 证据 17 项中无授权文件）；`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`（`fixtures` 无授权文档哈希）。
- **证据**：授权文档第 1 行写“候选 e3bc25f”，第 4 行写 workflow tarball `ae2abff10c…`、bundle `cb35d340…`；最终候选为 `675a641`、tarball `acddcfa6…`、bundle `848d3623…`（见 `2026-12-21-h7-convergence/candidate/result.json`）。`model-authorization.md` 仅由 `0cb4bff` 提交，未在 `675a641`/`edcf4b4` 后刷新；H7-02 真实模型证据的 `generatedAt` 全在 `2026-12-21T08:46Z–10:11Z`，晚于最终冻结 `08:40Z`，但授权记录仍指向旧候选。文档也没有按 `h7-02-authorization-scope.md` 要求记录本次实际授权上限、时间窗、fixture/证据目录与批准人。
- **违反契约/验收**：§12.8“已有授权仍需覆盖当前实际目标和费用范围”；§12.6“真实模型执行需明确用户授权”；`h7-02-authorization-scope.md` 授权字段要求；H7-02/V19/V20/V24。
- **关闭条件**：将授权清单更新并绑定最终候选 `675a641`（tarball/bundle 哈希一致），把授权文件纳入 expected-evidence/H7-01 或 H7-02 manifest 证据并记录哈希；补充本次真实模型授权范围（模型集合、调用上限/预算、时间窗、fixture/evidence 目录）及用户批准记录。

### EV-H7-05 (P1) — `host-dual-pass` 实际使用同一模型执行 primary/independent，未落实授权的双模型审查映射

- **文件/证据**：
  - `probes/h7-02-host-dual-pass.mjs:36`：只写一份 `agents/reviewer.md`，`model` 默认 `zkdn-ds-proxy/deepseek-v4.1-flash`，primary/independent 共用。
  - `docs/acceptance/2026-12-21-h7-02/host-dual-pass/result.json`：`model: zkdn-ds-proxy/deepseek-v4.1-flash`；两条 `hostReviews` 的 `model` 均为 `task-reviewer`；checks `distinctReviewers:true` 仅比较 reviewer 字符串前缀。
  - `docs/acceptance/2026-12-21-h7-02/host-dual-pass/stdout.txt`：模型字段仅见 `zkdn-ds-proxy/deepseek-v4.1-flash` 与 faux `conv-1`，未见 `gpt-6-luna`/`gpt-6.1-sol`。
  - `model-authorization.md:14-15`：Host Dual-Pass primary 列为 `gpt-6-luna`，independent/primary 列为 `gpt-6.1-sol`，并注明“需与 luna 不同模型”。
- **违反契约/验收**：§12.6 至少两个真实支持模型配置与真实授权；V17 独立审查证据；`model-authorization.md` 的 fixture-模型映射；H7-02。
- **关闭条件**：让 primary/independent 使用授权且不同的真实模型（在结果中记录每个 reviewer 的真实 model/provider），或在授权清单中明确变更映射并给出批准；重跑 `host-dual-pass` 并绑定最终候选，确保 `hostReviews` 包含实际模型身份。

### EV-H7-06 (P2) — 多条证据缺少 §12.5 要求的原始日志/Collector 元数据

- **证据路径**：
  - H7-02：`a23-pack/` 仅 `result.json`（无 argv/cwd/exit/stdout/stderr）；`host-conflict/` 仅 `result.json`；`a24-matrix/`、`a23-scope/` 仅有 `tests.log` 而无探针调用 stdout/argv/exit；`dual-pass/`、`dual-conflict/` 的 `primary.json`/`independent.json` 仅保留最后一次尝试文本（`review()` 覆盖重试），无原始 RPC stdout/stderr；`a27-pi-slo/` 仅结果 JSON。
  - 刷新证据：`2026-12-21-h7-03/refreshed/2026-12-11-h6/h6-04/result.json`、`.../h5/ui/result.json`、`.../h5/h5-05/paired-bench.json`、`.../h6/h6-02-packed.json`、`h6-05-inspect.json`、`offline-close.json`、`preflight.json` 均为 JSON-only，无 stdout/argv/exit/cwd 记录；部分刷新 JSON 与旧文件除 `generatedAt`/`binding` 外完全相同（如 `h6-02-packed.json`、`h6-05-inspect.json`、`h5/ui/result.json`、`crash/h1-parent-crash/result.json`），仅凭生成时间无法独立证实为重新运行。
- **违反契约/验收**：§12.5“Collector 记录 argv/cwd/exit/stdout/stderr/hash、被测 pack/config/fixture/model/环境”；§12.8 原始证据要求；V24。
- **关闭条件**：为上述探针补充原始 stdout/stderr/argv/cwd/exit 日志（或 collector 记录），保留重试完整轨迹；重新生成需重新运行而非仅改绑定的条目并纳入证据清单。

### EV-H7-07 (P2) — H7-01 preflight 的 subagents 测试日志仍为旧候选产物，preflight 刷新脚本不执行测试

- **文件/证据**：
  - `docs/acceptance/2026-12-11-h7/preflight/subagents-tests.log` 与 `subagents-tests.exit` mtime/git 历史为 `2026-12-19 10:50 +0800`（`4e7fede`/旧候选 preflight），内容 `pass 589`；当前候选为 `2026-12-21`。
  - `docs/acceptance/2026-12-11-h7/preflight/h7-01-binding.json` 生成于 `2026-12-21T09:27:28Z`，直接收录旧 `subagents-tests.log` 哈希；`docs/acceptance/2026-12-11-h7/preflight/workflow-tests.log` 虽为 12-21 17:27（266/266），但 `probes/h7-01-refresh.mjs` 并不执行任何 npm test，只做 rg 架构检查、benchmark 与已有文件哈希汇总，测试日志无 argv/cwd/生成时间元数据。
  - 虽然 `pi-subagents` gitHead `0e26e9c…` 与旧候选相同，但这不是最终候选重新执行的测试证据。
- **违反契约/验收**：§12.5 Collector 记录要求；§12.8 冻结证据候选身份/变更复验；H7-01/V24。
- **关闭条件**：在最终候选干净 checkout 上重跑 workflow 与 subagents 的 tests/tsc，把真实命令、cwd、exit、stdout/stderr 与时间写入 preflight 证据，再更新 `h7-01-binding.json` 与 manifest 哈希。

### EV-H7-08 (P2) — 刷新后的 crash 证据夹带旧候选脏状态 `inventory.json`

- **证据路径**：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/inventory.json`（`generatedAt: 2026-12-11T04:55:28.310Z`，`gitHead: 1b93dfcd…`，`dirty: true`，含旧 dirtyPaths）；`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/matrix.json:11` 仅以字符串引用 `inventory.json`，validator/denominator 只对矩阵文件哈希，未对 inventory 进行候选绑定；矩阵是 A01 `sourceEvidence`。
- **违反契约/验收**：§12.8 证据来源/候选身份；C-12；A01。
- **关闭条件**：重新生成候选期的 crash inventory（绑定 `675a641`、干净工作树），将 inventory 纳入矩阵/denominator 的哈希绑定与 validator 校验；删除旧候选脏状态文件。

### EV-H7-09 (P2) — 候选冻结记录中的 expected-evidence manifest 哈希已过期

- **文件/证据**：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:122` 记录 `docs/acceptance/2026-12-11-h7/expected-evidence.json` 哈希 `d9a8d040…`；实际文件 SHA-256 为 `69684e26a4ba877021f42d0c08e97effa655178dcd1bea9f86da248e8b380d98`。当前仓库/证据中未发现 `69684e26…` 的任何登记。
- **违反契约/验收**：§12.8“记录……expected-evidence 清单 hash”；候选身份/分母自洽；V24。
- **关闭条件**：在 H7-03 交接/冻结记录或新冻结结果中登记当前 manifest 的 SHA-256，并确保与 validator 实际加载的 manifest 一致；若 manifest 继续变更，同步更新候选绑定记录。

## 已核对证据摘要

- **候选包一致性（通过）**：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json` 的 `sourceCommit=675a641…`、`generatedAt=2026-12-21T08:40:08Z`、`sourceDirty=false`；workflow tarball 实际 SHA-256 `acddcfa6…`、bundle `848d3623…`；在临时目录重新 `npm pack` 得到的 tarball 与 bundle/package.json 哈希完全一致；subagents、gate、todo 的 tarball 及包内 `bundle/index.js`/`protocol-v2.js`/`index.ts`/`package.json` 哈希均与候选 `result.json` 一致；兄弟仓库 gitHead 与候选记录一致（subagents `0e26e9c…`、gate `bb4af819…`、todo `232f5f6…`）；`675a641..HEAD` 未改产品源码（`src`/`index.ts`/`tests`/`package.json` 无 diff）。
- **manifest/分母哈希（通过，但内容契约有上述缺口）**：`expected-evidence.json` 共 114 项，实际状态 110 PASS / 4 NOT_RUN（H7-03、H7-04、A32、V24）；所有证据引用的 sha256 0 缺失/0 失配；108 个 denominator 的 `sourceEvidence`/`feasibilityEvidence` 哈希 0 失败；除 EV-H7-02 的 `workflowLoaded=false`/缺失情况外，JSON 来源的 `candidateHead`/manifest bundle/tarball 绑定与候选一致。
- **candidate validator 输出**：只读运行 `validateRelease(..., phase:'candidate')` 得 `ok:false`，counts `PASS:110, FAIL:0, NOT_RUN:3`，blockers 仅 `H7-03`、`A32`、`V24` 的 `independent_review_pending`；但该“通过”掩盖了 EV-H7-02/EV-H7-03/EV-H7-04 的候选/来源契约问题。
- **H7-02 真实模型证据时间与模型范围**：全部 H7-02 `result.json` 的 `generatedAt` 在 `08:46:57Z–10:11:22Z`（A23 packed 为 `10:15:34Z`），晚于候选冻结 `08:40:08Z`；实际模型出现值为 `zkdn-ds-proxy/deepseek-v4.1-flash`、`openai-codex/gpt-6-luna`、`openai-codex/gpt-6.1-sol`（均在授权文档列出的模型集合内）；routing 两模型各 64/64 pass，详见 `2026-12-21-h7-02/routing/*.json`；d2-feature `feature-simple`、d2-bug `bug-fix-standard`（含 `plan`/`reproduction` 审批）、d2-complex `feature-complex` 均 `completed`，`feature-complex.jsonl` 含 `implement-task-a-red/green`、`implement-task-b-red/green` 及 `review-task-a/b`、`final-review` 阶段，C-13 的双 Task 路径在证据层面成立。
- **旧 H1–H6 刷新范围**：`2026-12-21-h7-03/refreshed` 覆盖 H2（`2026-12-10-h2`）、H4、H5、H6，所有被刷新机器 JSON 的 denominator 来源均已重绑；H1/H3 主要以静态 exit/markdown 文档进入分母，未单独刷新机器 JSON。刷新结果 `generatedAt` 集中在 `09:49–09:57Z`；但其探针身份/工作树洁净度存在 EV-H7-03/EV-H7-06/EV-H7-08 问题。
- **C-11/C-12/C-13/C-17**：C-11、C-12 台账标“resolved（待独立复核）”与 EV-H7-01/02/03 不符；C-13 证据已满足；C-17 仍 open（`dual-pass`/`dual-conflict`/`host-conflict` 的 `workflowLoaded:false` 仍在 H7-02 PASS 证据中，HC09 仍仅 `piVersion:1.9.1`，`hc02-controls` 未见旧 attemptId 拒绝项）。
- **未发现**：未发现证据哈希被手工篡改的实例；但多条刷新 JSON 与旧文件除 `generatedAt`/`binding` 外内容一致且无原始日志，无法仅凭当前记录独立证明重跑真实性（见 EV-H7-06 风险）。