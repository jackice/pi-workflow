# R1 Progress (2026-12-23)

Status: **R1 READY** — independent review READY at `0374b65f00` (`review/r1-review.md`). Explicit non-claims: packed trust/root matrix and packed Auto/defaultDirectId (both e2e-covered).

## Current implementation

- `src/workflow/{yaml,schema,loader,registry,host,digest}.ts`: strict v3 schema/parser/loader/registry/selector/host.
- `index.ts` production entry imports only `createV3WorkflowHost`.
- `workflows/`: 8 canonical v3 YAML files.
- `src/` contains only `src/workflow/*`; legacy v2 code/tests moved outside repo to `../pi-workflow-backups/v3-legacy-v2-2026-12-23`.
- `package.json` files include only `bundle`, `README.md`, `src/workflow`, `workflows`; no `./protocol` export.

## Verification (current HEAD)

| Evidence | Result |
|---|---|
| `contract-tests.txt` / `all-tests.txt` | `npm test`-equivalent v3 contract/e2e/catalog suite: **22/22 pass** |
| `typecheck.txt` / `typecheck.exit` | `tsc --noEmit` exit 0 |
| `probes/packed-host/result.json` | allPassed=true: Chat injection; write/edit/bash/task/debug/unknown blocked; user_bash blocked enabled, native after off, blocked after on; Plan unavailable; pin/status |
| `probes/selection/result.json` | allPassed=true: custom `translate` single-use use, pinned custom turn, unpin returns Chat; guard holds |
| `probes/chat100/result.json` | allPassed=true: 100 real RPC Chat turns, 100 Chat-injected provider contexts, 0 tool calls, no `workflows/v2/runs` |

## R1 review resolution

- F2, F4, F6, F7, F8, F14, F16 fixed and delta-confirmed; F3/F9/F10/F11/F12/F13/F15 fixed further in current HEAD with tests/probes.
- F1 legacy v2 deleted from tracked worktree (archived externally); architecture test verifies entry graph.
- Explicit R1 non-claims (e2e-covered, not packed): trust/root matrix and Auto/defaultDirectId. Request identity/dedupe, streaming/extension rejection, message_end sibling barrier, YAML chomping and built-in published contracts are covered by current tests.
