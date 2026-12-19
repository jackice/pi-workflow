# H7-03 Review Handoff (candidate cc31525)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-01 证据是否绑定候选包与全部 preflight 文件，测试日志是否在候选提交上重生成。
2. H7 manifest 候选分母是否完整，validator 是否 fail-closed，A23/A24/A27 是否指向候选分母记录。
3. HC01–HC10 分母是否由候选绑定证据支撑，历史可行性证据是否分离。
4. H7-02 全部表面是否绑定候选 `cc31525`。
5. 上一轮 Code/Safety/Spec/Evidence 复审 P1/P2 是否关闭。

## 范围

- candidate gitHead：`cc315257670257738bc54d1c329e2f586b4e017a`
- workflow tarball：`e0c031aa2eb988dc6602b756bea40391e5486b49253ea24383174e2b5690c197`
- workflow bundle：`3846cedbaf1221452ae8640060184f687603a9c6179698e872d73f32247afe9e`
- subagents：`b634cafbc2a0547ea8a7013b798d9ca2beaca4de3f66febc35d232d059af2a75`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`（gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- todo：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 证据根：`docs/acceptance/2026-12-11-h7/`
- 源码冻结于 `cc31525`；证据与 probe 修正随后单独提交（`d386ec9`）。

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-01/H7-02/H7-03、§8.5、§9.2、§12.1、§12.5 A30/A32/V24、§13

## 本轮修复（相对 3be5ee5）

### 代码与安全

- 新增 `src/evidence/check-report.ts`：支持 JUnit/TAP/JSON 报告解析、新鲜度/陈旧检测、expectedCase 唯一匹配、skip/xfail/error 拒绝；`redAssertionObserved`/`greenPassed` 接入 `inline-coding`、`serial-sdd`；无报告路径保留严格 stderr 断言并排除常见构建/环境错误。
- `runCheck` 记录报告摘要（format/path/digest/stale/cases/parseError）；report 在启动前已存在但未在本轮重写时判 stale。
- 修复风险变体选择：`create` 以实际 `playbookId` family 选择 `selectVariant`，`/workflow start --risk complex` 选择 `*-complex`；`validatePlaybookEntry` 不再在入口要求 Complex 的 Spec/Plan 批准（由 G1/G2 阶段门禁执行）。
- `session_shutdown` 先同步释放 controller 锁与清理 store，再 await Runtime close，避免持锁 await RPC 导致 reload 无法恢复。
- reconcile `needsClaim` 改为只要 `claimRef !== 'non-coding'` 即视为真实 claim；缺失/非法 `workspaceRef` 进入 `CLAIM_BINDING_INVALID` fail-closed，不再先释放 lease。
- 保留上一轮修复：SDD pending 转发/收尾、reconcile pending、reload owner 释放、attachRuntime store 守卫、claim release 失败保留 lease、coding guard、SDD INVALID_REPORT 重试。

### 证据与探针

- 新增 `complex-variant`：`/workflow start --risk complex` 创建 `feature-complex`、`risk=complex`、初始阶段 `discover`。
- HC05 新增 `reportContract`：JUnit 报告真实断言失败 Red + Green 通过；预置陈旧报告被 `RED_ASSERTION_NOT_OBSERVED` 拒绝。
- A27 `a27-pi-slo` 增加 `workflowLoaded` 断言（on/off 均核对 activeTools），idle 线程 delta 严格 `=== 0`；实测 cold p95 delta 0ms、idle RSS delta 0.55MiB。
- `hc-gate-negatives` 报告记录真实 stderr，不再硬编码空串。
- 保留上一轮证据：`hc-gate-negatives`、`hc02-controls`、`hc09-version`、`a24-matrix` fauxFixtures、HC03 payloadLog 哈希、HC07 原始日志哈希、HC08 orderC activeTools、long-check 明确 digest 说明。
- 分母必需 source 缺失 fail-closed；validator 校验嵌入 artifacts/payloadLog 哈希并拒绝 sourceEvidence `workflowLoaded:false`。

## 验证证据

- pi-workflow `npm test`：244/244；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589；`tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN`、`V24:NOT_RUN`。
- H7-02（均绑定 `cc31525`）：
  - Feature/Bug/Complex：completed
  - Routing：64/64 ×2
  - Chat/Plan、Managed Writing/Investigation、Abnormal、Dual/Host Dual/Conflict、Long-check：allPassed
  - HC host、hc-gate-negatives、hc02-controls、hc03-payload、hc05-check-runner、hc09-version、complex-variant：allPassed
  - A24 matrix、A27 Pi SLO：allPassed

## 已知限制

- H7-03 独立复审尚未完成；A32/V24 仍 NOT_RUN 直到本轮 review 收口。
- 真实模型 Feature/Bug/Complex SDD 探针仍以 `feature-standard` 变体执行；`complex-variant` 证明 `feature-complex` 入口/变体选择，但未用真实模型跑完 Complex 的 Spec/Plan/Serial-SDD 全阶段。
- HC01/HC04 尚未覆盖待审批 in-flight、cleanup unknown、丢结束事件、未登记外部写者；HC07 尚未直接复现旧 release/recovery token 被拒绝。
- HC09 仅在 Pi 1.9.1 验证，未安装 Pi 1.8.0 对照；未实现不支持版本提示。
- HC02 未显式用旧 attemptId 在 resume 后调用 cancel/steer/resume/wait 并断言拒绝。
- H7-02 `dual-pass`/`dual-conflict`/`host-conflict` 仍显式 `workflowLoaded:false`（source 模式 probe）；validator 仅在 HC 分母 sourceEvidence 拒绝该标记。
- A23 未覆盖 integration failure/cancel、预算/unknown、快照不可重建负向 fixture。
