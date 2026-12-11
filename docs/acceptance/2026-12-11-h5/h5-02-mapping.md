# A02–A10 / A16–A19 / A23 Mapping

Statuses use existing current-repo evidence. `PARTIAL` means the named acceptance row has at least one unproven subcase; it is not a release PASS.

| ID | Status | Evidence | Remaining gap |
|---|---|---|---|
| A02 | PASS | `../2026-12-10-h1-exit/controls/result.json`, `../2026-12-10-h1-exit/crash/result.json`, `crash/h1-parent-crash/result.json` | — |
| A03 | PASS | packed `a03-a05/result.json` replay/conflict; `operation-store.log` 10000 point lookup 6/6 | — |
| A04 | PASS | H1 controls stale cancel/steer/resume/inspect; H5 repair/recovery | — |
| A05 | PASS | packed `a03-a05/result.json`: 4-task batch, 2 claimed slots, 2 queued runs | — |
| A06 | PASS (scope) | `crash/workspace/result.json`: open/dirty-base/parent-preservation; H3 managed workspace | — |
| A07 | PASS | `crash/two-runtime/result.json`: two processes/read-read/write exclusion/after-release; `crash/workspace/result.json` | — |
| A08 | PASS (scope) | `crash/workspace/result.json`: active-claim close rejected, remove_clean rejected; `h3-04/result.json` retain/cancel | — |
| A09 | PASS | `crash/managed-check/result.json`: lease/claim retained unknown + recoverRelease | — |
| A10 | PASS | H1-04 packed A10 9/9 checks | — |
| A16 | PASS (scope) | `h5-02-a16-a23-merge.md`: `../2026-12-08-h2/contract-matrix.md` + `../2026-12-10-h3/h3-04/result.json` + `../2026-12-10-h3/h3-03-packed-sdd/result.json` + `crash/combined/result.json` | — |
| A17 | PASS | H5 real journal kill + checkpoint rebuild + idempotent offline recovery; unit journal tests | — |
| A18 | PASS | H4 v2 validation/unknown-key/risk tests; A18 matrix in H4 | — |
| A19 | PASS | H2 packed reopen/fork/two-process/compaction | — |
| A23 | PASS | `crash/a23-packed/result.json`: forced review failure then completed; `h5-02-two-runtime-a23.md` | — |

## H5 additions

- `crash/combined/result.json`: real parent crash + real journal writer SIGKILL + subagents repair + workflow recover; second recovery clean.
- `crash/matrix.json`: h1 parent crash, managed-check crash, subagents receipt/claim/cancel/repair suites, combined recovery.

## Closure

All listed rows are closed; packed A03/A05/A07/A23 evidence is in this directory.

## Merged source evidence

| ID | Merged from |
|---|---|
| A06 | `../2026-12-10-h3/h3-02.md`, `../2026-12-10-h3/managed-check/result.json`, `../2026-12-10-h3/h3-04/result.json` |
| A07 | `../2026-12-10-h3/h3-02.md`, `../2026-12-10-h3/h3-03-packed-sdd/result.json` |
| A08 | `../2026-12-10-h3/h3-04/result.json` |
| A16 | `../2026-12-08-h2/contract-matrix.md`, `crash/combined/result.json` |
| A23 | `../2026-12-10-h3/h3-03.md`, `../2026-12-10-h3/h3-03-packed-sdd/result.json` |

A06–A08/A16/A23 are now closed by the merged matrices; A07 also has the two-runtime packed probe and A23 the packed failure replay.
