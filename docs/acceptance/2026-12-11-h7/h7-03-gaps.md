# H7-03 Independent Review Gaps

## Current state

- H7-01 preflight: PASS for the pre-H7-02 candidate.
- H7-02: PASS (scope) with real-model evidence, but the H7-02 manifest entry is still `NOT_RUN`.
- H7-03: not started.
- H7-04: `NOT_RUN`; production untouched.

## Gaps before an H7-03 candidate can be frozen

### 1. Candidate identity is stale

H7-01/preflight and H6-03 candidate hashes predate H7-02 code changes:

- workflow selection event
- `autoWorkflowId` feature routing fix
- `/workflow start` explicit `use` fix
- Dual-Pass complex-review state machine
- tests updated for dual-pass

A new final candidate pack and bundle/config digest must be produced.

### 2. H7-02 manifest is not closed

`docs/acceptance/2026-12-11-h7/expected-evidence.json` still marks H7-02 `NOT_RUN`. Candidate evidence is split across:

- `h7-02/smoke.json`
- `h7-02/feature-sdd/`
- `h7-02/bug-fix/`
- `h7-02/writing/`
- `h7-02/investigation/`
- `h7-02/routing/`
- `h7-02/chat-plan/`
- `h7-02/dual-pass/`

### 3. Scope residuals for independent review

Reviewers must decide whether these are acceptable:

- managed Writing workflow not re-run in H7-02 (H4 packed evidence exists)
- real dual-pass reviewers were direct model calls; managed review-stage executor did not spawn them
- H7-02 real-model fixtures are single-run, not repeated samples
- routing fixtures are self-authored, not externally human-labeled

### 4. Four review perspectives not yet performed

Required independent reviews:

1. spec/design
2. implementation
3. quality
4. acceptance/evidence integrity

No reviewer has yet signed the H7 candidate.

### 5. Candidate validator prerequisites

`validate --phase candidate` requires:

- H7-01 current evidence
- H7-02 real evidence
- H7-03 independent review persisted
- P0/P1 = 0
- frozen candidate package/config digest

None are currently assembled in one candidate manifest.

## Recommended order

1. Decide/record H7-02 scope residuals.
2. Rebuild final candidate packs; rerun tests, preflight, packed load/smoke.
3. Create H7-02 evidence manifest entries with current hashes.
4. Run four independent reviews; fix and rerun affected items.
5. Freeze candidate digest; persist review raw evidence.
6. Run `validate --phase candidate`.
7. Only then request H7-04 production authorization.
