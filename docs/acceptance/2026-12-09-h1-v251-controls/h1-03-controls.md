# H1-03 packed 控制与丢 ACK 负测（2026-12-10）

| 项 | 值 |
|---|---|
| 候选 | `7707381215d03a13243c7712f01b950e15be79aa` |
| 场景 | packed Facade RPC；真实 detached/inline 子执行；delayed child 用于 cancel/steer |
| 结果 | 19/19 checks PASS，`allPassed=true` |
| 证据 | `result.json`、`run/events.jsonl`、`scripts/` |

## 检查项

| 检查 | 结果 |
|---|---|
| cancel delivered | PASS |
| 同 commandId cancel 重放同回执 | PASS |
| cancel 后 wait 为 cancelled | PASS |
| inspect 精确 attempt | PASS |
| steer delivered | PASS |
| 同 commandId steer 重放同状态 | PASS |
| background cancel + wait | PASS |
| confirmCleanup → confirmed | PASS |
| resume 新 attempt | PASS |
| 旧 attempt 历史 inspect | PASS |
| 新 attempt inspect | PASS |
| reuse 创建新 run | PASS |
| followUp 新 attempt | PASS |
| 同 callId spawn 丢 ACK 重放原 runId，不二次派发 | PASS |
| stale epoch 拒绝 | PASS |
| 缺 controllerToken 的 mutation 拒绝 | PASS |
| reattach 已附加/不可重派拒绝 | PASS |
| 取消 run cleanup confirmed | PASS |
| owner.release + owner.close | PASS |

说明：reattach 的拒绝码为 `REATTACH_FAILED`/`ALREADY_ATTACHED`；两者都表示未创建第二控制权。丢 ACK 以同 callId 重放验证，返回同一 run/attempt。
