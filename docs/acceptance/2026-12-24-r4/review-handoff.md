# R4 Review Handoff

**Goal**: review R4 engine/workflow matrix progress against plan §12 R4, T08/T09/T10 and A22/A24/A36.
**Scope**: `src/workflow/engine.ts`, `src/workflow/host.ts`, `tests/e2e/workflows.test.ts`, `tests/e2e/simple.test.ts`, R4 evidence.
**Plan**: dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md §12 R4.
**Implementation summary**: generic stage dispatcher (agent/approval/task-loop/verify/review/fanout/complete), serial-sdd with plan tasks + per-task checks + git worktree, approvals, readonly/writing/review/investigation matrix, custom workflow test; host approve command.
**Evidence**: workflow-tests.txt 47/47, typecheck.txt + .exit, build.txt + .exit.
**Explicit gaps**: host runtime AgentPort wire implemented but managed workspace write delegation for serial-sdd not yet wired; no packed R4 provider matrix for all variants/Complex; approval drift invalidation limited; real model R6.
