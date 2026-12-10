# H1-06 stageSkill packed prompt 断言（2026-12-10）

| 项 | 值 |
|---|---|
| 候选 | `7707381215d03a13243c7712f01b950e15be79aa` |
| 场景 | RPC packed Facade delegate，`oracle` + `stageSkill {id: workflow-tdd, contentDigest}` |
| 结果 | PASS：child 的 system prompt 包含冻结的 `STAGE_SKILL_FIXTURE` |
| 证据 | `result.json`、`run/child-prompts.jsonl`、`run/events.jsonl`、`scripts/` |

断言：`result.json.childPromptContainsFixture = true`；`childPromptLines=4`。证明 stageSkill 正文从 Facade 校验/冻结进入实际子会话 system prompt，而不是只在内存传递。
