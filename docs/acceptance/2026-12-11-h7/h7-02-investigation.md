# H7-02 Investigation Real-Model Fixture

## Setup

- model: `openai-codex/gpt-6-luna`
- tools: `read,grep,find,ls` only
- isolated project with controlled `add` defect
- prompt: read-only root-cause investigation, no file changes

## Result

| Check | Result |
|---|---|
| model stopped normally | PASS |
| produced investigation | PASS |
| only read-only tools used | PASS (`read` ×3) |
| fixture files unchanged | PASS |
| cited `src/calc.js` | PASS |

Root cause reported: `add` is implemented as `(a, b) => a - b` and returns `-1` instead of `5`.

Usage: 1,407 tokens, $0.00008774.

Evidence: `h7-02/investigation/result.json`, `stdout.txt`.
