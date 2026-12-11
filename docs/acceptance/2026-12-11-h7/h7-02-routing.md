# H7-02 Natural-Language Routing Evaluation

## Fixtures

61 hand-authored fixtures:

- Chinese: 25
- English: 26
- Mixed: 10
- includes all 8 defaults, Chat/Translate, 3 custom directs, ambiguity, multi-turn, explicit use/pin, read-only/malicious/unknown, active/mis-route cases.

## Models

| Model | Passed | Tokens | Cost |
|---|---|---|---|
| `openai-codex/gpt-6-luna` | 61/61 | 37,284 | $0.00702 |
| `openai-codex/gpt-6.1-sol` | 61/61 | 34,465 | $0.11058 |

Total real calls: 122 one-turn routing runs.

Evidence: `h7-02/routing/<model>.json`.

## Router fix found by evaluation

Initial 57/61; four legitimate feature requests selected `chat`.

Fixed `autoWorkflowId`:

- Chinese `实现…功能` / `新增…功能`
- English `build … parser|cli|tool|service|feature`

Re-run: both models 61/61.

## Notes

- Selection recorded via new `jackice:workflow:selection:v1` event.
- Custom directs were selected through explicit `/workflow use`.
- Each run used an isolated agentDir/project; no production state.
- Real model output is one turn; selection is deterministic, but actual provider calls were executed.
