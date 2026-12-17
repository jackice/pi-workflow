# H0-01 环境与迁移盘点（2026-12-08，只读）

范围：按 v2.5.1 §11.2 H0-01 采集主机、仓库、安装包、有效配置、运行时状态与本地未提交差异。未启动 Pi 会话，未构建，未运行测试，未写入生产配置；`auth.json` 未读取。机器可读证据见 `manifest.json`，采集命令见 `commands.jsonl`。

计划身份：`docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`，SHA-256 `c2a1811abd28d3a74b7120812e14b2cf5097cc457dca13d10e6a880f4c57ed31`（含 P1 勘误 1）。该文件被 `dotfiles/.git/info/exclude` 的 `/docs` 排除，未纳入 Git；只能以 SHA-256 冻结，评审/迁移时不得假定可从仓库历史恢复。

## 1. 主机与工具

| 项 | 实际值 |
|---|---|
| OS | macOS 26.7.3（25G342），Darwin 25.6.0，arm64 |
| Pi | 1.8.0，`/Users/jackice/.bun/bin/pi` |
| Node / Bun / npm | v25.9.0（mise）/ 1.3.14 / 11.15.0 |
| Git / tmux | 2.55.0 / 3.8 |

## 2. 生产目录与有效配置

- `~/.pi` 是符号链接：`/Users/jackice/.pi -> dev/src/github.com/jackice/dotfiles/pi/.pi`。
- 因此生产 agentDir 实际是 dotfiles 工作树：`/Users/jackice/dev/src/github.com/jackice/dotfiles/pi/.pi/agent`。
- `settings.json` SHA-256 `082994de5df9584e44c26ec7e52a96ed77fabdd842234225fa95fc1cf5c11b5e`，与 H7 production-switch 记录一致；相对 Git 为 modified。
- 包入口 20 项；`approvalGate.guard=uv`；`subagents.agentOverrides` 10 个角色。
- `extensions/` 顶层条目 11 个，其中实际入口 9 个：7 个顶层 `.ts` 加 `answer/index.ts`、`pi-shell-compressor/index.ts`；`powerline-footer/` 仅主题，`todos/` 无入口。
- 安装包的注册入口见 `manifest.json.toolRegistrationSources`（`package.json.pi.extensions`）；实际注册的工具名需 H0-03 `getAllTools` 探针。
- 自定义 agents 5 个；skills 28 个；`workflows/settings.json` 不存在。
- 本地 agents：architect / integrator / planner / tester / worker；内置只读角色：reviewer / evidence-auditor / oracle。**没有通用 implementer。**
- `auth.json` 存在（未读取内容）。

## 3. 仓库固定点

| 仓库 | 分支/HEAD | 包版本 | 脏 | 上游差异 |
|---|---|---|---|---|
| pi-workflow | main `a75648a` | 0.2.0 | 5（本轮产物） | 0/0 |
| pi-subagents | main `0612282` | 0.2.2 | 14（交接期间漂移） | 0/0 |
| pi-session-todo | develop `9989b43` | 0.1.3 | 1 | 无 upstream |
| pi-approval-gate | develop `a82152d` | 0.2.2 | 1 | **ahead 2（未推）** |
| pi-dap | develop `8cc664e` | 0.5.0 | 2 | 0/0 |
| pi-lsp | main `0bb1574` | 0.2.1 | 2 | 0/0 |
| pi-ui | develop `9768b83` | 0.11.1 | 0 | 0/0 |
| pi-annotate | develop `4484333` | 0.3.3 | 0 | **ahead 1（未推）** |
| pi-tool-ui | main `f041f85` | 1.3.3 | 0 | 0/0 |
| pi-prompt | develop `a9081a5` | 0.4.2 | 38 | 0/0 |
| pi-ask | main `bc7c435` | 0.1.0 | 14 | 0/0 |
| dotfiles | feat/refactor-pi `1c0b907` | — | 21 | 0/0 |

未提交差异的主要内容：

- `pi-approval-gate`：2 个未推提交，`feat(activity)` + `test(activity)`，实现 ExecutionActivity/quiescence lease。
- `pi-annotate`：1 个未推提交，`feat: add Annotate review v2 byte-bound bridge`；生产已安装的 `workflow-review.ts` 与该提交字节一致（SHA-256 `72c2e108…`）。
- `dotfiles`：删除 `agents/quality-reviewer.md`、`agents/spec-reviewer.md`、`extensions/review.ts`、`extensions/todos.ts`；修改 `settings.json`；新增 7 个 workflow run 的 journal 文件。
- `pi-subagents`：交接开始时 0 项，冻结时 14 项（`bun.lock`、probes/scripts、`tests/pty`、UI-conformance fixtures）；非本轮修改，属于其他在途工作，H0 Exit 前需复扫。
- `pi-prompt`（38）、`pi-ask`（14）为其他在途工作，未归类到 Workflow 迁移。

