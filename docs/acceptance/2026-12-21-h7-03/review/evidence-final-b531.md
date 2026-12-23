## 结论：READY

**overall_correctness**：`correct`
**explanation**：最终冻结候选 `b531c85d4b` / 证据定稿 `42d18b32` 的候选包身份、116 项 fixtures 与 `42d18b3` 树一致性、H7-01 预检时序、denominator 108 PASS、expected-evidence 110 PASS/0 FAIL/3 NOT_RUN、只读 validator 输出、H7-02/刷新证据的候选绑定、模型授权范围、HC09 Pi 1.8.0 实测和 crash inventory/matrix 均通过核对；上一轮 R-EV-09/10/11/12 与 R-SPEC-17/18 全部满足关闭条件。本轮仅发现文档/元数据一致性的 P2/P3，不触及必做候选证据绑定或生产行为，**不阻断 READY**；建议归档前做一次纯文档修正，无需重跑模型或证据。

---

## Findings（稳定 ID，全部非阻断）

### R-EV-13（P2）最终交接/参照文档仍残留旧候选身份，与 `b531 / 42d18b3` 不一致

- 文件行：`docs/acceptance/2026-12-21-h7-03/review-handoff.md:11`；`docs/acceptance/2026-12-21-h7-convergence/reference.md:3,6`；`docs/acceptance/2026-12-21-h7-03/dependency-closure.md:1,5`
- 证据：`review-handoff.md:11` 写 `candidate result … sourceCommit=b531c85d4b0d1ed1cf4c7be199e69048fbbb2718`，而最终 `candidate/result.json:5` 的 `sourceCommit=42d18b32b6abe78c23e811a663149812e0d96953`；`2afbf9f` 提交信息声称“更新 review-handoff 最终身份”，但 `git show --stat 2afbf9f` 只改了 `root-cause-analysis.md` 与 `candidate/result.json`。`reference.md:3,6` 仍写冻结候选 `b88fb0fd`、tarball `7a802cb3795e…`、bundle `20d9a384…`；`dependency-closure.md:1,5` 仍写 `b88fb0f` 并称 pi-subagents 运行时代码 gitHead 为 `e3ab22cf`（最终为 `47b535fc`）、tests 269/269（最终 272/272）。
- 影响：复审/发布核对“最终冻结身份”时会读到与 `candidate/result.json` 矛盾的 commit/哈希；三份文档均未被 validator、denominator 或 expected-evidence 引用，不影响候选包与证据绑定，故非阻断。
- 关闭条件：将上述行改为 `b531c85d4b` / `d6e2246831f4bb…` / `ee5f44c77919…` / `sourceCommit=42d18b3`、subagents `47b535fc`、workflow tests 272/272；或标注为历史参照。仅解释性文档变更，不需重新冻结或重跑证据。
- confidence：0.99

### R-EV-14（P3）`model-authorization.json` 的 `generatedAt`/binding 为事后手工改写，时间早于候选冻结与预检；时间窗仅日粒度

- 文件行：`docs/acceptance/2026-12-21-h7-02/model-authorization.json:4-11,21`
- 证据：`generatedAt=2026-12-23T05:45:03.965Z`，早于 `b531` 提交（`2026-12-23T06:26:17Z`）和 H7-01 预检（`06:30:15.727Z`）；`git show b4be023` 显示同一提交把 `candidateHead/workflowTarballSha256/workflowBundleSha256` 从 `28e8933 / 8b292491… / 6e840f85…` 手工改为 `b531 / d6e22468… / ee5f44c7…`，但未更新 `generatedAt`。该文件被 H7-02 expected-evidence 以 SHA `6dcb8845…` 引用，且其 binding 声明 `workflowLoaded=true` 但无 loaded bundle 路径/SHA；`timeWindow` 只有 `"2026-12-23"`（未给起止时间点，授权范围文件要求 explicit start/stop window）。字段集合（模型、子 Agent、预算、目录、批准来源）齐全，`documentSha256` 与 `model-authorization.md` 当前哈希一致，validator 通过。
- 影响：时间线审计上，“预检早于全部证据”对该 H7-02 证据条目存在一处元数据例外，且 binding 为手工改写而非脚本采集；不影响实际授权模型集合与实际模型调用（仅 luna/sol/deepseek-v4.1-flash）。非阻断。
- 关闭条件：用脚本按当前候选重新生成该 JSON（更新 `generatedAt`、记录 loaded bundle 或去掉自报 `workflowLoaded`、把 timeWindow 写成起止时间），并同步 expected-evidence 哈希；纯文档/证据元数据变更。
- confidence：0.95

