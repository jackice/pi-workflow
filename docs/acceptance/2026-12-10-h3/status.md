# H3-01 Start

## Existing foundation

`pi-subagents/src/worktree/managed.ts` already provides:
- `open({operationId, ownerRef, baseOid})` with durable intent and worktree creation
- `inspect(ref)` with generation check and claims
- `acquireAccess({operationId, ref, access, ownerRef, controllerGeneration, subjectRef})`
- `releaseAccess({operationId, ref, claimToken})`
- `close({operationId, ref, disposition, finalReadClaimToken})`

## Gaps to close for H3-01

1. Expose `workspace.inspect`, `workspace.claim`, `workspace.releaseClaim` through Facade v2.
2. Add pi-workflow runtime ports for inspect/claim/release with generation/token fencing.
3. Wire managed check claim ordering: Gate lease -> workspace write claim -> spawn; reverse release.
4. Add crash/restart recovery tests and old-token rejection.

## Progress

- Facade v2 exposes `workspace.inspect`, `workspace.claim`, `workspace.releaseClaim`.
- Contract test covers inspect/claim/release before close.
- pi-subagents tests: 579/579.

## Progress 2

- pi-workflow runtime ports: inspect/acquire/release workspace claim.
- Coding run acquires write claim after workspace open; releases before workspace close on off/shutdown/terminal/failure.
- Tests: pi-workflow 194/194.

## Progress 3

- `runManagedCheck` implements Gate lease -> workspace claim -> spawn -> reverse release.
- Claim failure releases only the Gate lease; no spawn.
- `runSerialSdd` accepts optional `managedCheck` ports for red/green/integration checks.
- Tests: pi-workflow 196/196.

## Progress 4

- Host injects GateClient lease + runtime write claim into `runSddFromConfig`.
- `serial-sdd` red/green/integration use managed check ordering.
- Restart claim reconciliation: new ManagedWorkspaces instance sees active claim; old token cannot release a new claim.
- pi-workflow 197/197; pi-subagents 583/583.

## Progress 5

- packed managed-check probe: real Gate lease + real subagents workspace claim + real spawn.
- Positive: spawn writes marker; lease released; claim released.
- Negative: pre-held Gate lease -> `GATE_lease_active`; no spawn; no marker.
- Evidence `managed-check/result.json`.

## H3-01 status

PASS (H3-01 scope). Packed positive/negative and crash/restart:

- Gate lease -> workspace claim -> spawn -> reverse release.
- Busy Gate lease blocks before spawn.
- Crashed process: Gate lease recovered via `recoverRelease`; workspace claim retained `unknown` because token was lost, so it is not silently released.

Residual: offline repair for an unknown workspace claim token remains a maintenance path, not an automatic release.
