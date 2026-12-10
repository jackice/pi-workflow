# H1-05 真实模型 packed smoke（2026-12-10）

| 项 | 值 |
|---|---|
| 候选 | `7707381215d03a13243c7712f01b950e15be79aa` |
| 模型 | `openai-codex/gpt-6-luna` |
| 场景 | packed Facade RPC：hello → delegate → owner.open → spawn → wait → background wait |
| 结果 | hello/delegate/spawn/wait 全 PASS；spawn 终态 `succeeded`，输出 `H1_CHILD_OK` |
| 用量 | `modelRequests=1`，input 703，output 8 |
| 证据 | `result.json`、`run/events.jsonl`、`run/stdout.txt`、`scripts/h1-real.mjs` |

临时 agentDir 中的 auth/models 配置在运行后已删除；证据不含凭据。
