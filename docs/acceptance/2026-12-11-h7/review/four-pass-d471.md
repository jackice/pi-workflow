# H7-03 Four-Pass Review — Candidate d471f5e

Verdict: **NOT_READY** (3 NOT_READY, 1 READY; no confirmed P0)

- Spec/acceptance: NOT_READY
- Code/implementation: NOT_READY
- Evidence integrity: READY (no P0/P1; P2/P3 only)
- Safety/security: NOT_READY

## P1 findings

### Spec/acceptance

1. **A30 PASS uses old H6 candidate package evidence** — `candidate/denominator/A30.json` points to `2026-12-11-h6/h6-03/result.json` (workflow gitHead `c5ac1511…`, sha256 `81627aad…`), not candidate `d471f5e` (`627f3755…`). Similar old-stage wrappers exist for A25/A26/A33–A36/V01–V23.
2. **A23 PASS does not cover required repair/scope-invalidation scenario** — only `h7-02/d2-bug/result.json` simple bug-fix; no fail→repair→fresh review, scope expansion, or stale-evidence invalidation.
3. **A24 PASS only covers Writing + Investigation** — missing Refactoring/Performance/Review/Direct and risk-variant/negative-routing fixtures required by plan A24.
4. **A27 SLO missing H0 0.2.2 runtime baseline and independent Task P95/RSS regression** — 20 cold-start pairs only time in-process `WorkflowRegistryV2.select`; no H0 stable release baseline, CPU/provider usage, or independent Task P95/RSS; long-check covers only one 305s writing check.
5. **Validator fail-open for HC01–HC08/HC10** — `CANDIDATE_REQUIRED` requires them, but `enforced` regex only includes `HC09`; binding/positive validation skipped.
6. **Validator does not verify sourceEvidence candidate binding or nested checks** — A30 wrapper declares d471 while source is old package; `sourcePositive` only inspects top-level flags and ignores nested `checks:false`.

### Code/implementation

1. **Dual-pass evidence false PASS** — `probes/h7-02-dual-pass.mjs` only checks presence of `"verdict":`, not expected verdict; `dual-pass/result.json` has primary fail + independent fail yet `allPassed:true`. Validator accepts it.
2. **HC01–HC08/HC10 denominator uses unrelated H7-02 evidence** — all mapped to `d2-feature/d2-bug/abnormal/long-check/host-conflict`; H0 product status still NOT_RUN for HC01/04/06/10. This is a denominator/evidence coverage mismatch.
3. **Release validator fail-open** — HC binding gap (above) and `sourcePositive` returns true for unmarked JSON, ignores `pass:false`/`errors`/`blockers`.
4. **A27 idle 0/0/0 measurement structurally zero** — probe never loads host/runtime; wraps fetch/timers only after benchmark; active-handle worker count cannot see worker_threads.

### Safety/security

1. **Coding/SDD does not block parent native write/edit/bash after scope approval** — `host.ts` guarded only plan/writing/waiting_approval/ready; parent can write outside workspace or tamper with approvals/drafts/check-evidence JSON. H7 probes use `--tools workflow` and do not cover this.
2. **Managed check releases protection when cleanup/release unknown and lacks pre-spawn durable intent** — `managed-check.ts` spawns before persist; even cleanup unknown it releases claim/lease; claim release failure still releases lease.
3. **SDD reviewer freshness/schema self-reported; rejection writes cleanup confirmed; reviewer read-only tools not verified** — `sdd-host.ts` hardcodes fresh/reused/schemaDigest, fixed cleanup confirmed in rejection path, no effective read-only tool verification.
4. **Recover-release paths not wired into product** — `recoverManagedCheckLease` and `recoverWorkspaceClaim` have no production callers; `restoreRun` does not reconcile runtime; reloaded SDD blocks and cannot resume; active lease/claim can remain stuck.

## P2 highlights

- Dual/host fixtures with `workflowLoaded:false` or source-host injection; host-conflict is source fixture, not packed bundle.
- A27 default Chat token only measures workflow section, not tool schema/route; payload not hash-bound in a27-slo.
- Host review records role/verdict/digest but does not verify model distinctness or full report schema; `schemaValid:true` written directly.
- Validator only hashes files; does not re-hash disk tarballs/bundles against environment identity.
- ReviewSummary requires ≥4 reviewers but not spec/design/implementation/quality roles.

## Verified

- Candidate tarball/bundle/subagents/gate hashes match d471f5e.
- H7-01 binding covers all preflight files; manifest hashes match disk.
- H7-02 16 evidence files all bound d471f5e; routing 64/64 x2; managed writing/investigation, abnormal, dual/conflict, host dual/conflict, long-check (305023ms, usage recorded), A27 samples present.
- preflight validator `ok=true`; candidate validator only H7-03/A32/V24 NOT_RUN.
