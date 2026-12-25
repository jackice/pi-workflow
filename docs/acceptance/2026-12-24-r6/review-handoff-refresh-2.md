# R6 Candidate Re-review Handoff (T20 refresh 2)

**Goal**: independent read-only T20 review of refreshed R6 candidate after P2 fix, T19 budget/fixture fixes and fresh feature-complex PASS. Verify whether previous P1/P2 are resolved and whether candidate can be READY.

**Source**: pi-workflow `feb2f71b75fd1f63616d9568287c334516e76203` on `v3-refactor`.
- `ef37d03d8c` — P2 fix: consume single-use `pendingUse` when Plan or activeRun wins; Plan + activeRun leak regression tests.
- `50b5388e22` — T19 harness: per-request hard budget cap; complex scenario prompt fixed to exact two-task `t1`/`t2` plan.
- `feb2f71b75` — T19 harness: preserve full failure scene (project/agentDir/worktree/sessions/run state) on failure.
- Dependencies unchanged: pi-subagents `cfe387674145e2aa672d41c00363796e35475a12`, pi-approval-gate `bb4af819f42e4bc11cdc6d7687595b90a377e900`.
- Rebuilt pack: `docs/acceptance/2026-12-24-r6/candidate/bundle-index.js` SHA-256 `fa8bc87ff2c71089ce4cb14c6a74d7f14f769c3ed95872619f8e458acf66ea38`; tarball `candidate/jackice-pi-workflow-3.0.0.tgz` SHA-256 `6fd8a70184fe4248e2869a20cbe8e2db7364817840b2e19c4a0304c1b04a0120`.

**Scope**:
- `src/workflow/host.ts`, `tests/e2e/guard.test.ts`, `tests/e2e/integrations.test.ts` (P2 fix + 2 new regressions).
- `scripts/r6-real-model.mjs` (harness budget hard cap + failure preservation + complex fixture prompt).
- `docs/acceptance/2026-12-24-r6/{preflight.json,candidate.json,model-authorization.md,probes/*}`.
- Out of scope: production install/push/publish; production remains rolled back to `pi-workflow@0.2.0`.

**Plan basis**: `dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md` R6/T20 and §13.3. Previous review: `docs/acceptance/2026-12-24-r6/review/r6-review-refresh.json` (NOT_READY, P1 feature-complex rerun; P2 pendingUse leak).

**Resolution of previous findings**:
- P2 pendingUse leak fixed in `ef37d03d8c`; tests in `guard.test.ts` and `integrations.test.ts` RED then GREEN; full suite 85/85 PASS.
- P1 feature-complex: scenario fixture prompt root cause fixed (`probes/feature-complex-root-cause.md`); `scripts/r6-real-model.mjs` now hard-caps per request and preserves failure scene. Final retry PASSED on bundle `fa8bc87f` / source `feb2f71b75`: 56/100 assistant messages, completed, 2 approvals, 2 task bindings, 7 check records, 5 reviews; `t19-real-model.json` all 9 cases PASS (feature-complex fresh; other 8 cases merged with `priorReport` provenance).
- Budget history: prior failed rerun 123; subsequent retries 46 (network ENETUNREACH), 67 (reviewer verdict fail), 56 (PASS). Each post-fix invocation hard-capped at 100; cumulative retries 46+67+56=169 over separate invocations.

**Verification evidence**:
- `probes/npm-test.txt` 85/85; `typecheck.txt` PASS; `build.txt` PASS; `packed-check.json` PASS.
- `probes/T03.txt`, `T04.txt`, `T13.txt`, `t17-validator.json` 28/28, `t18-install-drill.json` all checks PASS.
- `t19-real-model.json`: all 9 passed; feature-complex fresh on candidate bundle; priorReport chain recorded.
- `preflight` validator: `ok=true`; `candidate` validator only blocks on T20 pending this review (`T20 is NOT_READY`).
- Known residual note: `parsePlanTasks` still accepts a plan task containing only integration-phase checkIds (invalid for red/green task loop); fixture now prevents the planner from generating it, but engine-side validation was not changed to avoid another product bundle rebuild. Please classify as blocking P1 or non-blocking follow-up.
- T16 clean-clone/UI/perf/long evidence predates these small changes; T17/T18/local/packed evidence fresh.

**Requested verdict**: READY/NOT_READY with P0/P1/P2 findings and evidence; do not modify files. Return JSON with `verdict`, `p0`, `p1`, `reviewer`, `sourceCommit`, `summary`, `findings`, `nonBlockingNotes`.
