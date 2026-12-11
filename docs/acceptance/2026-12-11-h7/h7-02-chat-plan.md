# H7-02 Chat / Override / Use / Pin / Plan Real Host

## Fixture

- model: `openai-codex/gpt-6-luna`
- packed workflow + subagents + gate
- custom `chat` direct override with `CUSTOM_CHAT_OVERRIDE`
- sequential host prompts:
  1. default Chat
  2. `/workflow use translate` + translation prompt
  3. `/workflow pin translate` + translation prompt
  4. `/workflow plan-on` + analysis prompt
  5. override Chat prompt

## Result

| Check | Result |
|---|---|
| default Chat creates no run | PASS |
| explicit translate selected | PASS |
| pinned translate selected | PASS |
| Plan injects read-only system prompt | PASS |
| Plan creates no run | PASS |
| custom Chat override injected | PASS |
| no workflow runs created | PASS |

Selections observed: `chat, chat, translate, translate, chat`.

Evidence: `h7-02/chat-plan/result.json`, `stdout.txt`.

## Dual-Pass Review

Not executed: the current host has review-stage YAML/requirements but no executable Dual-Pass orchestration path for a managed review run. It cannot be claimed from two direct model calls.
