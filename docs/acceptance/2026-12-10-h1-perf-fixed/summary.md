# H1 冷启动/性能修复与复测（2026-12-10）

## 候选

| 项 | 值 |
|---|---|
| candidate | `905308ca6c249d40c0d74b9ff25b8dfa86dfd774` |
| 基线 | `d992029` |
| 修复提交 | `1e02366`(bundle minify)、`905308c`(持久化优化) |

## 根因

1. **冷启动**：生产 bundle 从 335K 增至 540K；Pi 扩展加载器对入口做 jiti 转译，候选入口 `module import` 从 264ms 增至 725ms。bundle 体积与转译时间近似线性。
2. **运行期**：每个子会话的 `message_end`/观测锚点都强制 `store.save`，而每次保存同时 fsync 权威 attempt 文件与派生 `runs.json`，单次约 35ms；一次短任务因此多出 4-5 次 fsync。

## 修复

- 构建脚本增加 `--minify`；入口从 540K 降至 304K，Pi 扩展 `module import` 降至约 236ms，启动时延与基线持平。
- 观测锚点只在首次绑定和终结落盘，不再逐消息 fsync。
- `runs.json` 是可重建派生索引；非终态保存跳过索引 fsync，终态仍刷新。

## 性能复测

| 指标 | 候选 | 基线 | 回归 |
|---|---|---|---|
| p50 | 681 ms | 638 ms | **+6.74%** |
| p95 | 706 ms | 660 ms | **+6.97%** |

通过 H1-05 `<=10%` 目标。结果：`perf/result.json`。

## 功能复测

| 套件 | 结果 |
|---|---|
| Task/Facade + 八 action | PASS：list/run/status/wait/follow_up/steer/cancel/resume；Facade hello/spawn/delegate/getByOperation/agentDigest |
| H1-03 controls/lost ACK | PASS：19/19 |
| stageSkill prompt | PASS：`childPromptContainsFixture=true`（脚本 `done` 字段检查的是另一条 stdout 标记，非本项断言） |
| 真实模型 | PASS：spawn succeeded / `H1_CHILD_OK`，modelRequests=1 |

## 代码验证

- `tsc --noEmit`：通过。
- subagents 全量：584/584 通过。

## 结论

冷启动和运行期性能回归均已修复；候选 `905308c` 的 packed 功能矩阵与性能门禁通过。H1 Exit 剩余项仍是功能缺口（H1-03 跨进程 crash/restart、H1-04 `inputs`、H1-06 Skill 相对资源），不再是性能阻塞。
