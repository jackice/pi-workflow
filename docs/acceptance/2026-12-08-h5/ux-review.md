# H5-04 UX 评审（自动化结构审查）

范围：`/workflow`、`workflow` tool、status line、Todo HUD、审批、恢复 CLI。

## 已核对

| 项目 | 证据 |
|---|---|
| 帮助入口 | `/workflow help` 列出 start/plan/approve/repair/pause/resume/cancel/off，不创建 run |
| 单一状态 | `createWorkflowUiModel` 只产出 `workflow` status；cards 恒为空 |
| 宽度 | 真实 pi-ui StatusLine 在 40/64/80/120/240 列均单行、不溢出、不换行 |
| 阻塞信息 | blocked 状态包含 blockReason（例如 G3:fail） |
| Todo HUD | 真实 pi-ui TodoView 在 40/80/120 列渲染；仅投影存在时显示 |
| CJK | Todo 文本含中文，真实 displayWidth 校验不溢出 |
| 审批 | 复杂草稿独立评审；Annotate v2 与 native fallback 同语义 |
| 错误 | 命令/tool 错误经 notify/text(isError) 返回，不静默 |
| 恢复 | dry-run 只读；apply 需明确离线确认 |

## 本轮修复

- 新增 `/workflow help`，此前仅有 status/start 等隐式命令且 `help` 报 unknown。

## 仍待人工

- 真实用户可用性访谈。
- Ghostty + tmux 下实际终端视觉/emoji/resize。
- 缺单个可选扩展的逐项手动组合。
