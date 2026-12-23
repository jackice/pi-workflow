# R0 契约冻结与可行性记录（2026-12-23）

## 1. 环境与仓库基线

- pi-workflow `4c8d8139d0f7bfdf21992fd220c734b03a94a185`（v3 改造分支 `v3-refactor`）
- pi-subagents `47b535fc545cfc84a3eafc5d7c680190430fe9bf`（比方案基线 `0e26e9c2` 多 2 个候选证据提交）
- pi-approval-gate `bb4af819f42e4bc11cdc6d7687595b90a377e900`
- pi-session-todo `232f5f600a6dd20c2e1db0de64221ef03a4d4c30`
- dotfiles `2d865b83dbbd3f62f765de4b3da50703936116a5`（本机脏工作树由现有任务保留）
- Node `v25.9.0`、Pi `1.9.1`、Git `2.55.0`、Bun `/opt/homebrew/bin/bun`、tmux `3.8a`、Python `3.14.7`、Go `1.25.14`、Cargo `1.97.1`、Java `17.0.20.1`
- Pi 包路径 `/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent`，公开导出 158 个（清单见 `inventory.json`）
- 生产 agentDir `/Users/jackice/.pi/agent` → 实际路径见 `inventory.json`；settings SHA-256 `bb70d589f38556aa25e381f52d587219ab2f85995e13cd4613a90a976c2a3d72`

## 2. 四个核心包与依赖（生产安装）

核心四包 = `@jackice/pi-workflow`、`@jackice/pi-subagents`、`@jackice/pi-approval-gate`、`@jackice/pi-session-todo`；依赖 = `@jackice/pi-ui`、`@jackice/pi-tool-ui`。

| 包 | 类型 | 生产版本 | 生产入口 SHA-256 |
|---|---|---|---|
| `@jackice/pi-workflow` | core | 0.2.0 | bundle `ee5f44c779192199152fe207df16d35dbcaad821e480bb7861af85d45d60e06d` |
| `@jackice/pi-subagents` | core | 0.3.15 | bundle `40eb5ef546362572b142c1557adfe324902d097f990e73a1201b2a37de148c18` |
| `@jackice/pi-approval-gate` | core | 0.2.3 | index `3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b` |
| `@jackice/pi-session-todo` | core | 0.1.4 | index `227b1cb85c14159018e037da876bd285b8e6aea60211ad1fb2ad221d4a18b832` |
| `@jackice/pi-ui` | dependency | 0.11.8 | dist `6d54d4ab82aab39617afb5512cf954ea13302cb129a4e64c237886fb75782257` |
| `@jackice/pi-tool-ui` | dependency | 1.3.4 | dist `cd64b8559c194dbe90839b4b590dacaa5e4b4db344523fa380976b5e45551b07` |

## 3. 消费者、配置、角色与 Skill

- Workflow 仓库消费者：`pi-workflow/index.ts` 通过 `PlaybookRegistry`、`WorkflowRegistryV2`、`loadWorkflowDirectories`、`createWorkflowHost` 接入旧 Playbook；`src/integrations/host.ts` 仍以旧 `PlaybookDefinition` 和硬编码 `READ_ONLY_TASK_AGENTS` / `autoBugFix` / nested task 路径为主，是 v3 必须删除的旧路径。
- Runtime 消费者：`src/integrations/runtime-ports.ts` 只通过 `jackice:subagents:v2:*` 公共事件协议；`pi-subagents/src/api/facade-v2.ts` 提供唯一 `hello/listAgents/delegate/getByOperation/owner.*/workspace.*` 方法面。
- Gate 消费者：`pi-workflow/src/integrations/gate.ts` 通过 `jackice:approval-gate:activity:v1:request` 查询/获取/释放/恢复 lease；`pi-approval-gate` 实际入口已包含 `activity` 与 quiescence lease。
- 冻结 Role/Agent/Skill 合同见 `role-freeze.md`：Runtime 唯一解析，Workflow 只引用 Role ID；默认角色 9 个，当前生产 agents 文件与 Runtime 内置角色尚未覆盖全部默认 ID（缺口已在 `role-freeze.md` 记录，R2 提供/验证）。
- 生产角色目录：`agents/` 当前 5 个文件（architect/integrator/planner/tester/worker）；Runtime 内置角色实际为 `evidence-auditor/implementer/oracle/reviewer`（来自 R0 Runtime 探针）。
- 生产 Skills 目录现有 28 个项目（含 brainstorming/TDD/verification 等）；项目 `.pi/skills`、`.pi/agents` 为空。Agent required/optional Skill 的资源与 digest 需在 R2 通过实际 Runtime resolver 冻结，不能由 Workflow 自建 loader。

## 4. 生产状态隔离边界

- `workflows/v2/runs` 8 条均为 `cancelled`，无 active run。
- `subagents/runtime-v2` 无 active owner/workspace/admission/prepared。
- **生产 quarantine 存在 3 条 `state: unknown` 槽位**（`subagents/quarantine/manual-capacity-1796807194/slot-0.json`, `slot-1.json`, `subagents/quarantine/repair-1796715508743/slot-0.json`，reason `cleanup unknown after failed`）；legacy `subagents/runtime/runs.json` 共 160 条全部终态（113 succeeded / 35 cancelled / 12 failed）。按方案 §14，unknown 在后续生产切换前必须解决或正式隔离。
- `approval-gate/activity/activity.json` 不存在（无活动 lease）。
- 当前仅存在两条与 workflow 无关的旧 `tmux h6pkg` media-h6 测试会话；R0 不清理用户/其他任务进程。

## 5. 冻结的 Pi 公开 Adapter 与事件面（R0 实测）

