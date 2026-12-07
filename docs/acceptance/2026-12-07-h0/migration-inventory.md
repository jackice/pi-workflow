# H0-01 / H0-02 迁移清单与 pi-subagents 审计

生成时间：2026-12-07｜唯一基线：`pi-workflow-implementation-plan-v2.4.md`

## 1. 固定输入

| 项 | 值 |
|---|---|
| 计划 SHA-256 | `9f96b3834d9906342afddc1a29e6e1c031814bff88afc66cd8e396cfca12ba12` |
| dotfiles HEAD | `134977720b252b8a58f28a56bd411319aa84c94b` |
| dotfiles 本地差异 | `M omp/.omp/agent/config.yml`、`M pi/.pi/agent/settings.json`（message-metrics 0.1.2→0.2.0）、`?? pi/.pi/agent/crashes.json` |
| 环境 manifest | `manifest.json`（本目录） |
| 证据采集脚本 | `scripts/h0-collect-env.mjs` |

## 2. 工具链与宿主

| 项 | 实际值 |
|---|---|
| Pi | 1.8.0，`/Users/jackice/.bun/bin/pi` → `@earendil-works/pi-coding-agent` 1.8.0（全局 bun 安装） |
| Node | v25.9.0 |
| Bun | 1.3.14 |
| Git | 2.55.0 |
| tmux | 3.8 |
| OS | macOS Darwin 25.6.0 arm64 |

Pi 配置根：`~/.pi` → `dotfiles/pi/.pi`，agentDir=`dotfiles/pi/.pi/agent`。公开 Extension API 类型取自实际安装包 `dist/core/extensions/types.d.ts`，本地文档 `dist/docs/extensions.md`。

## 3. 安装包与完整性（实际解析，非版本号推断）

| 包 | 安装版本 | lockfile integrity 前缀 |
|---|---|---|
| @jackice/pi-subagents | 0.1.2 | sha512-La4U9ro9HAWFxNU3X |
| @jackice/pi-ui | 0.10.3 | sha512-2FzdS11WmJt6VvbL |
| @jackice/pi-tool-ui | 1.2.10 | sha512-zTdoHfwoObK7+ZeN |
| @jackice/pi-approval-gate | 0.2.2 | sha512-Qgo+Thf0iOSVkPf6Y |
| @jackice/pi-session-todo | 0.1.3 | sha512-48lRqmpzWpfI8uE |
| @jackice/pi-annotate | 0.3.3 | sha512-aAMyyrbxyTD8Sb5N |
| @jackice/pi-prompt | 0.4.2 | sha512-tXcdDBBdI3K7Pl/e |
| @jackice/pi-lsp | 0.2.1 | sha512-Ar2ICLVya/ojr9h2t |
| @jackice/pi-dap | 0.5.0 | sha512-g5CjMUQ8uqC4OBu |
| @jackice/pi-sources | 0.1.5 | sha512-XXannijvHzLLZMAhB |
| @jackice/pi-ask | 0.1.0 | sha512-ARYVea1IjHZ5u9w |
| @jackice/pi-message-metrics | 0.2.0 | sha512-h6qkWXytX+vQuaj |
| @jackice/pi-memory-rust | 0.1.19 | sha512-5EfnDe9ATVgRDR7 |

完整清单（含 pi-design-deck、pi-interactive-shell、pi-interview、glimpseui、surf-cli 与逐包 resolved/integrity）见 `manifest.json`。

## 4. 实际加载面

- `settings.json` packages：19 项（上表 + 4 个非 jackice 包）。
- agentDir 扩展目录（13）：`answer`、`btw.ts`、`context.ts`、`dap-host-policy.ts`、`goal.ts`、`notify.ts`、`pi-shell-compressor`、`powerline-footer`、`review.ts`、`superset-hooks.ts`、`todos`、`todos.ts`、`whimsical.ts`。
- Skills（28）：含 Superpowers 执行型旧入口（`subagent-driven-development`、`dispatching-parallel-agents`、`requesting-code-review`、`using-git-worktrees`、`finishing-a-development-branch`）→ H6 迁移时按计划移除执行语义。
- Agents（7）：architect、integrator、planner、quality-reviewer、spec-reviewer、tester、worker。
- Gate 实际策略：`approvalGate.guard = "uv"`；未设置 `shellCommandPrefix`/`shellPath`。