### R-EV-15（P3）HC09 Pi 1.8.0 证据未记录二进制路径/哈希，artifact 混入 9 次运行且 `candidateLoaded` 取首个 session

- 文件行：`probes/h7-02-hc09-version.mjs:37,46,97-98`；`docs/acceptance/2026-12-21-h7-02/hc09-version/result.json:19,39-40`
- 证据：结果 `piVersion="1.8.0"`、`versionRecorded/versionAtLeast180/candidateLoaded=true` 与 binding `b531` 均一致，且本机 bun cache 的 `@earendil-works/pi-coding-agent@1.8.0@@@1/dist/bundle/cli.js --version` 实测输出 `1.8.0`，可支持该结果真实性；但探针默认 `piBin=/Users/jackice/.bun/bin/pi`（当前输出 `1.9.1`），1.8.0 必须通过未记录在证据中的 `HC09_PI_BIN` 覆盖，`result.json` 未记录实际 pi 可执行文件路径或 SHA-256。`hc09-version/events.jsonl` 含 9 组不同临时 root（`h7-hc09-*`）的 extension_load/session_start，探针用 `events.find(session_start)` 只取第一次 session 的 `activeTools`，而非最后实际 1.8.0 运行的 session；经核对 9 次 session 的 activeTools 均含 `task`/`workflow`，当前结论成立。
- 影响：HC09 证据可复现性与版本归因不够自证（复现需同时知道 pi 路径与 env 覆盖），但当前结果结论未被推翻；属 R-EV-08 类 Collector 元数据/可复现性改进范围。非阻断。
- 关闭条件：在 `result.json` 记录实际 `piBin` 路径与 SHA-256，并以独立事件文件或按当前 pid/root 过滤、取最后一次 session_start 计算 `candidateLoaded`。
- confidence：0.90

### R-EV-16（P3）三份证据的 `sourceCommit` 为 `b4be023`，与最终 `candidate/result.json.sourceCommit=42d18b3` 不同

- 文件行：`docs/acceptance/2026-12-21-h7-02/a23-pack/result.json:19`；`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/a23-packed/result.json:19`；`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/matrix.json:595`
- 证据：这些证据在 `06:31–07:06Z` 生成，当时 HEAD 为清单提交 `b4be023`，`42d18b3` 提交时间为 `07:07:56Z`，故捕获时记录的 `sourceCommit=b4be023`；其 `binding.candidateHead=b531`、tarball/bundle/subagents/gate 哈希均与最终候选一致，无绑定冲突。
- 影响：发布审计若把 `sourceCommit` 当作最终证据提交会看到旧 HEAD；仅为元数据说明，不影响证据哈希与候选绑定。非阻断。
- 关闭条件：在证据中注明该字段为捕获时 HEAD，或（不重跑的前提下仅更新 JSON 说明并同步 denominator）统一为 `42d18b3`。
- confidence：0.99

---

## 上一轮 finding 关闭确认

