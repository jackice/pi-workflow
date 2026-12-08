# H1-05 真实 packed 验收（H1 Exit）

候选与基线均从 Git 提交构建、`npm pack`、解包后由真实 Pi 1.8.0 加载；模型使用 `fauxProvider`，未调用真实模型。原始事件在 `runs/*/events.jsonl`，汇总在 `result.json`，包 hash 在 `manifest.json`。

## 结果

| 场景 | 候选 `abf8777` | 基线 `d992029` |
|---|---|---|
| Task `list` | 通过，含 reviewer | 通过 |
| Task `run`（read-only foreground） | 通过，receipt admitted，child 输出 `H1_CHILD_OK` | 工具结果 error：旧链按 reviewer 角色强制 review schema，纯文本输出不符合 |
| Facade `hello` | 通过 | 通过 |
| Facade `owner.open` | 通过 | 无此方法（预期） |
| Facade `spawn` foreground | 通过 | 通过 |
| Facade `spawn` background + `wait` | 通过 | 通过 |
| Facade `owner.release` 负数 | 拒绝错误 token | 无此方法 |

## 性能（同机配对，10 次冷启动 wall time，含 Pi 启动）

| 变体 | p50 | p95 | 样本 |
|---|---|---|---|
| 候选 `abf8777` | 657 ms | 692 ms | 692/642/653/678/648/657/689/650/654/688 |
| 基线 `d992029` | 702 ms | 711 ms | 689/709/701/692/702/709/704/696/711/695 |

候选 p95 低约 2.7%（692 vs 711 ms），无不可接受回归。该样本含进程启动，不足以单独证明 Runtime 内部 SLO；H2/H5 继续按计划测量。

## A01–A05 / A10 适用子项

| ID | H1 证据 | 说明 |
|---|---|---|
| A01 | 单/批委托、Task/Facade 同 service；packed Task run；facade spawn | `backend.start` 计数由 unit/integration suite 断言 |
| A02 | packed Facade `owner.open`、`spawn`、`inspect`、`wait`、`background wait`；owner store 单测覆盖丢 ACK/generation/token | H1 仅最小 owner fence，工作流 controller 组合在 H2 |
| A03 | 10000 操作点查、同 operation 重放、不同摘要冲突、成员重排、配置变化、restart 重放（unit） | packed 场景未重放同一 tool call；H1 Exit 采用单测证据 |
| A04 | stale cancel/steer/resume/wait、历史 inspect、control receipt 重放（unit/integration） | packed Facade 仅覆盖 happy path |
| A05 | prepare/admission 失败零启动、slot fence、acquisition 失败、批大于槽（unit/integration） | 故障注入在服务层完成，packed 包不重复注入 |
| A10 | packed Task read-only reviewer 使用 generic schema 成功；基线旧链失败；unit 覆盖非法 JSON/schema、只读路径、staged 输入 | 无 managed workspace |

## H1 Exit 判定

- 最小 capability 完整：`./protocol`、operation receipt、exact controls、owner fence、generic schema、只读作用域、输入暂存均已实现并有测试。
- HC02 产品路径：真实 packed Task/Facade 在独立 Session 中运行成功。
- 性能：候选相对旧基线无可测回归。
- 旧生产仍保留：基线包在同一 harness 可运行；H1 未删除旧链。
- H1-05 不承诺 managed write；workspace/SDD 属 H3。

## 复现

```bash
# 在 pi-workflow
node scripts/h1-acceptance.mjs
```

脚本会在 `pi-subagents/.h1/` 构建候选/基线 worktree 与 tarball；验收后应清理该目录与 worktree 注册。
