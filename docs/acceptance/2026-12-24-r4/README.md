# R4 Full Workflow Matrix — Implementation Progress

- Date: 2026-12-24
- Stage: R4
- Status: REVIEW_PENDING (engine matrix + runtime AgentPort + project-file/fanout negatives implemented; packed R4 matrix pending)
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

- pi-workflow full suite: 47/47 pass.
- typecheck: exit 0; build: exit 0.

## Implemented in this delta

- Host runtime `AgentPort` via public pi-subagents event contract for non-main agent stages (spec/plan/serial implementer/fanout, read/write access, exact attempt and agentDigest checks); host risk selection uses preauth maxRisk.
- Writing project-file execution test (inline save, integration verify, final review).
- Fanout duplicate/missing/invalid verifier coverage negatives with durable blocked state.
- Approval target/plan-task negatives and custom workflow/role tests.
- Engine repairOrBlock now blocks durably when no task-loop exists (fanout failure).

## Current R4 gaps (explicit)

- Packed R4 provider matrix for all 8 default workflows and Complex two-task serial SDD is still not built; current evidence is engine e2e with deterministic ports + R3 packed Simple.
- Real runtime managed workspace delegation for serial-sdd child implementer writes is not wired (engine creates worktree; host AgentPort write delegation lacks workspaceRef).
- Approval rejection/drift invalidation across mutated artifacts remains limited.
- Paid real model remains R6.