## 5. 本地仓库 HEAD（H0 冻结）

| 仓库 | HEAD | 备注 |
|---|---|---|
| pi-subagents | d992029 | 本地未提交：`package.json`、`src/ui/tool-card.ts` 与若干 `docs/evidence/*`、`tests/pty/*` 未跟踪文件 |
| pi-ui | 9768b83 | 未提交差异未逐项审计（H5 UI 前复核） |
| pi-tool-ui | 34d0f06 | — |
| pi-approval-gate | 56706a0 | 0.2.2 发布提交 |
| pi-session-todo | 9989b43 | — |
| pi-annotate | 46d802e | — |
| pi-prompt | a9081a5 | — |
| pi-lsp | 0bb1574 | — |
| pi-dap | 8cc664e | — |

## 6. pi-subagents 调用点审计（H0-02）

只读审计，源码 HEAD d992029，包 0.1.2。完整清单见 `agent://SubagentsAudit` 归档（本文件为压缩事实）。

### 6.1 调用点

| 路径 | 入口 | 下游 |
|---|---|---|
| Task tool 8 action | `src/integration/subagent-tool.ts:146-201` | `runBatch`→`service.admitBatch`；SDD `claimNode`/`receiptDispatch` |
| Facade v1 | `src/api/facade.ts:163-303` | hello/listAgents/spawn/spawnMany/inspect/wait/reuse/resume/followUp/reattach/confirmCleanup/cancel/steer |
| Slash | `index.ts:805-861` | `/subagents doctor|cleanup|list|status|inspect|dashboard|history|sdd|resume|confirm|cancel|steer` |
| SDD store | `src/integration/sdd.ts` + `sdd-command.ts:35-116` | `cwd/.pi/sdd/<deliveryId>/{identity,bindings,dispatched,reuse,runtime-nodes}.json(l)` |
| Review schema | `src/definitions/review-schema.ts` | 审查角色自动绑定；`subagent-service.ts:482`、`:1018-1022` |
| Worktree | `src/worktree/manager.ts:47-106` | 唯一 acquire 点 Facade `spawn` + `worktree:true` |
| Repair CLI | `src/repair-cli.ts:22-131`、`src/runtime/repair.ts` | dry-run/apply，仅锁与未启动槽 |
| `backend.start` | `src/runtime/subagent-service.ts:975`（唯一调用点） | pump→execute；`onBeforeStart` 先持久化；容量 max=2 |

### 6.2 存储事实

| 存储 | 路径 | 关键字段 | 与 v2 差距 |
|---|---|---|---|
| Admission | `<agentDir>/subagents/runtime/admissions/<id>.json` | requestId/requestDigest/resolvedDigest/delegationId/owner(session,branch,parentEntry,toolCall) | write-once 已有；无 operationId、无 generation、无全目录索引（每次扫描） |
| Run | `<agentDir>/subagents/runs/<runId>/attempts/<attemptId>/run.json` | 可变 AgentRun + revision + reservation.token + cleanup | 非 immutable receipt；加载时 `adoptResultIfPresent` 可改终态 |
| Capacity | `<agentDir>/subagents/runtime/capacity/slot-<n>.json` | ref/token/slot/state/pid/start | 槽级 claim；无 attempt claim、无状态 CAS |
| Detached lease | attempt 下 `lease/controller.json` | leaseId/epoch/pid/start/expiresAt | 唯一 controller fence，仅 detached |
| Worktree | `<agentDir>/worktrees/{locks,leases,trees}` | leaseId/root/worktree/runId | 无 owner/generation/registry；release 默认不删树 |
| Command journal | detached `commands.jsonl` | commandId/state/result | 仅 detached；Facade/Task cancel/steer 不落盘 |

### 6.3 协议缺口

