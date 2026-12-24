# R4 Review Handoff

**Goal**: review R4 engine/workflow matrix against plan §12 R4, T08/T09/T10 and A22/A24/A36.
**Scope**: `src/workflow/engine.ts`, `src/workflow/host.ts`, `src/workflow/review-schema.ts`, `tests/e2e/complex.test.ts` (T08), `tests/e2e/variants.test.ts` (T09), `tests/e2e/readonly.test.ts` (T10), `tests/e2e/simple.test.ts`, `tests/e2e/workflows.test.ts`, R4 evidence.
**Plan**: dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md §12 R4.
**Implementation summary**: generic stage dispatcher (agent/approval/task-loop/verify/review/fanout/complete), serial-sdd with plan tasks + per-task checks + git worktree + regression bindings, persisted approval digests + artifact tamper revalidation, producer-routed review failures, structured review/retention/fanout gates, host compiled-strategy workspace gating + risk clamp + durable workspace intent/cleanup_pending, writing/investigation/review matrix, custom workflows.
**Evidence**: workflow-tests.txt 59/59 (exit 0), typecheck/build exit 0, packed-investigation 7/7 (incl. readonlyNoWorkspace), packed-complex 7/7, packed-matrix 12/12, packed-variants 16/16; probes record piWorkflowCommit 116c12d2f3, subagentsCommit 36b68afc82, bundle SHA dc26f3f9...; raw probe results/states/logs and 96 manifest hashes.
**Review**: independent delta re-review verdict READY (no P0/P1/P2); recorded at `review/r4-delta-review.md`.
**Explicit gaps**: paid real model R6; R5 workspace close/retain receipts and cleanup_pending reconciliation; packed probes use deterministic faux providers, not real models.
