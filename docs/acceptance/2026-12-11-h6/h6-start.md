# H6 Start — Migration & Cleanup

## Preflight

`preflight.json` (read-only):

- production agentDir: `/Users/jackice/.pi/agent`
- 20 installed npm extensions
- 7 workflow runs
- 7 runs still non-terminal (`ready`)
- 3 active runtime owners
- 3 active workspaces

`readyForMigration=false` (before cleanup).

## Blockers

All 7 active runs are `ready`; no Pi process currently holds them, but closing them requires the original session/owner token. Do not edit owner/workspace state directly.

Blocking IDs are in `preflight.json` under `blockers`:
- 7 `ACTIVE_RUN`
- 3 `ACTIVE_OWNER`
- 3 `ACTIVE_WORKSPACE`

## H6 order

1. **H6-01**: user closes the stale sessions; capture backup + package hashes; verify no active/unknown writer.
2. **H6-02**: remove legacy SDD executable paths (`/subagents sdd init|bind|reuse`, old store writes), keep read-only history.
3. **H6-05**: one-shot v2.4 config/history migration fixture; stale pin/reload/active-upgrade tests.
4. **H6-03**: pack/load candidate and generation switch; no dual write.
5. **H6-04**: rollback drill.

## Current code targets for H6-02

- pi-subagents `src/integration/sdd-command.ts` still exposes init/bind/reuse.
- `SddStore` remains imported by `index.ts` for status/report.
- read-only history must remain; no new delivery writes.

## Offline cleanup

User authorized offline cleanup. `scripts/h6-offline-close.mjs --apply` backed up runs/owners/workspaces to `~/.pi/agent/backups/h6-offline-*` and:

- cancelled 7 stale ready runs
- closed 3 residual owners
- closed 3 workspaces with `retain`
- 0 errors

Re-run preflight: `readyForMigration=true`.

Evidence: `offline-close.json`.

## Status

H6-01 preflight unblocked. Production package/config switch is not performed; that remains H6-03/H6-04.
