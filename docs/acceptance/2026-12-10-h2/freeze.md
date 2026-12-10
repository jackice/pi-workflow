# H2 Candidate Freeze

- Code HEAD: `0777ac22438dbb493a327118e67fbe644f74e001`
- Docs/evidence HEAD: `a22a4f9` (later docs-only)
- Packed tarball SHA-256: `503b8dc49af4455a8f9d9e322f4c294f0502f910e3f639670ff180e4081caa0c`
- packed head recorded in evidence: `0777ac22438dbb493a327118e67fbe644f74e001`
- Tests: `npm test` 194/194
- H2 Exit: PASS (H2 scope)

## P1 status

Verified locally after independent review 4:
- default autoBugFix availability/fallback
- select activation intent
- router false positives

Independent P1 re-review: READY after fixes. `tool_call` blocks writes while `pendingActivation` is set; a throwing `autoBugFix` enters `BLOCKED` with `AUTO_BUGFIX_FAILED`. Tests 194/194.

## Exclusions

Untracked `docs/acceptance/2026-12-08-h0-v251/**` artifacts predate this freeze and are excluded from the H2 candidate. `docs/acceptance/2026-12-08-h2/e2e/result.json` was restored to HEAD.
