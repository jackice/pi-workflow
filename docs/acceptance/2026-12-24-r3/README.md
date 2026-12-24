# R3 First Complete Engineering Chain — Acceptance Summary

- Date: 2026-12-24
- Stage: R3
- Commit: `8376c1afc1af84bb7bc6b46d87efa9e11b21e413` (fixes; original R3 `9851c1886b`)
- Status: READY (delta review pending)
- Status: FIXES_APPLIED — delta review pending
- Handoff: `review-handoff.md`

## Implemented

- Durable v3 engine (`src/workflow/engine.ts`): run journal + checkpoint, stage cursor, G0 scope preauthorization, task-loop Red/Green, fresh reviewer port, integration verify, G3/G4/G5 checks, finalizing/completed, bounded repair, blocked on failure.
- Reused real check runner/report (`check.ts`, `check-runner.ts`, `check-report.ts`), git baseline/scope (`scope.ts`), review schema (`review-schema.ts`), durable journal (`journal.ts`).
- Host managed integration (`src/workflow/host.ts`): preauthorized simple scope, managed stage prompt injection, workflow submit tool for requirements/red/green, write guard only active inline task-loop, plan/off guard preserved, default runtime reviewer through public subagents event contract.
- Tests: `tests/e2e/simple.test.ts` (T07) covering real Red/Green, G3/G4/G5, repair failure, missing check/review negatives, host preauth flow; `scripts/r3-packed-simple-probe.mjs` + `probes/r3-packed-driver.mjs` packed natural-language Simple with real native write, real checks, real pi-subagents reviewer calls, 2 fresh reviews, completed run.

## Verification

- pi-workflow full suite: 37/37 pass.
- pi-workflow typecheck: exit 0.
- pi-workflow build: pass.
- packed R3 simple probe: 9/9 checks true (recorded environment: workflow bundle sha256, subagents commit 906c45d059, subagents bundle sha256) (workflowToolCalled, nativeWriteCalled, calcFixed, testWritten, runCompleted, redEvidence, greenEvidence, integrationEvidence, reviewsRecorded).

## Remaining R3 boundaries

- Plan command goal currently fail-closed `PLAN_UNAVAILABLE`; Plan on guard blocks writes. Full read-only child Plan execution remains follow-up.
- Serial SDD/workspace/multi-task/complex workflow is R4.
- Fresh review currently trusts port freshness boolean; reviewer package digest binding and runtime attempt digest enforcement need tightening before R4/R6.
- Paid real-model provider is R6; packed probe uses deterministic faux provider.
