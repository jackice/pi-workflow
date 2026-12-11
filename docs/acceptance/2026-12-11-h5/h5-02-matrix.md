# H5-02 Packed Crash Matrix

Evidence: `crash/matrix.json`, `crash/inventory.json`.

## Inventory

Frozen packages and tarball hashes:

- workflow 0.2.0 `073bc5bd…` (working tree dirty)
- subagents 0.3.15 `4e09d7fa…`
- gate 0.2.3 `a8b440a1…`
- session-todo 0.1.4 `82b59e0e…`
- annotate 0.3.3 `6f954395…`
- lsp 0.2.3 `f8d36ec1…`
- dap 0.5.0 `3251d164…`
- ui 0.11.8 `0a751849…`

Dirty repos also record `dirtyPaths` and `diffSha256` in `inventory.json`.

## Scenarios

| Scenario | Kind | Result | Evidence |
|---|---|---|---|
| H1 parent SIGKILL + new parent recovery | packed | PASS | `crash/h1-parent-crash/result.json` |
| Managed check crash → recoverRelease/claim | packed | PASS | `crash/managed-check/result.json` |
| Runtime receipt/claim/cancel/repair suites | source tests | PASS | `crash/subagents-crash-tests.log` |
| Combined: real parent crash + journal SIGKILL + repair + workflow recover | packed | PASS | `crash/combined/result.json` |
| A03 replay/config/conflict + A05 batch>slot | packed | PASS | `crash/a03-a05/result.json` |
| A06/A07/A08 workspace claims/close | packed | PASS | `crash/workspace/result.json` |
| A07 two-runtime claims | packed | PASS | `crash/two-runtime/result.json` |
| A23 forced review failure → repair → fresh review | packed | PASS | `crash/a23-packed/result.json` |

## Covered checks

- H1: detached runner survives parent SIGKILL; second parent recovers original run.
- Managed check: crash leaves lease/claim; restart recovers lease; claim retained unknown.
- Subagents tests: orphan cancel→unknown, prepared receipt never rewritten, cleanup evidence required, real detached runner crash, parent crash, load order.

## Remaining gaps

- Workflow journal segment crash under real process kill not yet re-run.
- No single combined workflow+subagents offline recovery fixture.
- A02–A10/A16–A19/A23 mapping closed in `h5-02-mapping.md`.
