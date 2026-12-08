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

## H5-02 跨进程离线恢复（workflow 切片）

| 能力 | 证据 |
|---|---|
| journal tail | 半写尾记录被截断到最后有效记录；checkpoint 重建；`recovery.json` durable receipt |
| checkpoint mismatch | 从 journal 最后 run 重建 checkpoint，不丢 transition |
| 中段损坏 | hash/顺序/JSON 中段错误 blocked，不重写 journal |
| stale lock | 仅当原 PID 被证明死亡且同 session 时移除；活进程/其他 session 一律 blocked |
| 幂等 | 已恢复目录再次 recover 返回 clean |
| 测试 | 5 项；总测试 123/123 |

## 未完成

- Host 订阅真实 Todo 投影事件并调用 `renderWorkflowUi`。
- 真实 pi-ui `StatusLine`/`TodoView` 在主题/宽度/resize 下的宿主渲染验收。
- Task HUD/工具卡片复用与 pi-prompt 可选接缝。
- H5-02 余项：Runtime admission/claim/receipt/repair 离线对账、分段 journal、不同加载顺序与真实 crash 注入。
- H5-03 性能预算、H5-04 packed 组合。
