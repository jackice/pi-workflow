# R1 Review Findings Resolution (partial)

- Reviewer: `R1Reviewer`, verdict NOT_READY (F1–F16).
- Date: 2026-12-23
- Status: fixes applied for F2–F9, F14, F16 and parts of F3/F4/F10/F11; F1 legacy deletion, F11 full request binding/same-batch/Plan, F12/F13 full packed matrix, F15 e2e suites remain open.

## Fixed and verified

- F2: `registry.ts` immediately invalidates current/lower definitions on unknown-identity diagnostic; added test for highest-layer bad YAML blocking bundled/global definitions.
- F3: `host.ts` `before_agent_start` returns undefined when `!enabled` or `event.messageType !== 'user'` or input source not interactive/rpc; `/workflow off` clears pending use/proposal.
- F4: `workflow.select` only sets proposal when selection auto; `activeSelection` consumes proposal once and clears it (no sticky proposal).
- F5: schema now validates effective branch references after target filter, complex write-document response edit review, complex read-only document edit review, complex report dual-pass with `dual-pass-review`, final code/complex review target `changeset|review-input`, Standard serial-sdd plan before task-loop.
- F6: variant whitelist allows optional `budget`; tests cover valid and out-of-range budget.
- F7: filtered response branch references to filtered-out artifacts rejected; test added.
- F8: write document targets only `[project-file]` or `[response, project-file]`; compileVariant rejects undeclared target; tests added.
- F9: loader uses fatal UTF-8 decoder (`INVALID_ENCODING`); YAML rejects tabs in indentation only; tests added. Block scalar blank/comment preservation remains a P2 refinement.
- F10: host rebuild re-reads settings/projectRoots and current trust on session_start/reload.
- F11: `/workflow plan [goal]` explicitly returns `PLAN_UNAVAILABLE: trusted read-only Plan execution is not available in R1; no workflow was started` (capability disabled/degraded with evidence); request identity/same-batch barrier full implementation still open.
- F14: injected catalog includes id/execution/access/name/description with bound.
- F16: registry digest includes `rootIdentity` and `projectTrusted`.
- F15 partial: added regression tests for unknown bad layer, budget, targets, filtered refs, final review target, invalid encoding, symlink.

## Remaining open findings

- F1 (P1): legacy production modules/tests still present; package `./protocol` export remains.
- F10/F12/F13/F15: full packed trust/project switch negatives, user_bash/off/Plan probes, custom pin/Auto/defaultDirectId packed matrix, and T02–T04 e2e suites still missing.
- F11 (P1): full request identity/dedupe/same-batch two-order barrier not implemented.
- F3/F4/F10 code fixed but need dedicated new tests/packed evidence for off/custom-message and Auto select one-time behavior.

## Verification rerun

- `node --test tests/contracts/*.test.ts tests/unit/workflow-catalog-v2.test.ts` → 10/10 pass.
- `tsc --noEmit` → exit 0.
- Packed probes after fixes: `probes/packed-host/result.json` allPassed=true; `probes/selection/result.json` allPassed=true; `probes/chat100/result.json` allPassed=true.


## Follow-up fixes (second pass)

- F10: host rebuild re-reads projectRoots/settings and trust; e2e test covers untrusted -> trusted -> opt-in revoked reload.
- F11: request sequence + input provenance source recorded; workflow.select proposal bound to next real request only; `/workflow plan [goal]` returns PLAN_UNAVAILABLE; same-batch select barrier reason tested.
- F12: packed probe now exercises real RPC user_bash enabled (blocked, marker absent), `/workflow off` (native execution succeeds), `/workflow on` (blocked again), and `/workflow plan <goal>` unavailable.
- F13: e2e tests cover custom use single-use, pin persistence, unpin/auto, defaultDirectId, Auto select one-time proposal; packed selection covers custom use + return to chat.
- F15: added `tests/e2e/{registry,routing,guard}.test.ts` and architecture test; migrated legacy catalog test to v3 loader.
- F1 partial: removed stale `./protocol` package export and legacy imports from catalog test; legacy modules/tests outside production entry graph remain open.
- Verification: contracts/e2e 16/16 pass; tsc exit 0; packed probes allPassed=true.


## Legacy cleanup update

- F1: legacy v2 source/tests archived outside tracked repo at `../pi-workflow-backups/v3-legacy-v2-2026-12-23` and removed from Git worktree; stale `./protocol` export removed; architecture test added.
- Removed legacy test suite from default `npm test`; full v3 suite 15/15 pass plus 3 packed probes allPassed=true.


## Delta review fixes (third pass)

- Evidence refresh: regenerated contract/e2e/catalog logs, README/handoff counts now 18/18; summary hashes refreshed.
- F11 request identity: input clears stale request on non-interactive/rpc sources; steer/followUp are streaming and never inject/consume; e2e added for extension/steer/followUp.
- F10 trust/root: e2e covers untrusted, trusted, trust revocation, root switch and opt-in revocation; host cached settings in rebuild, no per-turn settings read.
- F4/F11 proposals: workflow.select proposal scoped to next real request and consumed once; same-batch select+write remains blocked by idle guard.
- F13: packed selection now covers custom use, pinned custom turn and unpin; Auto/defaultDirectId explicitly covered in e2e.
- F6/F7/F8/F5: block scalar preserves blank/#/tabs/anchor-like content; built-in published requires and delivery/access commitments enforced on full-ID overrides with negative tests.
- F1: legacy/v2 removed from tracked worktree; external archive at `../pi-workflow-backups/v3-legacy-v2-2026-12-23`; README/package files cleaned.
- F12: packed user_bash enabled/off/on and Plan unavailable checks added.
- Verification: contracts+e2e+catalog 18/18 pass; tsc 0; packed probes allPassed=true.


## Fourth pass (delta findings)

- Request identity: input key uses sessionId/leafId/source/text + dedupe set; duplicate/queued same request ignored; extension sources clear stale request; steer/followUp are streaming and excluded; e2e duplicate/queued/steer/followUp tests added.
- Same-batch: `message_end` tracks assistant sibling workflow select calls before preflight; tool_call guard uses barrier-specific reason for both [select,write] and [write,select]; e2e tests added.
- YAML chomping: blockScalar implements clip (`|`), strip (`|-`), fold (`>`) with trailing blank handling; exact equality tests added.
- Packed trust/root and Auto/defaultDirectId: explicitly frozen as R1 e2e-only non-claims (not packed); guest trust/root e2e covers revocation/root switch/opt-in revoke; defaultDirectId/Auto covered by e2e.
- Docs/evidence: review-handoff/README stale conflicts fixed; archive manifest with 141 file SHA-256s written to `archive-manifest.json`.
- Verification: 20/20 tests pass; tsc 0; packed probes allPassed=true.


## Fifth pass (final delta findings)

- Direct overrides of published managed IDs rejected (`feature`, `bug-fix`, etc.); invalid Chat Direct shapes rejected; tests added.
- Duplicate input no longer clears active valid request; tests for duplicate before first start and duplicate old while newer active added.
- Folded YAML `>`/`>-` blank-line/chomping semantics corrected with exact equality tests.
- Evidence refreshed: 22/22 tests pass; tsc 0; packed probes allPassed=true; self-contained relative archive path in manifest.


## Final R1 verdict

- Independent `R1Reviewer` delta review at HEAD `0374b65f00`: **READY**; no blocking findings. Residual e2e-only non-claims documented.
