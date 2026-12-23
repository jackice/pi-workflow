# R0 Baseline, Feasibility, and Contracts (2026-12-23)

- Branch: `v3-refactor`
- Design baseline: `dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md`
- Base commit: `4c8d8139d0f7bfdf21992fd220c734b03a94a185`
- Status: R0 independent review READY (see `review/r0-review.md`). R1 is not implemented yet.

## Deliverables

| File | Content |
|---|---|
| `inventory.json` | Environment, four core packages + dependencies, Pi public exports, consumer/config/Agent/Skill inventory, production run/runtime/quarantine/Gate state, old baseline evidence stats |
| `contract-freeze.md` | Frozen Pi adapter/events, Runtime v2, Gate v1, performance thresholds, host/trust/quarantine findings |
| `schema-freeze.md` | Frozen v3 schema contract (top-level, variants, stage kinds, outputs, gates, limits) |
| `role-freeze.md` | Frozen Role/Agent/Skill ownership, binding fields, default role IDs and current availability gaps |
| `test-plan.md` | Long-term T01–T20 test mapping and reproducible command registry |
| `review-handoff.md` | Independent review handoff package |
| `review/r0-review.md` | Independent R0 review report (READY for R0 only) |
| `probes/host/` | 16 real Pi 1.9.1 host feasibility scenarios (16/16 OK; guard scenario covers write/bash/h0_probe only, full edit/task/debug/unknown tracked for R1) |
| `probes/gate-lease/` | Real packed Gate 0.2.3 + RPC quiescence lease probe (7/7) |
| `probes/runtime/` | Actual pi-subagents bundle v2 event channel hello/listAgents/owner + admission negative checks (8/8) |
| `probes/trust/` | Real trusted/untrusted project `ctx.isProjectTrusted()` and `rpc`/`extension` input provenance (4/4) |
| `baseline-tests.txt` / `baseline-tests.exit` | Old baseline npm test: 272 tests, 271 PASS / 1 FAIL (local performance timing) |
| `baseline-tsc.txt` / `baseline-tsc.exit` | Old baseline tsc: exit 0 |
| `clean-clone-*.txt` / `*.exit` | Clean clone reproduction evidence |
| `red-schema-test.txt` / `red-schema-test.exit` | TDD RED: old loader rejects canonical v3 YAML (exit 1) |
| `old-baseline-validator.json` | Clean checkout of `4c8d813` validator result: 26 blockers, 3 missing logs |
| `summary.json` | Machine-readable evidence index and hashes |

## R0 Result

- Pi 1.9.1 host probes 16/16, Gate lease 7/7, Runtime contract 8/8, trust/provenance 4/4.
- Production has no active workflow runs or runtime owners/workspaces/leases. It does contain 3 `unknown` quarantine slots under `subagents/quarantine` (cleanup unknown after failed) and legacy `subagents/runtime/runs.json` with 160 terminal runs (113 succeeded / 35 cancelled / 12 failed). These are recorded as production isolation risks and block any later production switch until resolved or explicitly isolated under plan §14.
- Old tracked baseline (`4c8d813`) has 1,735 files / 71,965,821 bytes under `docs/acceptance`; clean checkout candidate validator fails with 26 blockers caused by 3 missing logs (`host-probe.log`, `scenarios/hc07-active.log`, `tests.log`). This is historical evidence only, not v3 evidence.
- Clean clone of `v3-refactor` after R0: `npm ci --prefer-offline` succeeds, `tsc --noEmit` exit 0, old tests 272 tests / 268 pass / 1 fail (local performance timing) / 3 skipped (2 optional pi-annotate sibling + 1 H5-04 missing bundle). Reproducibility is **partial**, not exact.
- RED test `tests/r0/v3-schema-red.test.ts` fails as expected (`YAML unexpected indentation: simple:`); R1 must migrate it into the default contract harness and turn it GREEN.
- Known host probe limitation: `guard-block-edit-write-bash` raw events actually exercised `write`, `bash`, and `h0_probe_tool`; edit/task/debug/unknown tool blocking remains R1 work.
