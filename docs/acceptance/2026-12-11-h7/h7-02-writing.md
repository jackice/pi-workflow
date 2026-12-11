# H7-02 Writing Real-Model Fixture

## Fixture

- writer: `openai-codex/gpt-6-luna`
- independent reviewer: `openai-codex/gpt-6.1-sol`
- isolated agentDir, no tools, no production files
- writer prompt: 120–180 word Markdown section on offline recovery
- reviewer prompt: JSON verdict/summary/findings

## Result

| Check | Result |
|---|---|
| writer produced text | PASS (1051 chars) |
| writer stopped normally | PASS |
| reviewer stopped normally | PASS |
| reviewer returned JSON verdict | PASS (`pass`) |

Usage:

- writer: 648 tokens, $0.000134
- reviewer: 758 tokens, $0.00258

Evidence: `h7-02/writing/result.json`, per-model JSON.

## Scope note

This is a real-model writing content + independent review fixture. The managed non-Git Writing workflow path was previously packed in H4; this run does not re-execute that workflow. If H7-02 requires managed Writing specifically, that remains open.
