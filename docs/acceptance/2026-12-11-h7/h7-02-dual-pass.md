# H7-02 Dual-Pass Review

## Host orchestration

`ReadOnlyDrafts` now requires two distinct passing reviewers for complex drafts:

- first pass returns `draft` with `DUAL_PASS_REVIEW_REQUIRED`
- second independent pass returns `reviewed`
- any `fail` blocks
- self-review remains rejected
- approval requires dual-pass completion

Unit evidence: `tests/unit/readonly-artifacts.test.ts`, `tests/unit/host.test.ts`.

## Real-model reviewers

Same frozen artifact SHA-256:

- primary: `openai-codex/gpt-6-luna`
- independent: `openai-codex/gpt-6.1-sol`

Both independently returned `fail` with high-severity findings on unsafe migration and rollback. Distinct models, same artifact digest.

Evidence: `h7-02/dual-pass/result.json`, `primary.json`, `independent.json`.

## Status

Host state machine + real-model dual-pass reviewers: PASS (scope). The real reviewers were not spawned by a managed review-stage executor; they reviewed the same frozen artifact directly, while the host state machine was verified separately.
