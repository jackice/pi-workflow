# R4 Full Workflow Matrix — Implementation Progress

- Date: 2026-12-24
- Stage: R4
- Status: REVIEW_PENDING (engine matrix implemented; packed Complex/project-file boundary pending)
- Handoff: `review-handoff.md`

## Implemented

- Generic v3 Engine stage handling:
  - non-main agent stages via injectable AgentPort (read/write stages, artifact validation);
  - approval stages with explicit `approve(stageId)` and target digest binding;
  - serial-sdd task-loop with plan tasks, per-task checkIds, task cursor, per-task Red/Green/review, managed git worktree (`originRoot` untouched), final integration verify/final review;
  - readonly workflows, fanout collect + verifier coverage validation, writing response variants, review dual-pass;
  - G5 conditional requirements (task-loop vs readonly), final review snapshot binding, finalize lock, repair/budget handling.
- Host: `/workflow approve <stageId>` command added; existing Plan/off submit guard and preauthorized G0 preserved.
- Tests (`tests/e2e/workflows.test.ts`):
  - Complex Feature two-task serial SDD with spec/plan review+approval, worktree isolation, 2 task Red/Green/review, integration, final review;
  - Investigation simple/standard/fanout Complex and Review simple/standard/dual-pass;
  - Writing response simple/standard/complex;
  - Bug-fix/refactoring/performance simple/standard/complex;
  - Approval blocking/wrong-stage negative;
  - Custom workflow + custom role executor change with no engine changes.

## Verification

- pi-workflow full suite: 44/44 pass.
- typecheck: exit 0; build: exit 0.

## Current R4 gaps (explicit)

- Runtime/host AgentPort wiring for real child stages (spec/plan/serial implementer/fanout) and managed workspace delegation is not yet connected in packed Pi.
- Packed R4 provider/fixture matrix for all 8 defaults and Complex two-task does not yet exist; current R4 evidence is engine/unit/e2e with deterministic ports.
- Writing project-file branch (`when: project-output`) is compiled/tested in R1 but not yet executed in R4 engine/host tests.
- Approval rejection/drift invalidation and fanout conflict/missing coverage negatives need expansion.
- Paid real model remains R6.
