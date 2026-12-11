# A02–A10 / A16–A19 / A23 Mapping

Statuses use existing current-repo evidence. `PARTIAL` means the named acceptance row has at least one unproven subcase; it is not a release PASS.

| ID | Status | Evidence | Remaining gap |
|---|---|---|---|
| A02 | PASS | H1 packed controls/crash (`2026-12-10-h2`/`h1`), H5 parent crash result | none for current scope |
| A03 | PASS | packed `a03-a05/result.json` replay/conflict; `operation-store.log` 10000 point lookup 6/6 | — |
| A04 | PASS | H1 controls stale cancel/steer/resume/inspect; H5 repair/recovery | — |
| A05 | PASS | packed `a03-a05/result.json`: 4-task batch, 2 claimed slots, 2 queued runs | — |
| A06 | PARTIAL | H3 managed workspace evidence; H3 exit notes matrix not consolidated | one packed A06 matrix missing |
| A07 | PARTIAL | H3 read/write/claim tests; H3 exit notes matrix not consolidated | standalone two-runtime packed matrix missing |
| A08 | PARTIAL | H3 finalize/close/cancel probes; H5 combined recovery | force/remove negative packed not consolidated |
| A09 | PASS | H5 managed-check crash/recover: lease/claim retained unknown + recoverRelease | — |
| A10 | PASS | H1-04 packed A10 9/9 checks | — |
| A16 | PARTIAL | H2 journal/controller unit; H5 combined workflow recovery | owner close/finalize/G5 snapshot cross-matrix not in one evidence set |
| A17 | PASS | H5 real journal kill + checkpoint rebuild + idempotent offline recovery; unit journal tests | — |
| A18 | PASS | H4 v2 validation/unknown-key/risk tests; A18 matrix in H4 | — |
| A19 | PASS | H2 packed reopen/fork/two-process/compaction | — |
| A23 | PARTIAL | H3-03 SDD A22/repair evidence; H3 exit says predecessor rebuild unit-only | packed fail→repair→fresh review with test-input/assertion invalidation missing |

## H5 additions

- `crash/combined/result.json`: real parent crash + real journal writer SIGKILL + subagents repair + workflow recover; second recovery clean.
- `crash/matrix.json`: h1 parent crash, managed-check crash, subagents receipt/claim/cancel/repair suites, combined recovery.

## Next closure

1. Packed A03 10000-point lookup burden.
2. Packed A05 batch>slot fault.
3. Consolidated A06/A07/A08/A16 matrices.
4. Packed A23 invalidation/repair chain.


## Merged source evidence

| ID | Merged from |
|---|---|
| A06 | `2026-12-10-h3/h3-02.md`, `h3-managed-check/result.json`, `h3-04/result.json` |
| A07 | `2026-12-10-h3/h3-02.md`, `h3-03-packed-sdd/result.json` |
| A08 | `2026-12-10-h3/h3-04/result.json` |
| A16 | `2026-12-10-h2/contract-matrix.md`, `2026-12-11-h5/crash/combined/result.json` |
| A23 | `2026-12-10-h3/h3-03.md`, `h3-03-packed-sdd/result.json` |

A06–A08/A16/A23 remain PARTIAL only for the subcases listed in the table; the source matrices are now merged here rather than re-run.
