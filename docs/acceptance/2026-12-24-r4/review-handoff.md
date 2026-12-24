# R4 Review Handoff

**Goal**: review R4 engine/workflow matrix progress against plan §12 R4, T08/T09/T10 and A22/A24/A36.
**Scope**: `src/workflow/engine.ts`, `src/workflow/host.ts`, `tests/e2e/workflows.test.ts`, `tests/e2e/simple.test.ts`, R4 evidence.
**Plan**: dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md §12 R4.
**Implementation summary**: generic stage dispatcher (agent/approval/task-loop/verify/review/fanout/complete), serial-sdd with plan tasks + per-task checks + git worktree, approvals, readonly/writing/review/investigation matrix, custom workflow test; host approve command.
**Evidence**: workflow-tests.txt 47/47, typecheck/build + .exit, packed-investigation-run.txt + result (5/5), raw probes artifact hashes in summary.
**Explicit gaps**: serial-sdd runtime managed workspace write delegation not wired; packed provider matrix for all variants/Complex not built (only Simple + Investigation Complex packed); approval drift invalidation limited; real model R6.
