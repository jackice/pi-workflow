# R1 Progress (2026-12-23)

Status: **in progress — schema/loader/registry, canonical YAML, v3 host cutover, packed Direct guard, custom single-use selection and 100 Chat no-run probes landed; legacy code cleanup and full R1 Exit review remain.**

## Landed

- `src/workflow/yaml.ts`, `schema.ts`, `loader.ts`, `registry.ts`: strict v3 definition/YAML/loader/registry/selector.
- `src/workflow/host.ts`: minimal v3 host with snapshot rebuild, `/workflow` commands, `workflow` tool, Chat injection, Direct/idle tool and user_bash guard.
- `index.ts`: production entry uses only `createV3WorkflowHost`.
- `workflows/`: 8 canonical v3 YAML.
- Tests: `tests/contracts/schema.test.ts`, migrated loader catalog test, `package.json` `test:contracts`/`typecheck`.

## Verification evidence

| Evidence | Result |
|---|---|
| `contract-tests.txt` / `contract-tests.exit` | contract/catalog tests 8/8 pass |
| `typecheck.txt` / `typecheck.exit` | `tsc --noEmit` exit 0 |
| `all-tests.txt` | full legacy suite 276 tests / 275 pass / 1 fail (known local performance timing) |
| `probes/packed-host/result.json` | allPassed=true: Chat injection in provider context; write/edit/bash/task/debug/unknown blocked; no probe executed/files written; `/workflow pin feature`/status notifications work |
| `probes/selection/result.json` | allPassed=true: custom global `translate` direct workflow selected by `/workflow use translate`, used for next turn only, then auto returns Chat; guard holds |
| `probes/chat100/result.json` | allPassed=true: 100 real RPC Chat turns, 100 provider contexts with Chat injection, 0 tool calls, no `workflows/v2/runs` storage |

## Remaining for R1 Exit

- Delete remaining legacy production code (`src/playbooks/*`, `src/registry/v2.ts`, old host dependency chain) and migrate/delete obsolete legacy tests.
- Complete request identity/queued/duplicate binding semantics, same-batch two-order barrier, Plan command read-only path, and registry project/trust full packed negatives.
- Run R1 independent Exit review and close findings.

## R1 Exit cleanup update

- Legacy v2 source and tests are archived under `legacy/v2/` (outside `src/`, `tests/`, package `files`, and npm test/typecheck graphs).
- Production entry graph is `index.ts -> src/workflow/*`; `package.json` exports only `bundle/index.js`; stale `./protocol` export removed.
- `tests/contracts/architecture-r1.test.ts` verifies the entry graph has no legacy Playbook/old-registry import.
- R1 test command: `npm test` now runs only v3 contract/e2e/catalog tests (15/15 pass); typecheck 0; packed probes allPassed=true.