- **R-EV-09（P1）已关闭**：`candidate/result.json` 的 `fixtures` 116 项与 `sourceCommit=42d18b3` 树逐项比对 **0 失配 / 0 缺失**（工作树与树内容一致）；`probes/h1-parent-probe-v251.mjs` 在 `42d18b3` 树中 SHA 为 `33b6ee8a…`，其 `oldAttemptRejected` 逻辑为 `ok===true && result.state==='rejected'`；`hc02-controls/result.json` 生成于 `06:33:09Z`、绑定 `b531`/`workflowLoaded=true`，`events.jsonl` 的 `ctl-old-attempt` 回执确为 `ok:true, state:"rejected"`，探针与证据一致，未再出现候选后探针手工改哈希。
- **R-EV-10（P2）已关闭**：`h5-02-inventory.mjs` 已支持 `H5_CRASH_EVIDENCE` 输出并写入候选 binding/4 包摘要/`allClean`；refreshed `inventory.json`（`07:05:11Z`）与 matrix（`07:06:14Z`）时序正确，matrix 绑定 `b531` 且有 `inventoryCandidateBound=true`（校验 candidateHead/allClean/包哈希），`inventoryAllHashes=true`；subagents 源码测试已标注 `kind=source-tests-non-candidate` 与说明。
- **R-EV-11（P2）已关闭**：`refresh.md:5-8` 已更新为 `b531` / `d6e22468…` / `ee5f44c7…` / subagents `32a5c07a…` `47b535fc…`。
- **R-EV-12 / R-SPEC-18（P2）已关闭**：最终 `candidate/result.json` `sourceCommit=42d18b3`、packages `workflow.gitHead=b531`；fixtures 116 与 `42d18b3` 树 0 失配；tarball `d6e22468…` 内 `package/src` 与 `b531` 逐文件一致、22 个 `workflows/*` 与 `b531` 逐文件一致；freeze 脚本支持 `H9_WORKFLOW_GIT_HEAD`，最终冻结在证据提交之后执行（`generatedAt 07:08:19Z`，`42d18b3` 提交 `07:07:56Z`），属预期“产品提交 P1 + 证据定稿 C”拆分流程。
- **R-SPEC-17（P2）已关闭**：`review-checklist.md` 在 `b4be023`（`06:27:58Z`）提交、其后无变更；H7-01 预检 `h7-01-binding.json` 生成于 `06:30:15.727Z`；除 R-EV-14 的授权元数据外，全部绑定证据最早已是 `06:30:41Z`（refreshed H2 v10-v12）/ `06:31:47Z`（H7-02 d2-feature），预检确在证据前。

---

## 已核对通过项

