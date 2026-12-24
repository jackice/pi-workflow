# R4 Full Workflow Matrix — Implementation Progress

- Date: 2026-12-24
- Stage: R4
- Status: READY (R4 P1/P2 findings closure; delta re-review pending)
- Commits: pi-workflow `c6d45fc0f6`; pi-subagents `36b68afc82`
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

- pi-workflow full suite: 58/58 pass (includes T08 complex, T09 variants, T10 readonly).
- packed R4 Investigation Complex: 7/7 checks true (`packed-investigation-result.json`, fanout + main report + origin unchanged + 3 child runs + readonly no workspace).
- packed R4 Feature Complex: 7/7 checks true (`packed-complex-result.json`): spec/plan approvals with bytes/digests, managed runtime workspace, two-task serial SDD Red/Green/review, integration, 5 reviews, origin clean, worktree child writes.
- packed R4 matrix: 9/9 cases pass (`probes/packed-matrix/result.json`): Feature/BugFix/Refactoring/Performance/Custom simple inline, Writing simple response + project-file, Review simple, Investigation simple.
- typecheck: exit 0; build: exit 0.
- pi-subagents full suite: 595/595 pass; tsc exit 0 (R4 workspace cwd fix 36b68afc82).

## Implemented in R4 findings closure delta

- Review/approval routing: spec/plan/document review failures return to their artifact producer, invalidate downstream artifacts/approvals/reviews, and never invoke writers before approvals; reject producer derived from artifact stageId/stage topology.
- Review contract: required coverage array, finding id/evidenceRefs, target-derived document/code validation, coverage validation, dual-pass same-target snapshot/attempt checks, structured report coverage/disposition retention instead of substring matching.
- Approval safety: approve/revalidate recompute content digest (post-approval mutation blocks APPROVAL_ARTIFACT_TAMPERED); reject/approved downstream invalidation.
- Fanout/partial: unresolved verifier items mark partial non-complete and block; refuted items excluded from confirmed retention; structured retention required.
- Regression binding: per-task check definition + input/test file digests + manifest snapshot; later-task changes to prior inputs invalidate and rerun Red/Green from earliest affected task.
- Host gating: workspace opens only for compiled effectiveStrategy serial-sdd (readonly Investigation opens none; custom simple serial opens one), selected risk clamped to max(definition minimum, selected), below-minimum risk reaches complex instead of degraded.
- Packed: 9-case matrix (Feature/BugFix/Refactoring/Performance/Custom simple inline, Writing response+project-file, Review simple, Investigation simple), Feature Complex 7/7, Investigation Complex 7/7 with readonly-no-workspace; environment metadata binds pi-subagents 36b68afc82 and current bundle hashes.
- Tests: 58/58; added T08 `tests/e2e/complex.test.ts`, T09 `tests/e2e/variants.test.ts`, T10 `tests/e2e/readonly.test.ts`.

## Current R4 gaps (explicit non-claims)

- Packed matrix covers all default workflows Simple, plus Feature Complex and Investigation Complex; standard/complex packed for Bug Fix/Refactoring/Performance/Writing project-file and Review complex dual-pass remain engine/host-tested rather than separately packed.
- Paid real model remains R6.
- Independent delta review artifact still pending.