- `AttemptRef` 仅在容量与 Task tool 使用；Facade 的 inspect/wait/cancel/steer/reattach/confirmCleanup **只收 runId**。
- Facade 无 `operationId`、无持久 operation receipt、无事件订阅；幂等仅进程内 `seen` Map（重启失效）。
- 无统一 `DelegateRequest`/`AttemptView`；无 generic caller schema 校验（`outputSchema` 只判断 object）。
- owner 仅 sessionId/branchId，无 controller generation/fence；无 workspace registry/access claim。
- 审查 verdict 仍由 Runtime 解释（`reviewVerdictOf`），与 D04/ARC06 冲突。

### 6.4 迁移前必须优先修复的风险（审计第 5 节）

1. `/subagents resume` 绕过 admission（`index.ts:566-593`）→ 重复创建 attempt。
2. `/subagents sdd reuse` 绕过 admission（`index.ts:537-560`）→ 重复复用记录。
3. Facade 控制 runId-only（`facade.ts:218-300`）→ 新 attempt 被旧客户端控制。
4. Facade 幂等仅内存（`facade.ts:65-66,322-350`）。
5. 恢复顺序先重建 interrupted 再跳过 adopt（`index.ts:733-742`）→ 丢弃仍运行结果。
6. RunStore 加载无条件采纳 result.json（`run-store.ts:229-233,267-303`；`result-envelope.ts:26-34`）。
7. `adoptResultIfPresent` 锁外写 run.json（`run-store.ts:303`）。
8. `GlobalCapacity.claim` 无状态/owner CAS（`capacity.ts:81-91`）→ 双 controller 同时 attach。
9. 终态持久化失败仍 resolve（`subagent-service.ts:1042-1053`）。
10. cancel/steer 无 durable receipt（`subagent-tool.ts:167-181`、`facade.ts:295-303`）。
11. Task resume 重放不校验 requestDigest（`subagent-tool.ts:187-201`）。
12. worktree 在 admission 前创建且 release 默认不删（`facade.ts:136-156`、`manager.ts:99-106`）。
13. `applyRepair --confirm-cleanup` 不更新 RunStore/worktree（`repair-cli.ts:123-127`、`repair.ts:134-167`）。
14. Admission 全目录扫描（`admission-store.ts:127-138`）。

### 6.5 必须保留的旧安全回归

完整逐条断言清单已归档；代表性文件：

- `tests/unit/admission-service.test.ts`（单次派发、重放、失败不启动、槽满、review verdict 不改变执行）
- `tests/unit/admission-store.test.ts`（write-once、digest 冲突、损坏隔离）
- `tests/unit/reservation-claim.test.ts` / `capacity.test.ts` / `lease.test.ts`（token、pid/start、epoch、损坏槽）
- `tests/unit/subagent-service.test.ts`（late handle 不复活、cancel 超时 unknown、持久化失败不报 success）
- `tests/unit/control.test.ts`、`tests/integration/real-runner-lease.test.ts`（durable journal、takeover、command 幂等）
- `tests/integration/launch-gap-event-journal.test.ts`、`tests/integration/detached-backend.test.ts`
- `tests/unit/run-store.test.ts`（终态不被 stale 覆盖、nonce 伪造拒绝）
- `tests/integration/facade.test.ts`、`tests/unit/subagent-tool.test.ts`（owner/branch、同 tool call 重放、stale attempt）
- `tests/unit/reuse.test.ts`、`worktree-manager.test.ts`、`cleanup-command.test.ts`、`repair.test.ts`、`tests/integration/repair-cli.test.ts`

这些断言在 H1/H3 迁移中不得删除或弱化；H5-02 旧测试必须继续通过。

## 7. 结论

v1 已有“admission write-once + requestId/digest 重放 + 容量 token + detached lease + Task attempt 精确控制”的安全骨架；v2 的 operationId、immutable receipt、attempt claim、owner fence/generation、workspace registry、事件订阅与通用 schema 基本不存在。H0 不迁移生产代码，H1 按 §11.3 在原接入点重构。
