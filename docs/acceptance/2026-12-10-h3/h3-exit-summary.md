# H3 Exit Summary (draft)

## Task status

| Task | Status | Evidence |
|---|---|---|
| H3-01 | PASS (scope) | managed-check/result.json |
| H3-02 | PASS (scope) | h3-02-model/result.json |
| H3-03 | PASS (scope) | h3-03-packed-sdd/result.json, a22-blocked-result.json |
| H3-04 | PASS (scope) | h3-04/result.json |

## Verified

- Gate lease -> workspace claim -> spawn; reverse release; crash recoverRelease.
- Real Task read/background with managed workspaceRef; claims released; parent tree unchanged.
- Packed Complex SDD feature-simple and complex-two-task completed; A22 hold produced SDD_GATE_BUSY.
- Finalize retain/owner close/cancel cleanup; duplicate finalize no-op.

## Tests

- pi-workflow: 200/200
- pi-subagents: 583/583 (prior H3-02 run)

## H3 Exit gaps

- A22 blocked run and completed run use separate fixture instances; no single run "busy -> release -> complete" sequence.
- A06-A09/HC06 packed capability matrix not collected in one H3 evidence set.
- A12/A22/A23 mapping not consolidated; A23 predecessor rebuild is unit-only.
- H2 Inline packed regression not rerun after H3 changes.
- Finalize probe uses a synthetic delivery report, not the actual Complex SDD output.
- Fixed since review: default managedCheck uses GateClient; check evidence persisted before claim release; packed SDD evidence regenerated; H2 Inline packed rerun.
- Fixed all eight review P1s: GateClient managedCheck, durable check evidence before claim release, `workspace.recoverClaim`, packed identity/transcripts, H2 Inline packed rerun, finalize wired to SDD completion, red/green checks in review package, crash-safe finalize receipt. H3 Exit review rerun pending. Packed evidence separated into `completed/result.json` and `a22/result.json` with candidateHead/transcript hashes; final review merges all package bodies.

## Verdict

Independent review verdict: **NOT_READY**, no P0, eight P1 blockers. H3 task scopes are implemented but Exit is blocked; see `review/h3-exit-review.md`.
