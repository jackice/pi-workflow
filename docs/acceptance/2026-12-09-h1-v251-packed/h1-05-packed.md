# H1-05 packed 复测（2026-12-10）

## 身份

| 项 | 值 |
|---|---|
| 候选 | `e588d94b1fe6314810382fbf2320b9c014e5cb21`（包含 H1-06 提交 `7707381`），tarball `0.3.7` |
| 基线 | `d992029`，tarball `0.1.2` |
| 宿主 | Pi 1.8.0，faux provider，隔离 agentDir |
| 证据 | `result.json`、`runs/`、`scripts/` |

## 基础场景

Task list/run、Facade hello/owner.open/spawn/inspect/wait/background、delegate/getByOperation/listAgents digest 均 PASS；基线旧链 Task run 工具错误、Facade 不可用。

## Task 八 action（packed）

动态 faux factory 顺序执行：`list → run → status → wait → follow_up → run(background, delayed) → steer → cancel → wait → confirmCleanup(Facade) → resume`。

| action | 结果 |
|---|---|
| list | PASS |
| run | PASS |
| status | PASS |
| wait | PASS |
| follow_up | PASS，新 attempt 成功 |
| steer | PASS，`delivered` |
| cancel | PASS，`delivered`，wait 为 `cancelled` |
| resume | PASS：Facade `confirmCleanup` 将 cleanup 置 confirmed 后，resume 返回新 attempt `4c34562c…`，state `queued` |

`result.json.scenarioResults[task-actions].actions` 为八个 action 全集，`done=true`。

## 性能

单独固定候选复测见 `../2026-12-09-h1-v251-perf/`：p50 4.5%、p95 9.03% 回归，在 <=10% 目标内。

## 边界

- resume 成功路径由 Facade confirmCleanup + Task resume 组合验证；Task 模型入口本身不提供 confirmCleanup。
- 未使用真实模型；stageSkill packed prompt 注入仍无专门断言。
