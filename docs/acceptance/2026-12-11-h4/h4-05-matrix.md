# H4-05 V02–V08 Matrix

| ID | Evidence | Level | Status |
|---|---|---|---|
| V02 | `workflow-catalog-v2.test.ts` eight bundled IDs/variants | unit | PASS |
| V03 | catalog direct + `workflow-loader.test.ts` translate Direct override | unit | PASS |
| V04 | `project-trust/result.json` untrusted/no-opt-in/opt-in/revocation | packed | PASS |
| V05 | loader duplicate/risk mismatch/malformed isolation | unit | PASS |
| V06 | custom `database-migration` loads and selects | unit | PASS |
| V07 | `v07-invariants.test.ts` + catalog evidence requirements | unit | PASS |
| V08 | `host.test.ts` stale active run + `project-trust/result.json` packed reload STALE_WORKFLOW | unit + packed | PASS |

## Notes

- V02/V03/V05/V06/V07 are contract/unit-level; V04/V08 are packed.
- Package/global/project precedence is covered by packed global plan vs project writing.
- Bug Fix production migration from fixture to v2 variants remains separate.
