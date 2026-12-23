# R1 Independent Review Handoff (2026-12-23)

## Goal

Independent read-only review of R1 progress for pi-workflow v3.0: strict v3 schema/parser/loader/registry/selector, 8 canonical YAML, v3 host cutover, packed Direct/idle guard, custom direct single-use selection, 100-turn Chat no-run evidence. Determine whether R1 Exit is READY or list findings with severity/evidence/closure.

## Scope

- Plan: `dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md` §12 R1, §4.1–4.4, §6.1–6.3, §13.1 T01–T04, §13.3.
- Code: `src/workflow/{yaml,schema,loader,registry,host}.ts`, `index.ts`, `package.json`.
- YAML: `workflows/` 8 canonical v3 files.
- Tests: `tests/contracts/schema.test.ts`, `tests/unit/workflow-catalog-v2.test.ts`.
- Evidence: `docs/acceptance/2026-12-23-r1/` (`summary.json`, `probes/packed-host/`, `probes/selection/`, `probes/chat100/`, `contract-tests.txt`, `typecheck.txt`, `all-tests.txt`).
- Commits: `3d6cda4df4`, `616a461d44`, `6a04c23c2a` on `v3-refactor`.

## Implementation Summary

- Strict YAML parser rejects alias/anchor/tag/merge/multi-doc/duplicate keys; supports block scalar and flow syntax.
- Schema validates v3 Direct/Managed, variants, seven stage kinds, references, outputs, budget, write document response/project-file branches, mandatory gate order.
- Loader rejects oversize (>64KiB), symlink, invalid YAML/schema; duplicate ID diagnostics.
- Registry snapshot supports bundled/global/trusted-project layers, full-ID override, bad high-layer known ID isolation, trust gating, catalog/selector.
- Index now calls only `createV3WorkflowHost`; old Playbook registry is not in entry graph.
- Host implements snapshot rebuild, `/workflow` commands, `workflow` tool, Chat instruction injection, Direct/idle guard blocking write/edit/bash/task/debug/unknown + user_bash.
- `workflows/` replaced 22 legacy files with 8 canonical v3 files.
- Packed probes: guard/injection/pin/status; custom global `translate` single-use use; 100 Chat turns no run storage.

## Verification

- `node --test tests/contracts/*.test.ts tests/e2e/*.test.ts tests/unit/*.test.ts` → 22/22 pass (`contract-tests.txt`).
- `tsc --noEmit` → exit 0 (`typecheck.txt`).
- `all-tests.txt` logs the current v3 suite; legacy v2 tests are archived outside repo.
- Packed Pi probes all `allPassed=true`: `probes/packed-host/result.json`, `probes/selection/result.json`, `probes/chat100/result.json`.

## Known Remaining / Explicit Non-claims

- Legacy v2 code/tests were moved outside tracked repo to `../pi-workflow-backups/v3-legacy-v2-2026-12-23`; manifest: `archive-manifest.json`.
- Plan read-only goal path is explicitly degraded with `PLAN_UNAVAILABLE`; request identity/dedupe, message_end sibling barrier, trust/root e2e and packed user_bash/off/selection are covered in current HEAD. Packed trust/root and Auto/defaultDirectId remain explicit e2e-only non-claims for R1.
- R1 independent review findings must be closed before declaring R1 READY.

## Request

Read-only review. Return READY or NOT_READY for R1 Exit, findings (severity/evidence/closure), residual risks. Do not modify files, production, or call paid models.
