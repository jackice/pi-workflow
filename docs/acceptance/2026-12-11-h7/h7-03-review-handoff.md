# H7-03 Review Handoff (candidate 3be5ee5)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-01 证据是否绑定候选包与全部 preflight 文件，测试日志是否在候选提交上重生成。
2. H7 manifest 候选分母是否完整，validator 是否 fail-closed，A23/A24/A27 是否指向候选分母记录。
3. HC01–HC10 分母是否由候选绑定证据支撑，历史可行性证据是否分离。
4. H7-02 全部表面是否绑定候选 `3be5ee5`。
5. 上一轮 Code/Safety/Spec/Evidence 复审 P1 是否关闭。

## 范围

- candidate gitHead：`3be5ee5b7fe9a02d03bcd07f0d97479f609e02a4`
- workflow tarball：`8f1c8dd6778fa9d4cffdd099ceb1a9dbbb681517c1fd31074d98943c46af15fe`
- workflow bundle：`1d393f00c23007b041a9cb8ba2267bcd130a857b0f87fd33993a59054bd6b86c`
- subagents：`b634cafbc2a0547ea8a7013b798d9ca2beaca4de3f66febc35d232d059af2a75`（gitHead `0e26e9c2230ffffd7504f5791fd94cb3df3b94a6`）
- gate：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`（gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- todo：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 证据根：`docs/acceptance/2026-12-11-h7/`
- 源码冻结于 `3be5ee5`；证据与 probe 修正随后单独提交（`a3743c2`）。

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-01/H7-02/H7-03、§8.5、§9.2、§12.1、§12.5 A30/A32/V24、§13

## 本轮修复（相对 7dc213b）

### 代码与安全

- SDD 受管检查链路转发 `persistPending`/`finalizePending`（`serial-sdd.ts`、`sdd-host.ts`、`host.ts`）。
- `runManagedCheck` 失败路径调用 `finalizePending`：spawn/persist 失败且释放成功清除 pending；释放失败保留 `cleanup:confirmed/releaseConfirmed:false` 供 reconcile；cleanup 未证实保留 `cleanup:unknown`。
- host reconcile 支持 `pending-*.json`：cleanup 证实才恢复 claim→lease 并删除；未证实 fail-closed；证据恢复后清理关联 pending。
- `session_shutdown(reason:'reload')` 释放 owner 但保留 workspace，避免取消/失效 run 的 active owner 泄漏阻断新 run。
- `attachRuntime` catch 按 `state.store === store` 守卫，避免旧 attach 失败清空新 run runtime。
- 保留 claim release 失败时不释放 Gate lease；`/workflow reconcile` 用户确认与 claim-before-lease 顺序保持。
- SDD reviewer 对 `INVALID_REPORT` 重试最多 2 次。

### 证据与探针

- 新增 `hc-gate-negatives`：候选 Gate+Workflow+Subagents 下的 lease 阻塞 user_bash/tool_bash、recover、reload 场景。
- 新增 `hc02-controls`：候选 Subagents+Workflow 下 exact ref、旧/新 attempt、stale epoch、lost ACK replay、owner token 必需等 19 项。
- HC05 增加 `redContract`：真实断言 Red 通过；编译错误 exit 1 与 skipped 测试被 `RED_ASSERTION_NOT_OBSERVED` 拒绝。
- HC03 结果记录 `payloadLog` SHA-256；validator 校验嵌入 artifacts/payloadLog 哈希。
- HC07 active reload 复制并哈希原始 `hc07-active.log`，恢复 workspace 引用与 runtimeMeta 精确比较。
- HC08 记录 `activeTools`；新增 Hashline/Tool UI/LSP/DAP/Todo + Workflow/Subagents/Gate 加载顺序组合 orderC。
- HC09 新增 `hc09-version`：记录 Pi 1.9.1、检查 >=1.8.0 且候选 bundle 加载并暴露 workflow/task。
- A24 增加候选包 inline-coding faux fixtures（Refactoring/Performance 通过与失败、Review schema 通过/非法拒绝）及 10 条正/负向路由。
- A27 新增 `a27-pi-slo`：20 对真实 Pi cold start（workflow off/on），p95 delta 2ms；60s idle RSS delta 1.09MiB、线程 delta 0、provider 0、子进程 0。
- 分母脚本 `refs(..., required=true)` 对必需 sourceEvidence 缺失 fail-closed；validator 校验嵌入产物哈希，并拒绝 sourceEvidence 中 `workflowLoaded:false`。
- long-check 写作内容显式说明 SHA-256 digest 校验与回滚恢复原 digest，避免 reviewer 因歧义判 fail。

## 验证证据

- pi-workflow `npm test`：241/241；`tsc --noEmit`：通过。
- pi-subagents `npm test`：589/589；`tsc --noEmit`：通过。
- preflight validator：`ok=true`。
- candidate validator：仅 `H7-03:NOT_RUN:independent_review_pending`、`A32:NOT_RUN`、`V24:NOT_RUN`。
- H7-02（均绑定 `3be5ee5`）：
  - Feature/Bug/Complex：completed
  - Routing：64/64 ×2（openai-codex/gpt-6-luna、openai-codex/gpt-6.1-sol）
  - Chat/Plan：allPassed
  - Managed Writing/Investigation：completed
  - Abnormal：blocked @ check，checkEvidence true
  - Dual-Pass / Dual-Conflict / Host Dual-Pass / Host-Conflict：allPassed
  - Long-check：completed，check 305s，usage 已记录
  - HC host：allPassed（16 场景 + active reload + 3 加载顺序 + activeTools）
  - HC gate negatives：lease/recover/reload allPassed
  - HC02 controls：19/19
  - HC03 payload：21 payload，compaction true，payloadLog 哈希已绑定
  - HC05 check-runner：allPassed（含 redContract）
  - HC09 version：allPassed
  - A24 matrix：allPassed（含 fauxFixtures）
  - A27 Pi SLO：allPassed
- 分母：A01–A36/ARC/HC/UI/V 均为候选绑定记录；A23/A24/A27 指向 `candidate/denominator/*.json`。

## 已知限制

- H7-03 独立复审尚未完成；A32/V24 仍 NOT_RUN 直到本轮 review 收口。
- HC07 尚未直接复现“reload 后旧 release/recovery token 被拒绝”的精确旧 token 场景；当前由 Gate reload 持久化、HC02 stale epoch/historical inspect、active reload 覆盖。
- HC09 仅在当前 Pi 1.9.1 验证，未安装 Pi 1.8.0 做双版本对照；未实现不支持版本提示。
- H7-02 的 `dual-pass`/`dual-conflict`/`host-conflict` 仍显式 `workflowLoaded:false`（source 模式 probe），validator 仅在 HC 分母 sourceEvidence 拒绝该标记。
- Host Dual-Pass verdict 由 host 签发 reviewer 子进程产生；host 校验 reviewer、model、digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
