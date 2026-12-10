# H2 Candidate Freeze

- Code HEAD: `19064a03380e816336f73cb90afa09ace4415c01`
- Docs/evidence HEAD: `a22a4f9` (later docs-only)
- Packed tarball SHA-256: `487cc796e00140da6812cb04ac9fb60ab4051e2a07be258c483f58f795a58202`
- packed head recorded in evidence: `19064a03380e816336f73cb90afa09ace4415c01`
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
