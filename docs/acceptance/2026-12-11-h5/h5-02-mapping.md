# A02–A10 / A16–A19 / A23 Mapping

Statuses use existing current-repo evidence. `PARTIAL` means the named acceptance row has at least one unproven subcase; it is not a release PASS.

| ID | Status | Evidence | Remaining gap |
|---|---|---|---|
| A02 | PASS | H1 packed controls/crash (`2026-12-10-h2`/`h1`), H5 parent crash result | none for current scope |
| A03 | PARTIAL | facade operation replay/10000-history unit tests; H1 packed happy path | no packed 10000-point mutation matrix at H5 |
| A04 | PASS | H1 controls stale cancel/steer/resume/inspect; H5 repair/recovery | — |
| A05 | PARTIAL | prepare/admission/slot fault unit tests; H5 matrix claim | batch>slot packed fault not in H5 matrix |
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
