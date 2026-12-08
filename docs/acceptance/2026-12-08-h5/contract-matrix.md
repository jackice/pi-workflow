# H5 Integration / UI / Reliability（H5-01 切片）

## H5-01 Todo 投影与统一 UI 模型

| 能力 | 证据 |
|---|---|
| 只读投影 | `TodoProjectionConsumer` 只接受 v1 投影并校验 schema；无 mutation API |
| owner fence | ownerRef 不匹配忽略，不改变当前显示 |
| generation/revision | generation 回退拒绝；同 generation revision 必须 +1，重复/跳号拒绝；新 generation 接受 |
| 严格 schema | 重复 phase/task、未知 task status、缺失 currentTaskId 一律 fail closed |
| 单一状态 | `createWorkflowUiModel` 仅生成一个 `workflow` status；cards 为空 |
| Todo HUD | 只有投影存在时生成 serial TodoView model；宽度透传给真实 UI port |
| 测试 | 5 项；总测试 118/118 |

## 未完成

- Host 订阅真实 Todo 投影事件并调用 `renderWorkflowUi`。
- 真实 pi-ui `StatusLine`/`TodoView` 在主题/宽度/resize 下的宿主渲染验收。
- Task HUD/工具卡片复用与 pi-prompt 可选接缝。
- H5-02 跨进程恢复、H5-03 性能预算、H5-04 packed 组合。
