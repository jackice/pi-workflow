# A07 Two-Runtime / A23 Packed Failure Replay

## A07

Two separate Pi processes, same `agentDir`:

| Check | Result |
|---|---|
| distinct processes | PASS |
| read/read across runtimes | PASS |
| peer write blocked while read active | PASS |
| write after peer release | PASS |
| held claim released | PASS |

Evidence: `crash/two-runtime/result.json`

## A23

Packed SDD with forced first-review failure:

- `H3_REVIEW_FAIL_ONCE=1` via file marker.
- Both fixtures still `completed`.
- 4 review-failure markers observed in transcripts.
- Repair path exercised before fresh review.

Evidence: `crash/a23-packed/result.json`

## Matrix

`crash/matrix.json` checks `twoRuntimeClaims` and `a23PackedFailReplay` are true.
