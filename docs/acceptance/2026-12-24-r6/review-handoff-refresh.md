# R6 Candidate Re-review Handoff (T20 refresh)

**Goal**: independent read-only re-review of the refreshed R6 candidate after production smoke found the host activeRun continuation defect. Verify the fix, regression test, rebuilt package hashes, refreshed evidence bindings, and whether any remaining evidence gap blocks READY.

**Source**: pi-workflow `f03fbdfbe505ddcb766160fe5ee90ac476236688` on `v3-refactor` (fix commit; parent `9277c4a13f`). Dependencies unchanged: pi-subagents `cfe387674145e2aa672d41c00363796e35475a12`, pi-approval-gate `bb4af819f42e4bc11cdc6d7687595b90a377e900`.

**Scope**:
- `src/workflow/host.ts` — `before_agent_start` priority: Plan constraint first, then nonterminal `activeRun` continuation, then `pendingUse`/pin/auto selection.
- `tests/e2e/integrations.test.ts` — new `[T03/V10] active managed run continues after single-use explicit selection is consumed` regression.
- Rebuilt pack: `docs/acceptance/2026-12-24-r6/candidate/bundle-index.js` SHA-256 `2d60bcdaa9de8a4338ae48a69c185f616b9d0e374268c1abd25922a0ad8e0c46`; tarball `candidate/jackice-pi-workflow-3.0.0.tgz` SHA-256 `0297ae89a4b480245717ed35f95abe38a1f0381860286b49230b740336b4869e`.
- Refreshed evidence/manifests under `docs/acceptance/2026-12-24-r6/`.

**Plan basis**: `dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md` R6/T20 and §13.3. R7 failure evidence: `docs/acceptance/2026-12-24-r7/probes/production-smoke.json`, `workflow-continuation-bug.json`, `rollback.json` (production rolled back; old packages restored).

**Implementation summary**:
- TDD RED confirmed with new regression failing on parent commit: second request returned `Workflow: chat (auto)` instead of continuing `custom-approval`.
- Minimal fix: active nonterminal run returns its own workflow prompt before direct/auto selection; Plan constraint remains highest priority. No other workflow behavior changed.
- Added regression test; full `npm test` 83/83 passed, `npm run typecheck` passed, build passed, packed check passed.
- Rebuilt candidate pack and refreshed `preflight.json`/`candidate.json` source commit, pack hashes, evidence hashes; `preflight` validator ok=true; structural `candidate` validator ok=true before new review (T20 artifact still old until this review completes).

**Verification evidence**:
- `git show --stat f03fbdfbe5`; source diff only `src/workflow/host.ts` + `tests/e2e/integrations.test.ts`.
- `docs/acceptance/2026-12-24-r6/probes/npm-test.txt` (83/83), `typecheck.txt`, `build.txt`, `packed-check.json`.
- `probes/T03.txt`, `probes/T04.txt`, `probes/T13.txt` refreshed; `probes/t17-validator.json` (28/28 cases), `probes/t18-install-drill.json` (22/22 checks with new tarball).
- `probes/t19-real-model.json`: `chat-zh` rerun on new bundle (`2d60bc...`) using repo `bundle/index.js` with sibling `workflows`; 8 remaining cases merged from `probes/t19-real-model-prior-9-d9ca.json` (bundle `d9ca...`, source `a09c9b9362`); prior report hash/source recorded in `priorReport`.

**Known risk to review**:
1. T19 `feature-complex` prior evidence was recorded on bundle `d9ca...` and its old `providerRequests` include Direct chat continuation (`hasCatalog+hasChatInstructions`) on approval follow-up turns; the activeRun priority fix changes those turns. It was **not** rerun on the new bundle due remaining real-model budget; `chat-zh` was the only fresh real-model anchor. Please classify whether this is a blocking P1 evidence gap or acceptable with impact rationale.
2. T16 clean-clone, UI/perf/long evidence predate this small product commit and were not regenerated; T17/T18 and local test/packed evidence are fresh.
3. First T19 anchor attempt used candidate bundle path without sibling workflows and failed with `default direct workflow invalid: chat`; corrected by loading repo `bundle/index.js` (same bundle hash). Recorded in `model-authorization.md`.

**Requested verdict**: READY/NOT_READY with P0/P1/P2 findings and concrete evidence. Do not modify files. Return JSON with `verdict`, `p0`, `p1`, `reviewer`, `sourceCommit`, `summary`, `nonBlockingNotes`.