## 4. 安装包与依赖解析

- 安装根：`dotfiles/pi/.pi/agent/npm/node_modules`；lock SHA-256 `212ec6ec…`。
- npm 清单 `npm/package.json` 的声明范围滞后：`@jackice/pi-subagents ^0.1.2`，实际安装 **0.2.2**；lock 条目仍是 0.1.2（lock 与磁盘不一致）。
- pi-subagents 0.2.2 bundle SHA-256 `28d9075b…`，与 H7 production-switch 记录一致。
- pi-workflow 以本地路径安装，0.2.0，bundle SHA-256 `afa95349…`；与本地仓库构建一致，无 npm integrity。
- pi-approval-gate 0.2.2 已安装包**不含** `execution-activity.ts`；lease 只在本地未推 develop 中。
- pi-annotate 0.3.3 已安装包**包含** v2 字节绑定桥；与本地未推提交一致。
- pi-ui 解析分裂：根 `@jackice/pi-ui 0.10.3`，`pi-tool-ui` 内嵌 `0.11.1`；本地仓库 0.11.1。pi-lsp peer 为 `^0.10.1`。

## 5. 运行时状态

**Workflow journal**（`dotfiles/pi/.pi/agent/workflows/v2/runs`）：

- 7 个 run，全部 `status=ready`，`mode=coding`，`playbookId=feature-standard`，无 approvals/intents/receipts。
- 目标包含 `production smoke`、`ui verification`、`unspecified goal`、`最近和ai相关比较火热的话题`、`帮我美化一下博客页面`。
- 结论：非终态但无写授权；迁移前必须显式完成/取消/归档，不能作为 v2.5 run 接管。

**Subagents Runtime**：

- v1：39 runs，25 succeeded / 12 failed / 2 cancelled（全终态）。
- v2：10 admissions、10 prepared、10 receipts、84 sessions。
- owners：7 条，3 active / 4 closed。
- managed workspaces：7 个，3 `ready` / 4 `closed`，claims=0。
- managed worktrees：7 个目录；4 个已 closed 的目录部分已无 `.git`。
- quarantine：7 个文件。
- 结论：无 active claim；3 个 active owner + 3 个 ready workspace 是待收尾的持久状态，不是活跃写入者，但迁移前必须按 owner/workspace 收尾或明确保留。

**Gate**：生产 0.2.2 无 activity store；因此生产当前没有可查询的 quiescence lease 数据。

## 6. 阻断与风险

1. `DOTFILES_DIRTY`（H6 已记录）：生产配置就是脏工作树，任何“重装/覆盖”都可能丢用户改动。
2. `RUNTIME_STATE_PRESENT`（H6 已记录）：39 个 v1 终态 run、10 个 v2 admission、3 active owner、3 ready workspace、7 个 run journal。
3. **H7 证据断链**：H7-02/expected-evidence 绑定子代理候选 0.2.0 / `0dcde62e…`；H7-04 生产安装的是 0.2.2 / `28d9075b…`。候选与生产不是同一 bundle，A30/A32 生产证据不能作为 v2.5 候选证据复用。
4. **H7 合同矩阵哈希冲突**：`contract-matrix.md` 写 `0dcde62e…`，`production-switch/result.json` 与实际安装为 `28d9075b…`；同一 H7 记录内部不一致。
5. **UI 版本分裂**：0.10.3 + 0.11.1 并存，必须在 H0-05/H1-06 固定 resolution 后再冻结 UI 证据。
6. **未推实现**：Gate activity、Annotate v2 在本地已存在；若 H0-07 不登记，H2/H4 会重复实现。
7. **角色缺口**：缺少通用 implementer；v2.5 Standard/Complex 默认 SDD 不能在 H1-06 前真实派发。

## 7. H0-01 结论

- 环境与安装基线已按 2026-12-08T14:49:57Z 时点固定；历史 H0/H7 记录不能替代本清单。
- 该基线不是原子快照：`pi-subagents` 在交接期间从 0 漂移到 14 项；H0 Exit 前必须复扫并在 expected-evidence 中绑定新哈希。
- H0-03/05 已在隔离 agentDir 跑探针：宿主 18/18（Gate 空 settings P0 已修复），H0-05 六语言/回归/Git/UI inventory PASS；详见 `probes/report.md`。
- 当前可安全开展剩余只读核对；**不可**进入生产迁移或重装。
- 进入 H1 前需：修复 Gate 空 settings 加载 P0（HF-10）、H0-06 expected-evidence、H0-07 复扫与探针收口；并修正 H7 哈希断链的记录口径。

## 8. 证据

- `manifest.json`：机器可读基线。
- `commands.jsonl`：采集命令与结果摘要。
- `handoff-v24.md`：H0-07 交接与影响矩阵。
