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

## H5-02 Runtime crash/receipt/claim 离线恢复

| 能力 | 证据 |
|---|---|
| orphan control | accepted cancel/steer 仅在目标进程证明已结束时 settle unknown；原因持久化，不重放 |
| live/unverified | live 目标或未提供存活判定 → blocked，状态不变 |
| claim 槽 | claimed/unknown 仅在有显式 cleanup 证据时 release-clean；否则 keep-unknown |
| prepared operation | 无 receipt 的 prepared 仅报告 orphan，绝不改写 |
| receipt | 备份 control 文件与 `runtime-recovery.json`；二次恢复幂等 |
| 真实 crash | 启动真实 detached runner 并 SIGKILL；result=interrupted，slot 保持 claimed；dry-run keep-unknown；仅在 evidence(pid/start) 匹配后 CLI 释放 |
| 修复 | repair CLI 的 `--confirm-cleanup` 现在实际传入 cleanupConfirmed，避免只校验不释放 |
| 分段 journal | EventJournal 轮转为 current + `.1..N`，原子 rename，不再重写丢半；跨段序列必须严格递增 |
| 加载顺序 | 子进程以正/反顺序 import EventJournal/CommandJournal，durable 状态与读取结果一致 |
| CommandJournal 分段 | current + `.1..N`；淘汰段最新状态并入 `.stubs.jsonl`，旧 commandId 去重/终态不丢 |
| 父进程 crash | 真实父进程 SIGKILL 后 detached runner 存活，slot=claimed 且 plan=keep-live；runner 死后凭 evidence 释放 |
| Workflow journal 分段 | `events.jsonl` 超预算轮转 `.1..N`；跨段校验 seq+1/hash 链；checkpoint 绑定最后记录 |
| 实际加载组合 | 真实 settings 19 包/18 入口；full、core、without-optional 三组合正反序加载；0 errors/warnings；工具/命令集合一致且无重名 |
| 恢复 CLI | `pi-workflow-recover --agent-dir --run`：dry-run 只读；apply 需 `--offline-confirm`；live lock 拒绝且不动 journal |
| 组合恢复 | journal tail/checkpoint + stale lock 一次完成，写 `recovery-workflow.json`；npm script `recover` |
| 测试 | pi-subagents 391/391；workflow 128/128 |

## H5-03 性能预算与长任务

| 指标 | 实测（本机） | 预算 |
|---|---|---|
| journal append 1000 | 4049ms | 10000ms（fsync 主导） |
| journal replay 1000 | 9.2ms | 500ms |
| workflow start+load | 12.3ms | 500ms |
| reduce 100 tasks | 0.3ms | 200ms |
| projection 1000 tasks + UI model | 1.9ms | 200ms |
| 100 cycles | 0.1ms | 1000ms |
| long-task overshoot | 1.6ms (0.2s fixture) | 1000ms |
| extra handles | 0 | 0 |
| progressive context 1000 | 0.03ms / 473 bytes | 200ms / 8192 bytes |

- `performance-budget.json` + `runBenchmark`；CLI `npm run bench -- --long-seconds 300 --out <json>`。
- A/B：`--baseline <json>` 对 ms 指标超过 20% 回归即失败。
- 无长驻 worker/interval；benchmark 结束 handles 不增加。
- progressive context：默认近端摘要 + 旧事件折叠；detail 仅显式展开，超预算截断并标记。
- CI：`.github/workflows/ci.yml` 在 ubuntu-latest/macos-latest、Node 25 运行测试、tsc、benchmark 并上传结果。

## H5-04 packed 组合与缺可选扩展

| 能力 | 证据 |
|---|---|
| packed workflow | `bun run build` 产物 bundle/index.js 在隔离 agentDir 中真实加载，注册 workflow tool/command |
| 缺可选扩展 | packed-only 只依赖 Pi 核心，不依赖 annotate/todo/lsp/dap；tool 只有 workflow |
| 组合 | packed-only、packed+core、packed+full、core+packed 反序均 0 errors/warnings |
| 交叉回归 | full 组合与 workflow 同时加载，工具/命令无重名；workflow 始终存在 |
| 单项缺失 | 对 annotate/todo/lsp/dap/ask/sources/handoff/prompt/memory/message-metrics/tool-ui 逐项从 full 移除，均 0 errors/warnings 且 workflow 存在、无重名 |
| 用户访谈 | 1 位真实使用者：状态保持、help 足够；发现摩擦→裸 /workflow help；审批→auto 复杂/全文 Annotate、短审批 native |
| Ghostty+tmux | 真实 Pi TUI + bundle 在 tmux 120x32 运行；Ghostty 承载；help/status/paused 捕获；见 `probes/ghostty-tmux/` |
| UX 评审 | 真实 pi-ui StatusLine/TodoView 宽度渲染、单一状态、blocked 原因、`/workflow help`；详见 `ux-review.md` |
| 测试 | packed 组合 1 项 + UX 3 项 + help 1 项；workflow 139/139 |

## 未完成

- Host 订阅真实 Todo 投影事件并调用 `renderWorkflowUi`。
- 真实 pi-ui `StatusLine`/`TodoView` 在主题/宽度/resize 下的宿主渲染验收。
- Task HUD/工具卡片复用与 pi-prompt 可选接缝。
- H5-03 余项：Ghostty+tmux 手工验收、CI 实际首跑结果。
- H5-04 余项：扩大真实用户样本。
