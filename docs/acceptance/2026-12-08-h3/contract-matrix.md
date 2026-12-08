# H3 Managed Workspace & Serial SDD（基础切片）

状态：H3-01 基础与 H3-03 串行 SDD 状态机完成；统一 service/Managed Check 绑定与 H3-04 收尾未完成。

## H3-01 Managed Workspace

| 能力 | 证据 |
|---|---|
| 独立 registry/open/inspect | `pi-subagents/src/worktree/managed.ts`；operationId 幂等、durable intent、真实 `git worktree add --detach` |
| base 校验 | baseOid 必须是已存在 commit；repoRoot 必须是 canonical top-level |
| claim fencing | read 并发、write 独占；workspace generation 不符拒绝；token 精确 release |
| close | 默认 retain 保留交付；remove_clean 要求 clean 且 HEAD==base，无 `--force` |
| 路径安全 | workspaceId 安全格式；canonicalRoot 必须位于 managed root 内 |
| 测试 | 4 项真实 Git worktree/claim/close 测试 |

## H3-03 Serial SDD 基础

| 能力 | 证据 |
|---|---|
| 依赖顺序 | 任务 ID 唯一、依赖必须存在且先完成；未知依赖 blocked |
| 逐 Task 循环 | implementer red → 真实 Red 断言 → implementer green → 真实 Green → review |
| Review 修复 | verdict fail 进入有界 RepairLoop；review 必须 fresh/非 reuse/schema 合法/cleanup confirmed |
| 收尾 | 集成检查 + final fresh review + scope 检查；越界/未过均不 complete |
| 测试 | 3 项：真实 Node fixture 闭环、依赖违规、fail→repair→pass |

## H3-02 Unified service workspaceRef 与工具路径 guard

| 能力 | 证据 |
|---|---|
| workspaceRef 执行 | Run/Admission 持有 workspaceRef；execute 前向 ManagedWorkspaces 申请 access claim，失败则零 start |
| 单写/多读 | mutating agent 申请 write，只读申请 read；同 workspace 第二 writer 被 `WORKSPACE_CLAIM_FAILED` 阻止 |
| 清理释放 | cleanup confirmed 后精确 release；cleanup unknown 保留 claim（离线对账） |
| 工具路径 guard | sdk-backend 对 read/edit/write 等文件工具按 canonical allowedRoots 阻断越界路径 |
| 回归 | 旧 Task standalone 全量 383/383；typecheck 通过 |
| 测试 | 新增 workspace service 2 项、SDK 越界写 1 项、mutation path 提取 |

### H3-03 完整 SDD 接线

| 能力 | 证据 |
|---|---|
| 审批依赖 | scope/spec/plan/check-manifest target digest + revision 必须与当前一致；plan 依赖 spec/check manifest 摘要 |
| 冻结清单 | `freezeSddManifests` 绑定任务依赖/ownedPaths/checks 与 check argv/退出码/regression |
| 审批前无 writer | readiness 不通过直接 blocked，implementer 调用数 0 |
| 预算下界 | 每 Task 4 attempts（red/green/spec review/quality review）+ final review |
| 执行 | `runComplexSdd` 复用串行 SDD：真实 Red/Green、review 修复、integration/final review、scope |
| 测试 | 3 项 readiness/闭环/审批前零 writer；总测试 78/78 |

### H3-04 前置 Red 重建与最终收尾

| 能力 | 证据 |
|---|---|
| 跨任务 Red 重建 | `rebuildPredecessorRed`：临时 worktree = base + 前置 Task 生产输入 + 新测试；真实 Red；当前交付树 digest 前后不变 |
| 安全 | 路径 `..`/绝对路径在创建临时树前拒绝；临时树清理后不留 worktree 注册 |
| 交付报告 | `buildDeliveryReport` 绑定 run/workspace/base/head/tasks/checks/review/snapshot/changedPaths；缺失 fail closed |
| retain 收尾 | `finalizeDelivery` 先固化报告，再调用 retain；unknown close 不声称完成 |
| 测试 | 2 项 rebuild + 2 项 delivery + 1 项依赖 Task 重建；总测试 83/83 |
| 两 Task 故障注入 | 依赖 Task 的 Red 通过 `rebuildSuccessorRed` 端口从 base + 前置 Task 生产输入 + 冻结测试输入重建；当前树不变；`createRedRebuildPort` 提供 agentDir 临时路径适配 |
| 未完成 | 真实 packed managed SDD、owner close 产品路径 |

## 验证

- pi-workflow：75/75 单元/契约，tsc 通过。
- pi-subagents：managed workspace 4/4，typecheck 通过。

## 剩余

- H3-02：Unified service 接 workspaceRef/tool path guard、单写准入、前后台 attachment。
- H3-01 余项：managed Check 的 Gate lease→workspace claim 反序释放、recoverRelease、repair 对账。
- H3-04：最终集成验证 + managed retain/owner close、两 Task 故障注入。
- 未推送。
