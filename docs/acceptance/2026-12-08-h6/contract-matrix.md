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

## 未完成

- H6-02 余项：旧 Facade API 整体替换、repair dry-run、真实 `.pi/sdd` 归档演练。
- H6-03：架构收敛评审。
- 经用户确认后的真实归档与恢复演练。
