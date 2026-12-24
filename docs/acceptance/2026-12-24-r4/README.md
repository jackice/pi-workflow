# R4 Full Workflow Matrix — Implementation Progress

- Date: 2026-12-24
- Stage: R4
- Status: READY (delta review pending after R4 findings fixes)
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

- pi-workflow full suite: 50/50 pass.
- packed R4 Investigation Complex: 6/6 checks true (`packed-investigation-result.json`, fanout + main report + origin unchanged + 3 child runs).
- packed R4 Feature Complex: 7/7 checks true (`packed-complex-result.json`): spec/plan approvals with bytes/digests, managed runtime workspace, two-task serial SDD Red/Green/review, integration, 5 reviews, origin clean, worktree child writes.
- typecheck: exit 0; build: exit 0.
- pi-subagents full suite: 595/595 pass; tsc exit 0 (R4 workspace cwd fix 36b68afc82).

## Implemented in R4 findings closure delta

- Engine: serial-sdd repair resume (red/green cursor), review agent roles carried to ReviewerPort, review output artifacts persisted, Main inputs included in prompt, report-type review FAIL recorded and delivered while code gates stay pass-required, artifact content digests + approval binding/reject, strict task plan schema/dependency validation, exact fanout results schema/coverage/budget/global IDs, retained confirmed finding IDs in report, prior task green revalidation at G5, document review not_applicable support.
- Host: runtime AgentPort explicit access, reviewer role/target artifact bytes, `/workflow risk`, `/workflow target`, `/workflow reject`, approve displays target bytes/digest, managed runtime workspace open + workspaceRef for serial-sdd write delegation, inline write guard restricted to inline strategy, preauth risk ceiling separated from selected risk.
- pi-subagents: delegated workspaceRef now sets child cwd to workspace canonical root.
- Packed: Feature Complex two-task serial-SDD with real runtime workspace + child agent writes + approvals + 5 reviews completed; Investigation Complex fanout with 3 child runs completed.
- Tests: 50/50 workflow tests; covered review FAIL delivery, document not_applicable, malformed artifacts, dependency errors, report retention, approval reject, fanout negatives, writing project-file, all 8 default variants (engine + deterministic ports), custom role/workflow.

## Current R4 gaps (explicit non-claims)

- Packed provider matrix for Bug Fix/Refactoring/Performance/Writing/Review and all risk variants is not yet built; packed evidence covers Feature Simple (R3), Feature Complex two-task serial SDD, Investigation Complex fanout.
- Approval artifact mutation after approval is revalidated by digest but no dedicated negative test yet.
- Host custom write-role and project-file target packed tests remain R5 coverage.
- Paid real model remains R6.