- **候选身份与包内容**：`candidate/packages` 四个 tarball SHA-256 与 `result.json`/handoff 一致（workflow `d6e22468…`、subagents `32a5c07a…`、gate `a8b440a1…`、todo `82b59e0e…`）；解包后 workflow `bundle/index.js=ee5f44c7…`、`package.json=7fd2246e…`，subagents/gate/todo 文件哈希逐项匹配；workflow `src` 与 `b531` 逐文件一致，`package.json.files` 含 `workflows/`（tarball 22 个 workflows 文件）；`result.json.load.checks` 全 true、errors/warnings 为空、`allPassed=true`；仓库工作树干净。
- **H7-01 preflight**：11 项 artifacts 哈希全部匹配；workflow tests 272/272、subagents tests 589/589、两仓 tsc exit 0；architecture/performance 全通过；binding `candidateHead=b531`、loaded workflow/subagents/gate bundle SHA 与候选一致。
- **denominator**：108 个文件全部 `PASS`、`candidateBound=true`、`binding.candidateHead=b531`、`workflowLoaded=true`；`sourceEvidence` 234 条引用哈希 0 失配/0 缺失。
- **expected-evidence**：114 项 = **110 PASS + 3 candidate NOT_RUN（H7-03/A32/V24）+ 1 production NOT_RUN（H7-04）**；139 条证据引用哈希 0 失配/0 缺失；environment（workflowHead `b531`、subagentsHead `47b535fc`、三个 bundle 哈希、四包 tarball/gitHead）与 `candidate/result.json` 一致。
- **validator（只读实跑）**：`--phase candidate` → `ok=false`，counts `{PASS:110, FAIL:0, NOT_RUN:3}`，blockers 仅 `H7-03/A32/V24: independent_review_pending`；`--phase preflight` → `ok=true`、PASS 1。
- **H7-02 真实模型/专项证据**：H7-02 expected-evidence 的 20 项证据全部 binding `b531` 且 `workflowLoaded=true`，顶层 `allPassed=true`；真实 usage 仅出现授权的 `openai-codex/gpt-6-luna`、`openai-codex/gpt-6.1-sol`、`zkdn-ds-proxy/deepseek-v4.1-flash`（无 terra/未授权模型）；routing luna/sol 各 64/64；dual-pass/dual-conflict 为 luna+sol；host-dual-pass `reviewerModels` 为 luna/sol；`a27-slo/runtime/pi-slo`、`annotate-auto-complex`、`sdd-host-evidence`、`long-check` 等全部通过并绑定。
- **model-authorization**：JSON 字段含模型集合、子 Agent、预算上限（500 requests / 200k input / 100k output / $10）、fixture/evidence 目录、批准来源与时间窗；`documentSha256` 匹配 `model-authorization.md`；已纳入 H7-02 expected-evidence（哈希匹配）；仅保留 R-EV-14 的元数据瑕疵。
- **HC09 Pi 1.8.0**：`hc09-version/result.json` 绑定 `b531`、`piVersion="1.8.0"`、三项 checks 全 true、artifact 哈希匹配；1.8.0 可执行文件存在并实测输出 1.8.0；仅保留 R-EV-15 的可复现性瑕疵。
- **H2/H4/H5/H6 刷新证据**：59 个绑定 JSON 的 generatedAt 均在预检之后；各 surface（H2 a34/v10-v12/v11-v13/v12-reverse/v20-ab，H4 fanout/project-trust，H5 crash/paired-bench/performance/UI/projection，H6 preflight/h6-02/h6-04/h6-05/offline-close）全部 `binding=b531`、`workflowLoaded=true` 且通过；H6 offline-close 使用临时 agentDir。
- **crash inventory/matrix 与 V 映射**：inventory 绑定 `b531`、`allClean=true`、4 包哈希与候选一致；matrix 绑定 `b531`、所有 checks（含 `inventoryCandidateBound`/`inventoryAllHashes`）为 true；V01 由 `v20-ab`（`rounds=100`、payload artifacts 哈希匹配）+ `paired-bench` + `chat-plan` 覆盖；V02/V05/V06/V07 由 `a24-matrix` 的 `vMatrix` 全 true + `tests.log`（含 `[V07]`/loader 标记，哈希匹配）覆盖，V05 含非法路径/超限/tag/stageUnknown/symlink 等；V13 由 `v11-v13`（active switch/no-guard/pin/use/Plan/refine 全 true）+ `chat-plan` 覆盖。
- **延期与边界**：`approved-deferrals.md` 仅 P2/环境项（R-SEC-08/09、R-EV-08、历史 R-SPEC-08），有用户 2026-12-23 批准与影响分析，无 P0/P1；HC09 Pi 1.8.0 已实测，不再依赖延期；H7-04 保持 NOT_RUN，本轮无生产安装/发布/切换操作。

**READY 影响说明**：R-EV-13 为纯文档身份一致性问题（P2），R-EV-14/15/16 为证据元数据/可复现性瑕疵（P3）；均未改变任何必做候选证据的哈希、候选绑定或 validator 结论，且不涉及产品行为或生产安全，因此**不阻断 READY**。建议在归档/发布前做一次仅文档的修正提交（无需重跑模型或证据）；若主门禁要求“零未批准 P2”，仅需先补 R-EV-13 的文档更新即可。
**confidence**：0.94