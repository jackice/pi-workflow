# H7-02 Bug Fix Real-Model Fixture

## Setup

- packed workflow/subagents/gate
- explicit `/workflow use bug-fix`
- `/workflow start fix the broken add function`
- child implementer/reviewer: `openai-codex/gpt-6-luna`
- parent host: faux tool loop

## Result

- playbook: `bug-fix-standard`
- status: completed
- task: task-a
- nested real-model requests: 10
- input: 9,968
- output: 399

Evidence: `h7-02/bug-fix/result.json`, `bug-fix-simple.jsonl`.

## Note

`/workflow start` previously ignored an explicit `/workflow use <managed>` selection and always used the default feature playbook. Fixed so start consumes the explicit selection once.
