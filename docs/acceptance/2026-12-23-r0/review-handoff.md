# R0 Independent Review Handoff (2026-12-23)

## Review Goal

Verify R0 baseline & feasibility exit conditions for v3.0: environment/four core packages/Pi public API/consumer/config/Role/Skill inventory; production active/unknown state including quarantine; old evidence gaps separated from dirty/current tree; frozen schema/Role/Pi adapter/events/performance/test-list; real RED regression first; clean clone baseline honestly reproduced; actual host feasibility for trust/request provenance/idle guard/settle/Plan/Gate lease/Runtime transport & discovery; no fabricated PASS or R1 claims.

## Scope

- Plan: `dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md` (§12 R0, §13.1 T01–T20, §13.3, §11.1, §14, Appendix A)
- Evidence root: `docs/acceptance/2026-12-23-r0/`
- Frozen docs: `contract-freeze.md`, `schema-freeze.md`, `role-freeze.md`, `test-plan.md`, `README.md`, `inventory.json`, `summary.json`
- Probes: `probes/host/` (16/16), `probes/gate-lease/` (7/7), `probes/runtime/` (8/8 with admission negatives), `probes/trust/` (4/4 trust + rpc/extension provenance)
- Baseline: `baseline-tests.txt`, `baseline-tsc.txt`, `old-baseline-validator.json`, `clean-clone-*`, `red-schema-test.txt`
- Code: `scripts/r0-inventory.mjs`, `scripts/r0-runtime-probe.mjs`, `scripts/r0-trust-probe.mjs`, `probes/r0-runtime-driver.mjs`, `probes/r0-trust-driver.mjs`, `tests/r0/v3-schema-red.test.ts`, `tests/unit/annotate-e2e.test.ts`
- Out of scope: R1–R7 implementation; production install/publish/cleanup; paid models.

## Implementation Summary

- Captured Pi 1.9.1 (158 exports), four core packages (`pi-workflow`, `pi-subagents`, `pi-approval-gate`, `pi-session-todo`) plus dependencies (`pi-ui`, `pi-tool-ui`), local repo + production identities and hashes.
- Production state: 8 cancelled v2 runs, no active runtime-v2 owner/workspace/admission, no Gate activity; **3 explicit `unknown` quarantine slots** and 160 legacy terminal runs recorded; two unrelated tmux media-h6 sessions noted.
- Old baseline separated: tracked `4c8d813` docs/acceptance = 1,735 files / 71,965,821 bytes; clean checkout old candidate validator = 26 blockers from 3 missing logs; current dirty/on-disk/R0 counts recorded separately.
- Actual host probes: 16/16 Pi 1.9.1 host scenarios; trust/provenance 4/4 (untrusted false / trusted true, input sources rpc+extension); Gate lease 7/7; Runtime v2 8/8 including owner mismatch/stale epoch/invalid delegate/write-without-workspace rejection.
- Frozen: v3 schema (`schema-freeze.md`), Role/Agent/Skill ownership & default roles (`role-freeze.md`), test registry T01–T20 (`test-plan.md`), Pi adapter/events/performance (`contract-freeze.md`).
- RED regression `tests/r0/v3-schema-red.test.ts` fails as expected on old parser; R1 migrates to `tests/contracts/schema.test.ts`.
- Clean clone: `npm ci` success, tsc 0, old tests 272 tests / 268 pass / 1 local timing fail / 3 skipped (2 optional pi-annotate sibling + 1 H5-04 missing bundle); partial reproduction explicitly recorded.

## Verification Commands

- `node scripts/r0-inventory.mjs`
- `H0_EVIDENCE_ROOT=$PWD/docs/acceptance/2026-12-23-r0/probes/host node scripts/h0-host-probe.mjs`
- `H2_EVIDENCE=$PWD/docs/acceptance/2026-12-23-r0/probes/gate-lease H2_SCENARIO=lease node probes/h2-gate-lease-probe.mjs`
- `node scripts/r0-runtime-probe.mjs`
- `node scripts/r0-trust-probe.mjs`
- `node --test tests/r0/v3-schema-red.test.ts` (expected RED)
- Clean clone evidence in `clean-clone-*`

## Known Boundaries / Risks

- R0 only; R1 schema/loader/registry/host cutover not implemented.
- Old `docs/acceptance` 72MB still tracked; archive/cleanup is R5/R6.
- Production quarantine 3 unknown slots must be resolved/isolated before any later production switch (§14).
- Host guard scenario covered write/bash/h0_probe only; R1 must add edit/task/debug/unknown full packed negatives.
- Old baseline performance timing failed locally; not v3 evidence.

## Request

Read-only independent review of R0 evidence and fixes. Return READY/NOT_READY for R0 only, findings with severity/evidence/closure, residual risks. Do not modify files, run production actions, or call paid models.
