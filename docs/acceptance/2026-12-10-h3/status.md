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

## Next

Add pi-workflow runtime ports and Gate lease ordering.
