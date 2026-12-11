# H7-03 Four-Pass Review Findings — NOT_READY

Candidate: workflow `ce181cf`, bundle `c73fa81…2670`; subagents `b784955`, bundle `ccb276fd…f349`.

## Blocking

### P0 — candidate built from dirty worktree

`jackice:workflow:selection:v1` exists only in the worktree, not in `ce181cf`. Candidate tarball contains it; recorded gitHead does not. H7-02 routing/chat-plan evidence depends on this event.

Fix: commit the emit, rebuild candidate, refresh all hashes, rerun evidence on the frozen pack.

### P1 — H7-02 managed fixtures predate the candidate

Feature/Bug Fix were run on older bundles (`60712dc8…`, `48619ff6…`) and older heads. Routing/chat-plan/writing/investigation/dual-pass have no candidate bundle binding.

Fix: rerun all H7-02 fixtures from extracted frozen tarballs; record runtime bundle and tarball hashes.

### P1 — Writing/Investigation bypass managed workflows

Both probes use `--no-extensions`; no Writing/Investigation workflow run exists. Docs disclose Writing but not Investigation.

Fix: run managed Writing and Investigation workflows with real models, or mark those dimensions NOT_RUN.

### P1 — Dual-Pass real reviewers never enter host

Two plain `pi` sessions review the same artifact; `ReadOnlyDrafts`/host state is only unit-tested. Both reviewers returned the same verdict; the “primary misses P1, independent finds” scenario is unexercised. Independence relies on caller-supplied reviewer strings.

Fix: drive host `review_artifact` with real reviewer outputs and distinct sessions/identities; cover primary-miss/independent-catch.

### P1 — Routing coverage/metadata incomplete

Fixtures lack write permission, expected gate, unacceptable outcomes, max turns. No genuine multi-turn, pin, active-run, or malicious-tool-output fixture. The set is in-sample, not a frozen holdout.

Fix: extend fixtures/metadata and runner assertions, or narrow the claim to the cases actually run.

### P1 — Routing runner git init is dead code

`require()` in ESM throws inside try/catch; routing ran outside a Git workspace.

Fix: use `process.getBuiltinModule` or import.

## P2

- preflight self-hash stale.
- architecture check predates H7 source changes.
- investigation usage omits first model turn; cost is local estimate.
- chat-plan logs mix runs; override active during “default Chat”.
- dual-pass `sameArtifact` check is tautological.

## Verdict

NOT_READY. H7-03 cannot freeze the candidate or run the candidate validator until P0/P1 are fixed and affected evidence is regenerated.
