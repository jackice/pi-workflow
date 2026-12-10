# H1 冻结候选 packed 复测（2026-12-10）

## 冻结身份

| 项 | 值 |
|---|---|
| H1 candidate | `4484ac1d0826a3e1fdcfcf9c03f55c4ad0c88ada` |
| 冻结时间 | 2026-12-10T03:33:25Z |
| 包含 H1-06 | `7707381` 是祖先 |
| 基线 | `d992029` |

## packed 结果

| 套件 | 结果 | 证据 |
|---|---|---|
| Task/Facade + 八 action | PASS：Task list/run、Facade hello/owner/spawn/wait/background、delegate/getByOperation/agentDigest；八 action 全执行，resume 返回新 attempt | `actions/result.json` |
| H1-03 controls / lost ACK | PASS：19/19 checks | `controls/result.json` |
| stageSkill prompt | PASS：子会话 prompt 含 `STAGE_SKILL_FIXTURE` | `stage/result.json` |
| 真实模型 | PASS：`openai-codex/gpt-6-luna`，spawn succeeded / `H1_CHILD_OK`，modelRequests=1 | `real/result.json` |
| 性能 | **FAIL**：p50/p95 回归超过 10% | `perf/result.json` |

## 性能（冻结候选）

| 运行 | 候选 p50/p95 | 基线 p50/p95 | 回归 |
|---|---|---|---|
| 第 1 次 | 850 / 867 ms | 647 / 657 ms | p50 +31.4%，p95 +32.0% |
| 第 2 次（result.json） | 864 / 880 ms | 643 / 662 ms | p50 +34.4%，p95 +32.9% |

两次均明显超过 H1-05 的 `<=10%` 性能目标。功能套件通过，但 **H1 Exit 仍不能 PASS**，需定位冻结候选相对 0.1.2 的 cold start 回归（0.3.7 UI/控制层启动成本）后再复测。

## 结论

- 冻结候选的 packed 功能矩阵通过：Task/Facade/八 action/controls/stageSkill/真实模型。
- 性能是当前唯一明确阻断：p95 回归 ~33%，不是噪声级偏差。
- 之前记录的其他缺口（H1-03 跨进程 crash/restart、H1-04 `inputs`、H1-06 Skill 相对资源）仍未关闭。
