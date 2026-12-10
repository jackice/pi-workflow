# H3 Exit Independent Review — NOT_READY

Reviewer: H3ExitReview (read-only).

## Verdict

H3 Exit **NOT_READY**. No P0; eight P1 blockers.

## P1 blockers

1. managed checks are undefined without `PI_WORKFLOW_PLAN_SPEC`; SDD checks fall back to plain `runCheck`.
2. workspace claim is released before check evidence is durable.
3. lost workspace claim token has no recovery/close path.
4. completed packed-SDD evidence is not reproducible from committed transcripts; package/bundle hashes are stale/inconsistent.
5. H2 Inline packed regression not rerun at H3 head.
6. `finalizeManaged` is not wired into SDD completion; H3-04 evidence is synthetic.
7. final review package carries `checks: []` and only the last package, so checks are not covered.
8. finalize receipt is written after closeOwner; crash after closeOwner leaves no replayable receipt.

## Required before H3 Exit

- Default SDD path always acquires Gate lease + workspace claim.
- Hold claim until check evidence is durable; add lost-token claim close/recovery.
- Regenerate packed-SDD evidence from one consistent candidate/transcript.
- Rerun H2 Inline packed regression at H3 head.
- Wire finalize into SDD completion and persist receipt before/with close ordering that survives crash.
- Include cumulative checks in final review package.
