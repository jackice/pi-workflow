# H2 Exit Review Handoff

## Review goal
Verify H2 exit claims are supported by raw evidence and do not overstate product capability.

## Scope
- Plan: `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md` (H2, V01–V24 H2-due subset)
- Code: `pi-workflow` current `main` (HEAD `4e1f968` at handoff time), `pi-subagents` production `0.2.2`
- Evidence: `docs/acceptance/2026-12-10-h2/**`, `docs/acceptance/2026-12-09-h1-v251-controls/**`, `docs/acceptance/2026-12-10-h1-exit/stage/**`
- Out of scope: H3–H7 implementation, production publish, paid real-model runs, TUI H5 performance.

## Implementation summary
- H2-01 reducer/journal/store/controller lock.
- H2-02 Gate activity lease, command Plan, A19/A20/A34.
- H2-03 Inline Coding (Go NOT_RUN).
- H2-04 review/approval/repair (A12/A15/A21 packed; A12 feedback UI unit only).
- H2-06 Registry v2, Chat/auto selection, use/pin/Plan, same-batch barrier, scope, session Plan, autoInline, runtime owner lifecycle.
- Chat→BugFix→Chat fixture-backed `autoBugFix` via `runH2E2E`; opt-in `PI_WORKFLOW_AUTO_BUGFIX=1`.
- Session switch clears active run state.

## Verification evidence
| Item | Evidence | Result |
|---|---|---|
| H2-05 packed E2E | `packed-e2e/result.json` | 3 completed; SIGTERM interrupt; restart completed; RSS 141,950,976 B |
| H2-06 selection | `h2-06-selection/result.json` | Chat/translate/pin/auto bugfix pass |
| V10 | `v10-v12/result.json` | pass |
| V11/V13 | `v11-v13/result.json` | pass |
| V12 | `v12-reverse/result.json` | pass |
| V20 | `v20-ab/result.json` | 100 rounds A/B, overhead 346B |
| A34 | `a34/result.json` | 20 payload, compaction, stage, reload, doc injection |
| Chat loop | `chat-bugfix-chat/result.json` | Chat→BugFix→Chat pass |
| V15 resource | `2026-12-10-h1-exit/stage/result.json` | childPromptContainsResource=true |
| Unit suite | `npm test` | 191/191 |

## Known limits
- `autoBugFix` is fixture-backed (`calc.js/calc.fixed.js/test.mjs`), not generic user repo.
- H2-03 Go NOT_RUN.
- A12 feedback/annotate UI and expiry packed missing.
- V20 large-catalog packed and H5 UI/perf deferred to H5-05.
- No independent H2 Exit review has been recorded yet.

## Reviewer ask
Return P0/P1/P2 findings with evidence paths. Explicitly check whether `h2-06-exit.md` and any H2 Exit claim overstate capabilities.
