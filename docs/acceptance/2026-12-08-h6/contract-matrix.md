# H6 迁移与架构清理（H6-01 切片）

## 实际迁移盘点（只读）

证据：`probes/migration-inventory/result.json`

| 项目 | 实际结果 |
|---|---|
| 已安装 npm 包 | 19 |
| 本地扩展 | 13 |
| 遗留候选 | local-package `pi-subagents-0.0.0-p0.1`、`extensions/review.ts`、`extensions/todos.ts`、`agents/spec-reviewer.md`、`agents/quality-reviewer.md` |
| 运行时状态 | admissions=6、capacitySlots=1 |
| Git | head 1c0b9071、dirty=true、worktrees=1 |
| 阻断 | RUNTIME_STATE_PRESENT、DOTFILES_DIRTY |

结论：当前不执行真实删除/归档；需要先停旧 Pi/Runner、处理未提交修改并选择显式归档 id。

## 工具

| 能力 | 实现 |
|---|---|
| 只读盘点 | `inventoryAgentDir`：settings、installed、extensions、agents、skills、runtime、git |
| 候选分类 | local package / legacy extension / legacy agent，带大小与原因 |
| 显式归档 | `archiveCandidates`：必须提供 id 列表；备份目录不得在 agentDir 内；先复制+manifest 再删原件 |
| 恢复 | `restoreArchive`：按 archive.json 恢复，目标已存在则拒绝 |
| CLI | `npm run migrate -- --agent-dir <dir> [--apply --backup-dir <outside> --archive id,id]` |
| 测试 | 4 项；workflow 145/145 |

## H6-02 旧 SDD/Facade 与重复状态

| 能力 | 证据 |
|---|---|
| 旧 SDD 默认停用 | Task 批次的 deliveryId/nodeId 派发返回 `LEGACY_SDD_DISABLED` |
| 旧命令只读 | `/subagents sdd init/bind/reuse` 默认禁用；`sdd status` 保留只读 |
| 迁移开关 | `PI_SUBAGENTS_LEGACY_SDD=1` 仅供只读迁移核验，不默认启用 |
| 重复状态 | `.pi/sdd` 被 inventory 分类为 `legacy-state:.pi/sdd`，只能显式归档 |
| Facade 死代码 | 移除未使用的 `facadeAgentDir` 及其 path import |
| 测试 | subagents 392/392；workflow 146/146 |

### H6-02 repair dry-run 与真实 .pi/sdd 演练

| 项目 | 结果 |
|---|---|
| Runtime repair dry-run | 真实 agentDir：lock 不存在，slot=`keep-unknown`，blockers=[]；runtime 文件 SHA256 前后完全一致 |
| `.pi/sdd` 归档 | `dotfiles/.pi/sdd` 显式 archive 到 agentDir 外备份；原目录移走 |
| `.pi/sdd` 恢复 | `--restore` 成功；文件 SHA256 前后一致 `cdbcae15…` |
| CLI 修复 | restore 不再要求 `--agent-dir`；目录归档恢复会创建缺失父目录 |
| 证据 | `probes/repair-dryrun/`、`probes/sdd-archive-restore/` |
| 测试 | workflow 147/147；subagents 392/392 |

## H6-03 架构收敛评审

- 独立 reviewer 结论：**not converged**。
- 已修复：P0-1/P0-2、P1-1~P1-10、P1-12/P1-13 与 Annotate exit 映射。
- 已补：claims recovery blocker、owner token 强制、owner.close busy。
- 已补：packed index 注入 builtin/auto/annotate/git scope evidence/complex fail-closed entry。
- 已补：command Plan 可选 `PI_WORKFLOW_PLAN_SPEC`，公开事件只读委派 + Gate lease，peer 缺失 fail-closed。
- 已补：paused/blocked 保留、recovery.json 合并、Gate tests 显式 fixture 解析。
- 已补：Host 生命周期接入 owner/workspace ports；Task tool 支持 workspaceRef；Facade 暴露 workspace.open/close。
- 已补：Host 在 running 状态自动注入 workspaceRef；deliveryId 与冲突 ref 阻断。
- 已补：删除 v1 facade.ts；facade-v2 与活消费方迁移到 v2；离线换包/回滚演练通过。
- 详见 `architecture-review.md`。

### H6-03 生产换包/离线窗口演练

| 项目 | 结果 |
|---|---|
| 隔离环境 | 复制 settings + symlink 现有 packages 到隔离 agentDir，源生产目录不写 |
| 候选包 | `bun run build` + `npm pack` pi-workflow，加入隔离 settings |
| 离线 | 无网络访问；本地 tarball + symlink |
| Smoke | 0 errors/warnings；workflow tool/command/h2-e2e 注册；19 tools / 16 commands |
| Rollback | 移除候选、恢复 settings；workflow/h2-e2e 消失且 0 errors |
| 源安全 | 源 settings SHA256 前后一致 |
| 证据 | `probes/offline-switch/result.json`；脚本 `npm run h6:switch` |

真实生产切换已按用户授权执行（scope=full、stop=kill、source=local）：备份 53MB/1301 文件、清理 runtime slot、归档 6 项旧状态、安装本地候选、TUI smoke 通过、owner/workspace closed、无 live Pi。证据 `probes/production-switch/result.json`。

## 未完成

- H6-02 余项：旧 Facade API 整体替换。
- H6-03 代码收敛、离线演练与授权生产切换完成。
- 经用户确认后的真实归档与恢复演练。
