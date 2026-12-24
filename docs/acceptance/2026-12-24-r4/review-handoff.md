# R4 Review Handoff

**Goal**: review R4 engine/workflow matrix progress against plan §12 R4, T08/T09/T10 and A22/A24/A36.
**Scope**: `src/workflow/engine.ts`, `src/workflow/host.ts`, `tests/e2e/workflows.test.ts`, `tests/e2e/simple.test.ts`, R4 evidence.
**Plan**: dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md §12 R4.
**Implementation summary**: generic stage dispatcher (agent/approval/task-loop/verify/review/fanout/complete), serial-sdd with plan tasks + per-task checks + git worktree, approvals, readonly/writing/review/investigation matrix, custom workflow test; host approve command.
**Evidence**: workflow-tests.txt 50/50, typecheck/build + .exit, packed-investigation (6/6), packed-complex (7/7), raw probe results/states/logs hashed.
**Explicit gaps**: packed provider matrix for remaining workflows/risk variants not built (Feature Simple/Complex + Investigation Complex packed); approval-mutation dedicated test pending; host custom write-role/project-file packed pending; real model R6.
