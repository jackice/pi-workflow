结论：**NOT_READY**

## Findings（稳定 ID）

### R-EV-09（P1）候选冻结记录中的探针哈希与 `sourceCommit` 不一致，HC02 证据来自候选提交之后的未提交探针

- 文件/行：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json:5-6,109,229`；`probes/h1-parent-probe-v251.mjs:159-160`；`docs/acceptance/2026-12-21-h7-02/hc02-controls/result.json:4,29`
- 证据：`candidate/result.json` 声明 `sourceCommit=b88fb0fd08deccfdd3ee23362935f565c66cb207`、`sourceDirty=false`，但 fixtures 中 `probes/h1-parent-probe-v251.mjs` 记录的是 `33b6ee8a…`。该文件在 `b88fb0f` 中的实际 SHA-256 为 `a1ad04e1…`，其 `oldAttemptRejected` 逻辑要求 `ok === false && error.code === 'ATTEMPT_MISMATCH'`；当前 `33b6ee8a…` 版本来自候选冻结之后的提交 `97d0c1d`，逻辑改为接受 `ok === true && result.state === 'rejected'`。
- 触发条件/影响：`hc02-controls/events.jsonl:20` 的 `ctl-old-attempt` 实际回执为 `ok:true, state:"rejected"`；用 `b88fb0f` 中的探针会算出 `oldAttemptRejected=false`，与已记录的 `hc02-controls/result.json` PASS 矛盾。也就是说，该证据是在工作树已修改探针（非干净候选）的状态下生成，随后 `c1ade81` 又手工把冻结记录的 fixture 哈希改成了后续提交的探针哈希。结果：不存在同时包含 `sourceCommit=b88fb0f` 和已记录 fixture 集合的不可变候选快照，HC02 证据无法从声明的候选提交复现，`sourceDirty=false` 与“在最终候选干净树重跑、未手工改写绑定”的交接声明不成立。
- 关闭条件：将探针修复纳入新的候选提交并重新冻结（更新 `sourceCommit`、fixtures、必要时重跑相关证据）；在干净 checkout 上重跑 `hc02-controls` 及受影响证据，更新 denominator/expected-evidence；冻结后不得再手工改写 `candidate/result.json` 的 fixture 哈希。
- confidence：0.96

### R-EV-10（P2）refreshed crash inventory 与 matrix 的生成来源不可复现，R-EV-06 关闭条件未完全满足

- 文件/行：`docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h5/crash/inventory.json:2-36`；`.../crash/matrix.json:2,17`；`probes/h5-02-crash-matrix.mjs:68`；`probes/h5-02-inventory.mjs:6,30-33`
- 证据：refreshed `inventory.json` 为 `binding + 4 packages + allClean:true` 结构，`generatedAt=2026-12-23T04:25:51Z`；而候选探针 `probes/h5-02-inventory.mjs` 写的是历史路径 `docs/acceptance/2026-12-11-h5/crash`、8 个 package、无 `binding` 字段，二者 schema 不一致，说明 refreshed inventory 不是由候选 fixture 中的探针生成的。`matrix.json` 生成于 `03:25:37Z`，早于 refreshed inventory 约 1 小时；其 `inventoryAllHashes` 检查仍只校验 64 位十六进制（`probes/h5-02-crash-matrix.mjs:68`），无法验证候选绑定或 `allClean`。此外 matrix 的 `subagents-receipt-claim-cancel-repair` 场景直接运行兄弟仓库 `../pi-subagents` 源码测试，summary 无候选 binding。旧历史路径 inventory 仍为 2026-12-11 dirty 状态（已按 R-SPEC-08 批准延期）。
- 触发条件/影响：当前 refreshed crash 证据包中，`matrix.json` 声称引用的 inventory 在生成时实际是旧的 dirty inventory；新的 candidate-bound inventory 是事后生成的，且没有对应的已提交生成器。虽然 crash 各子场景的 `result.json` 均为 b88fb0f + loaded=true 且 denominator 只引用子场景结果，但 refreshed crash 归档的 inventory/matrix 不能独立复现或证明候选干净状态。
- 关闭条件：让 `h5-02-inventory.mjs` 支持候选/refreshed 输出路径并记录 binding，重新生成 candidate-bound `allClean:true` inventory；在 inventory 生成后重跑 `h5-02-crash-matrix.mjs`，使 matrix 校验 inventory 的 candidate binding/allClean 与哈希（而非仅正则）；将 subagents 源码测试改为从候选包执行并记录 binding，或明确标注为非候选源码测试。
- confidence：0.92

### R-EV-11（P2）`refresh.md` 候选身份仍写错，残留旧 subagents 包身份

- 文件/行：`docs/acceptance/2026-12-21-h7-03/refresh.md:5-8`
- 证据：第 5 行候选源码提交写为 `b88fb0f309d633e4dad7faf82a392fcc782d9645`；该对象在 git 中不存在（`git cat-file -t` 失败），正确值为 `b88fb0fd08deccfdd3ee23362935f565c66cb207`。第 8 行 subagents tarball 仍为 `2f0c845d1213552a4673669ca65f94320f74c0bc8ff5c88587770e9f464c1f12`（gitHead `e3ab22cf…`），而最终候选实际为 `32a5c07aaa7d0ef5ce8ccd5f1556274c305a0edd140571f31225d4b3d45c9ffe`（gitHead `47b535fc…`）。`review-handoff.md`、`review-checklist.md`、`candidate/result.json` 均为正确身份。
- 触发条件/影响：H7-03 刷新记录与最终候选身份不一致，误导复审/发布核对，且该文件正是上一轮 R-SPEC-08/R-EV-03 要求统一到最终候选身份的文档。
- 关闭条件：将 `refresh.md` 的候选提交与 subagents tarball/gitHead 更新为 b88fb0f/32a5c07a/47b535fc，并在重新冻结/刷新后复核文档哈希与引用。
- confidence：0.99

## 已核对通过项

- **候选包身份**：workflow tarball `7a802cb3…`、bundle `20d9a384…`、subagents `32a5c07a…`（bundle `40eb5ef5…`）、gate `a8b440a1…`、todo `82b59e0e…` 与实际文件及 tarball 内 bundle 哈希一致；workflow tarball 内 66 个 `package/src` 文件与 `b88fb0f` 逐文件一致（diff 0）。fixtures 114 项（96 probes + 17 scripts + expected-evidence）当前文件哈希 0 失配；`expected-evidence.json` 当前哈希 `37eb2f1a…` 已同步。
- **H7-01 preflight**：`h7-01-binding.json` generatedAt `2026-12-23T03:22:10Z`，review-checklist mtime `03:20:07Z`，早于 H7-02 最早证据 `03:29:58Z` 与 refreshed 最早 `03:23:14Z`；11 项 artifacts 哈希全部匹配；workflow tests 269/269、subagents tests 589/589、两仓 tsc exit 0、architecture/performance 通过。
- **denominator / expected-evidence**：108 个 denominator 全部 `PASS`、`candidateBound=true`、`candidateHead=b88fb0f`、`workflowLoaded=true`，`sourceEvidence` 哈希 0 失配/0 缺失；expected-evidence 114 项为 110 PASS / 4 NOT_RUN（H7-03、H7-04、A32、V24），136 条证据引用哈希 0 失配/0 缺失。未发现当前证据 JSON/JSONL 引用旧候选；旧 `docs/acceptance/2026-12-11-h7/candidate/result.json`（8596471/0e26e9c）为未被当前 denominator/expected-evidence 引用的历史残留。
- **H7-02 全量证据**：167 个带 binding 的结果文件均为 `b88fb0f` 且 `workflowLoaded=true`（`smoke.json` 无 binding 且未被引用；`baseline-675a641.json` 为显式基线）。真实模型仅见 `deepseek-v4.1-flash`、`gpt-6-luna`、`gpt-6.1-sol`（无 terra/未授权模型）；routing luna/sol 各 64/64；d2-feature/d2-bug/d2-complex 有真实 usage；managed-writing/investigation、chat-plan 有真实 usage；long-check `checkMs=305022`；host-dual-pass 为 luna/sol 两个不同 reviewer；a27-runtime 使用候选解包 subagents 包（commit 47b535fc）；hc02 `oldAttemptRejected=true` 且事件回执为 rejected（探针来源问题见 R-EV-09）；a23-scope 17 tests pass 且已纳入 A23；host-conflict `DRAFT_REVIEW_FAILED` 阻断。
- **refreshed H2/H4/H5/H6**：H2 a34/v10-v12/v11-v13/v12-reverse/v20-ab、H4 fanout/project-trust、H5 paired-bench/performance/current/long-300/UI/projection、H6 preflight/h6-02/h6-04/h6-05/offline-close 全部绑定 b88fb0f 且通过。H6 offline-close 由候选包源码执行，构造 7 active runs / 3 owners / 3 workspaces 后全部 cancel/close、`errors=[]`。H5 performance current.json 12 项指标通过、comparison regressions=[]；long-300 `longTaskMs=300001ms`、overshoot 1.15ms。未发现 H5 性能“60s”单独指标，实际长任务为 300s。
- **approved-deferrals 评估**：作为 H7-03 候选阶段的延期可接受——均为 P2/环境项（C-17 HC09 Pi 1.8.0、R-SEC-08/09、R-EV-07/08、R-SPEC-08/12），有 2026-12-23 用户明确批准、影响分析与关闭条件，未包含 P0/P1；实际模型调用仅限授权三模型。但需注意：HC09 Pi 1.8.0 兼容性未实测；R-SEC-08/09 的 finalizing/lease 收尾缺口仍影响生产闭环，必须在 H7-04 production 前关闭；`model-authorization.md` 仍为待授权模板且缺费用/请求上限，preflight/刷新 JSON 仍缺 Collector argv/cwd/commit 元数据。另 `defects.md:22-23` 的 C-16/C-17 表状态仍为 `open`，与 `closure-matrix.md` 的“C-16 已修/HC09 延期”记录不一致，建议同步台账。

## Verdict 字段

- overall_correctness：`incorrect`
- explanation：候选包身份、H7-01 预检时序、denominator/expected-evidence 哈希、H7-02 真实模型与刷新证据总体绑定成立，approved deferrals 均为已批准的 P2/环境项；但候选冻结记录的探针 fixture 哈希指向候选提交之后的未提交探针，HC02 旧 attemptId 证据无法从 b88fb0f 复现（R-EV-09），且 refreshed crash inventory/matrix 生成来源不可复现（R-EV-10）、refresh.md 仍写错候选身份（R-EV-11），因此不能判定 READY。
- confidence：0.94