`scripts/h0-host-probe.mjs` 在 Pi 1.9.1 隔离 agentDir 实测 16/16 通过（`probes/host/summary.json`），覆盖 16 个场景；其中 `guard-block-edit-write-bash` 原始事件实际触发的是 `write`、`bash`、`h0_probe_tool`，`edit/task/debug/unknown` 工具阻断尚需 R1 完整负测（不夸大覆盖）。
`scripts/r0-trust-probe.mjs` 实测 `ctx.isProjectTrusted()`：有 trust-requiring 项目资源的 untrusted 项目为 false、trust.json 标记 trusted 为 true；`input` source 实际覆盖 `rpc` 与 `extension`（`probes/trust/result.json` 4/4）。

冻结事件/API 面：

- 生命周期：`session_start`、`before_agent_start`、`agent_start`、`agent_end`、`agent_before_settle`、`agent_settled`、`turn_start`、`turn_end`、`message_start`、`message_end`、`tool_execution_start`、`tool_execution_end`、`session_before_switch`、`session_before_fork`、`session_shutdown`、`input`、`user_bash`、`tool_call`、`tool_result`
- 宿主能力：`registerTool`、`registerCommand`、`registerProvider`、`sendMessage`、`sendUserMessage`、`events.on/emit`、`getActiveTools`、`ctx.sessionManager.getSessionId/getLeafId`、`ctx.isProjectTrusted()`、`ctx.mode`、`ctx.hasUI`、`ctx.ui.*`、`ctx.reload()`
- Runtime v2 envelope：`jackice:subagents:v2:request` + `v:2/callId/method/params/epoch`，回复 `jackice:subagents:v2:reply:<callId>`；R0 实测 `hello`（epoch + 26 methods）、`listAgents`（4 个内置 AgentBinding）、`owner.open/release/close`，以及 owner mismatch/stale epoch/invalid delegate/write-without-workspace 4 项 admission 负测全部拒绝（`probes/runtime/result.json` 8/8）
- Gate v1 envelope：`jackice:approval-gate:activity:v1:request`，方法 `hello/query/tryAcquire/release/recoverRelease`；R0 真实 packed Gate 0.2.3 + Pi RPC 实测 7/7：lease 获取、lease 期间 user_bash 阻断、tool_bash 阻断、release 后 user_bash/tool_bash 恢复（`probes/gate-lease/result.json`）

## 6. 性能门槛（冻结自方案附录 A）

| 指标 | 目标 |
|---|---|
| idle 额外模型请求 / worker / 周期轮询 | 0 / 0 / 0 |
| 默认内置 Chat 额外上下文（含工具 schema/route） | <=300 tokens |
| Workflow cold start P95 delta / idle RSS delta | <=50ms / <=10MiB |
| Runtime 独立 Task P95/RSS 回归 | 不超过 10%，同时报告绝对值/噪声 |
| 100 Task reducer+projection P95 | <=10ms（不含 fsync/model） |
| durable transition P95 | <=50ms 本地 SSD，不关闭 fsync |
| 1000 events replay P95 | <=250ms，不含外部对账 |
| 健康长任务 | >=300s fixture，正常取消/恢复，无总时长硬限 |
| 100 次 start/cancel/reload | 无孤儿 listener/wait/claim/受管进程，容量回基线 |
| UI | idle 无新刷新，真实卡片/布局不回归 |

## 7. R0 发现与后续门禁

1. 旧实现仍以 22 个 family YAML + TS defaults + v2/v1 转换运行；严格 v3 schema 合同见 `schema-freeze.md`，尚未实现。RED 回归 `tests/r0/v3-schema-red.test.ts` 已先写并实际失败（旧 YAML parser 在 v3 `variants` 处 `INVALID_YAML: unexpected indentation`，见 `red-schema-test.txt`），R1 必须迁移为 `tests/contracts/schema.test.ts` 并转 GREEN。
2. 旧 tracked baseline（`4c8d813`）有 1,735 文件 / 71,965,821 字节；clean checkout 旧 candidate validator 有 26 blockers、3 个缺失日志（`host-probe.log`, `scenarios/hc07-active.log`, `tests.log`），详见 `old-baseline-validator.json`。当前工作树另有 on-disk/R0 产物（具体计数见 inventory.json.oldEvidence）；旧证据不得作为 v3 候选证据，R5/R6 前按方案 §11.1 归档并清理 tracked 生成目录。
3. 基线 `npm test` 272 tests：271 PASS / 1 FAIL（`tests/unit/performance.test.ts` 的 `journalAppend1000Ms` 10637ms > 10000ms 本机时间抖动）；`tsc --noEmit` exit 0。此为本机旧基线，不作为 v3 验收。
4. Clean clone 复跑：`npm ci --prefer-offline` 成功；`tsc --noEmit` exit 0；旧 `npm test` 272 tests，268 PASS / 1 FAIL（performance）/ 3 SKIP（2 个可选 pi-annotate sibling 的 annotate e2e + 1 个 H5-04 因 clean clone 未 build bundle 而 skip）。因此基线重建是**部分复现**，不是完全等价；`clean-clone-*` 已如实记录。
5. R0 可行性结论：Pi 1.9.1 公开事件/Guard/settle/Plan/Gate lease/Runtime transport & discovery/trust & input provenance 均有实际 host 证据；未发现必须停止的能力接缝。R0 后按 R1→R2 继续，不得把旧 H7 PASS 当作 v3 证据。

## 8. 旧 H7 基线统计口径

- tracked baseline（`4c8d813`）与当前 dirty/on-disk/R0 数据分开记录；`inventory.json.oldEvidence` 同时包含 `baselineTrackedFiles=1735`、`baselineTrackedBytes=71965821`、`filesOnDisk`、`r0FilesOnDisk`、`nonR0FilesOnDisk` 与 clean checkout validator blockers。
