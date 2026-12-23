# R1 Progress (2026-12-23)

Status: **in progress — schema/loader/registry core and canonical YAML landed; host cutover and Direct guard not yet complete.**

## Landed

- `src/workflow/yaml.ts`: strict YAML subset parser (no alias/tag/merge/multi-doc/duplicate keys, block scalars, flow maps/lists).
- `src/workflow/schema.ts`: unique v3 definition validator, seven stage kinds, output/reference checks, risk/strategy/write-document branch compilation, mandatory Gate order checks, budget limits.
- `src/workflow/loader.ts`: strict directory/file loader with size limit, symlink rejection, duplicate-ID diagnostics, invalid YAML/schema diagnostics.
- `src/workflow/registry.ts`: immutable Registry snapshot, bundled/global/trusted-project layers, project > global > bundled full-ID replacement, known-ID bad high-layer isolation without fallback, catalog and selector.
- `workflows/`: replaced 22 legacy family YAML with 8 canonical v3 files (feature/chat/writing/bug-fix/refactoring/performance/investigation/review).
- `tests/contracts/schema.test.ts`: T01/T02 contract tests (8 files/7 managed/1 direct, strict rejects, layer trust/override/isolation, oversize rejection).
- `tests/unit/workflow-catalog-v2.test.ts`: canonical loader test migrated.
- `package.json`: added `test:contracts` and `typecheck`.

## Verification

- `node --test tests/contracts/schema.test.ts` → 4/4 pass.
- `node --test tests/contracts/*.test.ts tests/unit/workflow-catalog-v2.test.ts` → 8/8 pass.
- `tsc --noEmit` → exit 0.
- Full old suite: 276 tests, 275 pass / 1 fail (known local performance timing only).

## Remaining for R1 Exit

- Cut over `index.ts`/host to the v3 snapshot/selector and remove old Playbook/Registry/defaults/loader production paths (currently old code still exists and old `index.ts` cannot load the new canonical YAML).
- Implement actual Direct/idle guard rejecting write/edit/bash/task/debug/unknown through packed Pi and add T03/T04 full host/packed tests.
- Add full selector/use/pin/Auto request identity binding and 100-Chat-no-run evidence.
- Complete R1 independent review after cutover.
