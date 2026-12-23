# R1 Progress (2026-12-23)

Status: **in progress — schema/loader/registry, canonical YAML, minimal v3 host cutover and packed Direct guard landed; full R1 exit not yet complete.**

## Landed

- `src/workflow/yaml.ts`: strict YAML subset parser (no alias/tag/merge/multi-doc/duplicate keys, block scalars, flow maps/lists).
- `src/workflow/schema.ts`: unique v3 validator, seven stage kinds, output/reference checks, risk/strategy/write-document branch compilation, mandatory Gate order checks, budget limits.
- `src/workflow/loader.ts`: strict file/directory loader with 64 KiB limit, symlink rejection, duplicate-ID diagnostics, invalid YAML/schema diagnostics.
- `src/workflow/registry.ts`: immutable Registry snapshot, bundled/global/trusted-project layers, project > global > bundled full-ID replacement, known-ID bad high-layer isolation without fallback, catalog and selector.
- `src/workflow/host.ts`: minimal v3 host: snapshot rebuild, `/workflow` selector/status/use/pin/unpin/auto/plan/off/on/reload/inspect/doctor, `workflow` tool catalog/select/status/inspect, Direct/idle tool guard, user_bash block, Chat instruction injection.
- `index.ts`: production entry now imports `createV3WorkflowHost` only; legacy Playbook registry is no longer in the entry graph.
- `workflows/`: 8 canonical v3 YAML files replace 22 legacy family files.
- `tests/contracts/schema.test.ts`: T01/T02 contract tests.
- `probes/r1-v3-packed-driver.mjs` + `scripts/r1-v3-packed-probe.mjs`: real Pi packed bundle probe.
- `package.json`: `test:contracts`, `typecheck`.

## Verification evidence

- `node --test tests/contracts/*.test.ts tests/unit/workflow-catalog-v2.test.ts` → 8/8 pass (`contract-tests.txt`).
- `tsc --noEmit` → exit 0 (`typecheck.txt`).
- Full legacy suite: 276 tests, 275 pass / 1 fail (known local performance timing only) (`all-tests.txt`).
- Packed Pi probe (`docs/acceptance/2026-12-23-r1/probes/packed-host/result.json`): allPassed=true; Chat instruction injected into provider context; real attempts with write/edit/bash/task/debug/unknown_probe_tool all blocked (`isError=true`, no probe executed, no files created); `/workflow pin feature` + status notifications work.

## Remaining for R1 Exit

- Remove remaining legacy production code files (old `src/playbooks/*`, `src/registry/v2.ts`, old `src/integrations/host.ts` dependencies) and migrate/delete obsolete legacy tests.
- Complete full selector/use/pin/Auto request identity binding, same-batch guard semantics, Plan command path and 100-Chat-no-run packed evidence (currently only minimal pin/status + guard probe).
- Add T03/T04 full host/packed suites and run R1 independent Exit review.
