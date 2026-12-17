# H0-03 / H0-05 隔离 agentDir 探针报告

环境：Pi 1.8.0、macOS 26.7.3 arm64；所有宿主探针使用临时 agentDir、`--no-extensions -e <probe>`、`--offline --no-session`，不读写生产配置。Faux provider 未触发真实模型。

## 1. H0-03 宿主探针（18 场景）

证据：`probes/<scenario>/events.jsonl`、`result.json`、`stdout.txt`。

| 场景 | 结果 |
|---|---|
| guard-block-edit-write-bash | PASS：同批 write/bash 被 `tool_call` 阻断，其他探针工具执行 |
| parallel-siblings | PASS：同 assistant 消息逐个预检、随后并发执行 |
| settle-continue | PASS：`entries + continue` 产生第二次 provider 调用 |
| settle-continue-invalid | PASS：仅 `continue` 被宿主拒绝 |
| auto-continue-after-settled | PASS：`agent_settled` 内 `triggerTurn:true` 单次唤醒 |
| no-turn-after-settled | PASS：`triggerTurn:false` 不产生请求 |
| input-block | PASS：`input` handled 后零模型请求 |
| command-waitforidle | PASS：命令上下文 `waitForIdle()` 可用 |
| user-bash-fallthrough | PASS（修复后；pre-fix 证据在 `probes/pre-fix-gate/`） |
| user-bash-operations-intercept | PASS：自建 `operations.exec` 完全接管 |
| tool-bash-gate-allow | PASS（修复后） |
| tool-bash-gate-deny | PASS（修复后） |
| plan-command-zero-main-turn | PASS：命令 Plan 零 provider 调用、零 `before_agent_start` |
| session-clone | PASS |
| extension-reload | PASS |
| session-new | PASS |
| user-bash-lease-blocked | PASS：租约活跃时 `user_bash` 拒绝，marker 未创建 |
| tool-bash-lease-blocked | PASS：租约活跃时模型 `bash` 返回错误，marker 未创建 |

合计：**18/18 PASS**；修复前 3 项失败证据保留在 `probes/pre-fix-gate/`。

### 1.1 Gate 支持矩阵

| Gate 版本 / 条件 | tool_bash allow/deny | user_bash fallthrough | user_bash lease | tool_bash lease |
|---|---|---|---|---|
| 生产 0.2.2（无 activity） | PASS / PASS | PASS | FAIL（执行，无租约） | FAIL（执行，无租约） |
| 本地 develop `a82152d`（修复前），空 settings | **加载失败** | **加载失败** | PASS（带 `approvalGate.activity`） | PASS |
| 修复后工作树 + 惰性解析 | PASS / PASS | PASS | PASS | PASS |

失败原文：`Failed to load extension "pi-approval-gate/index.ts": Extension runtime not initialized. Action methods cannot be called during extension loading.` 根因位于 `pi-approval-gate/index.ts:69-72`：`activityEnabled()` 在扩展加载阶段调用 `approvalGateSettings(pi)`；未设置 `PI_APPROVAL_ACTIVITY=1` 且 settings 为空时必然触发。租约场景因 env 短路由未触发该路径。已改为首次真实入口/`session_start` 惰性解析；新增“settings 不可用时可加载并延迟启用”回归测试。Gate 全量 140/140、tsc 通过；修复后探针 5/5 PASS。

- 修复前本地 Gate：`probes/pre-fix-gate/`、`probes/summary-pre-fix.json`。
- 修复后真实源码：根 `probes/`（18/18）、`probes/gate-fixed/`（5/5）；修改见 `probes/gate-fixed/fix.patch`。
- 修复前临时补丁：`probes/gate-patched/`（5/5 PASS，仅证明设计）。
- 生产基线：`probes/gate-installed/`（3 PASS；2 个租约场景按预期失败，证明 0.2.2 无 activity）。

## 2. H0-05 探针

| 项 | 结果 | 证据 |
|---|---|---|
| pi-ui 导出/签名 | PASS：0.10.3，43 exports，16 个必需 primitive 均为 function | `probes/ui-inventory/result.json` |
| 依赖解析 | **分裂**：根 pi-ui 0.10.3；pi-tool-ui 1.3.3 内嵌 0.11.1；pi-lsp peer ^0.10.1 | 同上 `consumers` |
| 五语言 + Go 检查 | PASS：Node、Bun、Python、Rust、Java、Go 均真实 Red/Green，进程组清理确认 | `probes/check-adapter/result.json`、`probes/check-go/result.json` |
| RegressionBinding | PASS：真实 Red/Green、弱化断言 digest 变化、临时树重建 Red、跨树逻辑同/执行不同 | `probes/regression-binding/result.json` |
| Git 路径解析 | PASS：空格、换行、Unicode、rename、untracked；digest 漂移 | `probes/git-baseline/result.json` |
| symlink/scope 拒绝 | PASS：review package 拒绝 symlink/越界 | `tests/unit/review-package.test.ts` 7/7 |
| journal fsync/分段 | PASS | `tests/unit/journal.test.ts` 7/7 |
| 真实 TUI status/Todo/Task/审批布局 | NOT_RUN（H5） | — |
| 默认 Chat 首轮注入 / 真实 payload | NOT_RUN（H2/H5） | — |
| 同批 `workflow.select`+write | 仅证明同批 `tool_call` 阻断与并行语义；真实 select 需 H2-06 | `guard-block-edit-write-bash` |

## 3. 结论

- H0-03 的公开宿主接缝可用：guard、并行 sibling、settle、自动唤醒、命令 Plan、session 替换/克隆/reload、双 Bash 入口均被真实探针验证。
- **P0 已修复**：本地 Gate activity 曾因加载期读取 settings 失败；改为惰性解析后，Lease 双入口均可阻断，Gate 140/140。
- **P1**：生产 Gate 0.2.2 无 activity/lease，F04 仍只在本地源码。
- **P1**：pi-ui 0.10.3/0.11.1 分裂，H0-05 UI 结论需在 H5 前重跑。
- H0-07 仍缺：真实 RequestOrigin/provenance、角色 digest 前后台一致、默认 Chat 注入、真实同批 select+write、session tree/reopen、live TUI。
