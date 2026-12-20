# H7-03 Review Handoff (candidate 03ed2bb)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-01 证据是否绑定候选包与全部 preflight 文件，测试日志是否在候选提交上重生成。
2. H7 manifest 候选分母是否完整，validator 是否 fail-closed，A23/A24/A27 是否指向候选分母记录。
3. HC01–HC10 分母是否由候选绑定证据支撑，历史可行性证据是否分离。
4. H7-02 全部表面是否绑定候选 `03ed2bb`。
5. 上一轮 Code/Safety/Spec/Evidence 复审 P1/P2 是否关闭。

## 范围

- candidate gitHead：`03ed2bb5a4d1593916d64adc67cf77753f0d2b55`
- workflow tarball：`5ff6d3d6ccadc013984a81c7186ef1e83249d4c15eff2921554a152efd885cfd`
- workflow bundle：`a6871f9f5a3de3282ef7a0e521a762bc8a2b9cada7f7989759870164b332d895`
- subagents：`b634cafbc2a0547ea8a7013b798d9ca2beaca4de3f66febc35d232d059af2a75`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`（gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- todo：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 证据根：`docs/acceptance/2026-12-11-h7/`
- 源码冻结于 `03ed2bb`；证据与 probe 修正随后单独提交（`780a6cb`）。

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-01/H7-02/H7-03、§8.5、§9.2、§12.1、§12.5 A30/A32/V24、§13

## 本轮修复（相对 3f90446）

- Writing 检查缓存判定改为报告感知：verify/complete 的 `passing` 使用 `greenPassed`，`readGateChecks` 保留 `report`/`definition`，G5 writing 的 `checkPassed` 对声明报告契约的检查使用 `greenPassed`。
- Complex G2 可满足性：新增 `submit_tasks` 工具动作与 reducer `SET_TASKS` 事件；GateContext 注入 `declaredChecks`（来自 agentDir checks manifest），G2 在无执行证据时接受已声明的检查数量；spec/plan 评审按 draft kind 查找。
- Complex `sdd_run` 门禁改为 `run.risk === 'complex'` 且当前 stage kind 必须为 `task-loop`，不再依赖 playbook 后缀/硬编码 `implement`；门禁前置到配置读取之前。
- `complex-variant` 探针新增初始阶段 `sdd_run` 负测，断言 `SDD_STAGE_NOT_READY`；`h0-host-probe` 记录工具结果文本。
- `readCheckReport` 读后 `statSync` 加入 try/catch；移除 `serial-sdd` 死代码。
- validator `sourceEvidence` 支持顶层 `builds` 回退，强制 workflow bundle 与 tarball 摘要匹配候选环境；`a23-pack` 探针补 `workflowTarballSha256`。
- 保留上一轮：JUnit 自闭合、TAP YAML、精确 expectedCase、Green skip、陈旧 mtime、后继 Red 使用 `redAssertionObserved`、风险变体 family/自动升级、shutdown 锁顺序、reconcile needsClaim、pending 生命周期、reload owner/attachRuntime。

## 验证证据

- pi-workflow `npm test`：244/244；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589；`tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN`、`V24:NOT_RUN`。
- H7-02（均绑定 `03ed2bb`）：Feature/Bug/Complex completed；Routing 64/64×2；Chat/Plan、Managed Writing/Investigation、Abnormal、Dual/Host Dual/Conflict、Long-check、HC host、hc-gate-negatives、hc02-controls、hc03-payload、hc05-check-runner、hc09-version、complex-variant、a24-matrix、a27-pi-slo 全部 allPassed。
- `complex-variant`：`sddRunBlockedAtDiscover=true`。
- `long-check`：completed，check 305s，usage 已记录。
- A27：cold p95 delta 3ms，idle RSS delta -0.19MiB，线程 delta 0，provider 0。

## 已知限制（待复审确认）

- 真实模型 Feature/Bug/Complex SDD 探针仍以 `feature-standard` 变体执行；`complex-variant` 证明 `feature-complex` 入口/变体选择与初始 `sdd_run` 门禁，但未用真实模型跑完 Complex 的 Spec/Plan/Serial-SDD 全阶段。
- Complex G2 现可满足，但 G3/G5 的 snapshot/report/finalReview 生产接线仍未由候选证据证明。
- `redAssertionObserved` 在 check 未声明 report 时仍保留严格 stderr 退路；计划 §9.2 要求无报告不得建立 Red，现有真实模型 fixture 未全部声明 report。
- HC01/HC04 尚未覆盖待审批 in-flight、cleanup unknown、丢结束事件、未登记外部写者；HC07 尚未直接复现旧 release/recovery token 被拒绝。
- HC09 仅在 Pi 1.9.1 验证，未安装 Pi 1.8.0 对照；未实现不支持版本提示。
- HC02 未显式用旧 attemptId 在 resume 后调用 cancel/steer/resume/wait 并断言拒绝。
- H7-02 `dual-pass`/`dual-conflict`/`host-conflict` 仍显式 `workflowLoaded:false`（source 模式 probe）；validator 仅对 sourceEvidence 拒绝该标记。
- A23 未覆盖 integration failure/cancel、预算/unknown、快照不可重建负向 fixture。
