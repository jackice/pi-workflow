# H7-02 Feature Real-Model SDD

## Fixture

- packed workflow + subagents + approval gate
- parent host: faux tool loop
- child implementer/reviewer: `openai-codex/gpt-6-luna`
- A22 hold disabled for this run

## Results

| Fixture | Status | Tasks | Nested model requests | Input | Output |
|---|---|---|---|---|---|
| feature-simple | completed | task-a | 11 | 9,519 | 450 |
| complex-two-task | completed | task-a, task-b | 21 | 27,280 | 1,139 |

Evidence: `h7-02/feature-sdd/result.json` and JSONL transcripts.

## Notes

- Real child model/provider appears in transcripts.
- Parent host usage is faux (cost 0); child cost is not reported by the provider adapter, tokens are recorded from task results.
- No production switch or publish.
