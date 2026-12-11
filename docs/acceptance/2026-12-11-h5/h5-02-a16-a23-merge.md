# A16/A23 Merged Evidence

## A16

| Subcase | Evidence |
|---|---|
| workflow intent/receipt/approval durability | `../2026-12-08-h2/contract-matrix.md` A16 |
| controller crash / owner close / finalize | `2026-12-10-h3/h3-04/result.json`; `crash/combined/result.json` |
| Gate lease persistence / reload / holder loss | `../2026-12-10-h2/gate-lease/result.json`, `../2026-12-10-h2/gate-reload/result.json`, `../2026-12-10-h2/gate-recover/result.json` |
| G5 + candidate snapshot | `2026-12-10-h3/h3-03-packed-sdd/result.json` final cumulative review |

Status: PASS (scope). The three sources are now one mapping; no new runtime behavior was added.

## A23

| Subcase | Evidence |
|---|---|
| review fail → bounded repair | `tests/unit/serial-sdd.test.ts` (`review fail enters bounded repair`) |
| predecessor Red rebuild / invalidation | `tests/unit/red-rebuild.test.ts`; `crash/a23-unit.log` |
| packed completed SDD | `../2026-12-10-h3/h3-03-packed-sdd/result.json` |
| packed fail→repair replay | `crash/a23-packed/result.json` |
| scope/invalidated evidence blocking | `../2026-12-10-h3/h3-03.md` + unit suite |

Status: PASS. Repair/invalidation is unit-tested; `crash/a23-packed/result.json` proves a packed forced review failure followed by repair and completion.
