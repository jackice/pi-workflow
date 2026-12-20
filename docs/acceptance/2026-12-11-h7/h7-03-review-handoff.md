# H7-03 Review Handoff (candidate 3f90446)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-01 证据是否绑定候选包与全部 preflight 文件，测试日志是否在候选提交上重生成。
2. H7 manifest 候选分母是否完整，validator 是否 fail-closed，A23/A24/A27 是否指向候选分母记录。
3. HC01–HC10 分母是否由候选绑定证据支撑，历史可行性证据是否分离。
4. H7-02 全部表面是否绑定候选 `3f90446`。
5. 上一轮 Code/Safety/Spec/Evidence 复审 P1/P2 是否关闭。

## 范围

- candidate gitHead：`3f90446c92e7e1a1cb7d830fdadd3409e191f581`
- workflow tarball：`3fa886ad4b4f95ef767f75822b4a0ad36444f7da22174d4fb71e8e3ad5093016`
- workflow bundle：`4ed455b34902a47cdc81638544476993a14e00b3ad19b5e14f36e1498109bdc1`
- subagents：`b634cafbc2a0547ea8a7013b798d9ca2beaca4de3f66febc35d232d059af2a75`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`（gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- todo：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 证据根：`docs/acceptance/2026-12-11-h7/`
- 源码冻结于 `3f90446`；证据与 probe 修正随后单独提交（`7e62510`）。

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-01/H7-02/H7-03、§8.5、§9.2、§12.1、§12.5 A30/A32/V24、§13

## 本轮修复（相对 3be5ee5/cc31525）

### 代码与安全

- `check-report.ts`：JUnit 自闭合 failure/error、TAP YAML 诊断、JSON 报告解析；精确 `expectedCase` 匹配；Green 无 expectedCase 拒绝 skipped；`runCheck` 记录 pre-run mtime 以判定陈旧报告；`redAssertionObserved`/`greenPassed` 接入 inline-coding、serial-sdd 与 host writing check。
- 后继 Red 重建：`createRedRebuildPort` 返回完整 `CheckRunEvidence`，`serial-sdd` 对重建结果也应用 `redAssertionObserved`，不再仅比较 exit code/stderr。
- 风险变体：`create` 以实际 playbook family 与 effectiveRisk 选择 `selectVariant`；`/workflow start --risk complex`、`risk:complex` 与自动升级均选择 `*-complex`。
- Complex 门禁：`sdd_run` 对 `*-complex` 运行要求 cursor 已到 `implement`，阻断初始阶段绕过 G1/G2；GateContext 注入 `specReview`/`planReview`（来自已通过 review 的 spec/plan draft）与 `tasks`。
- `session_shutdown` 先同步释放 controller 锁与清理 store，再 await Runtime close；reconcile `needsClaim` 对非 `non-coding` claim 要求真实 workspaceRef 并 fail-closed。
- 保留上一轮修复：SDD pending 转发/收尾、reconcile pending、reload owner 释放、attachRuntime store 守卫、claim release 失败保留 lease、coding guard、SDD INVALID_REPORT 重试。

### 证据与探针

- 新增 `complex-variant`：`--risk complex` 创建 `feature-complex`、risk=complex、初始阶段 discover；日志先截断并正确停止子进程后再哈希。
- A24 `a24-matrix` 改为使用 `playbooks.selectVariant` 校验 `*-simple/standard/complex`，并保留 fauxFixtures 与 10 条正/负向路由。
- HC05 增加 `reportContract`（JUnit 真实断言 Red/Green + 陈旧报告拒绝）与 `redContract`（真实断言 vs 编译错误/skip）。
- A27 `a27-pi-slo` 断言 workflowLoaded（on/off activeTools）、线程 delta 严格 0；实测 cold p95 delta -1ms、idle RSS delta 1.45MiB。
- 分母 `hasCandidateBinding` 与 validator `sourceEvidence` 现在校验 workflow bundle/tarball 摘要与候选环境一致；必需 source 缺失 fail-closed；validator 校验嵌入 artifacts/payloadLog 哈希。
- 保留 `hc-gate-negatives`、`hc02-controls`、`hc09-version`、HC03 payloadLog 哈希、HC07 原始日志哈希、HC08 orderC activeTools、long-check 明确 digest。

## 验证证据

- pi-workflow `npm test`：244/244；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589；`tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN`、`V24:NOT_RUN`。
- H7-02（均绑定 `3f90446`）：Feature/Bug/Complex completed；Routing 64/64×2；Chat/Plan、Managed Writing/Investigation、Abnormal、Dual/Host Dual/Conflict、Long-check、HC host、hc-gate-negatives、hc02-controls、hc03-payload、hc05-check-runner、hc09-version、complex-variant、a24-matrix、a27-pi-slo 全部 allPassed。

## 已知限制（待复审确认）

- 真实模型 Feature/Bug/Complex SDD 探针仍以 `feature-standard` 变体执行；`complex-variant` 证明 `feature-complex` 入口/变体选择与 sdd_run 门禁，但未用真实模型跑完 Complex 的 Spec/Plan/Serial-SDD 全阶段。
- Complex 阶段门禁虽注入 specReview/planReview，但生产 `index.ts` evidence 的 checks 为空且 host 无 `submit_tasks`，Complex 完整阶段推进仍未打通。
- `redAssertionObserved` 在 check 未声明 report 时仍保留严格 stderr 退路；计划 §9.2 要求无报告不得建立 Red，现有真实模型 fixture 未全部声明 report。
- HC01/HC04 尚未覆盖待审批 in-flight、cleanup unknown、丢结束事件、未登记外部写者；HC07 尚未直接复现旧 release/recovery token 被拒绝。
- HC09 仅在 Pi 1.9.1 验证，未安装 Pi 1.8.0 对照；未实现不支持版本提示。
- HC02 未显式用旧 attemptId 在 resume 后调用 cancel/steer/resume/wait 并断言拒绝。
- H7-02 `dual-pass`/`dual-conflict`/`host-conflict` 仍显式 `workflowLoaded:false`（source 模式 probe）；validator 仅对 sourceEvidence 拒绝该标记。
- A23 未覆盖 integration failure/cancel、预算/unknown、快照不可重建负向 fixture。
