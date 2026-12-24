# R6 T19 Real-Model Authorization

- Candidate source commit: `2f8bcc1df5f7e8e4cb29158fe392663cff5e1662` (pi-workflow v3-refactor); frozen code, docs/evidence-only changes may follow.
- Authorized model: `openai-codex/gpt-6-luna`.
- Scenarios: T19 nine scenarios — `chat-zh`, `chat-en`, `custom-dynamic-selection`, `feature-simple`, `feature-complex`, `bug-fix`, `writing`, `investigation`, `review`.
- Request budget: maximum 60 model requests total for this T19 run; stop on budget exhaustion, provider/auth error, or unauthorized model. No retry loop beyond scenario driving.
- Evidence directory: `docs/acceptance/2026-12-24-r6/`.
- Approved by: user in session on 2026-12-24 (form selection: `openai-codex/gpt-6-luna`, `60-requests`).
- Boundary: no production install, no publish/push, no modification of production agentDir; harness uses isolated temp agentDir copied auth/models only.

## Budget extension (2026-12-24)

- Initial 60-request run was exceeded during T19 harness debugging (~94 observed assistant messages across exploratory runs); user explicitly authorized an additional 200 `openai-codex/gpt-6-luna` requests for the remaining T19 scenarios and necessary retries.
- Extended cap: 200 additional requests; no production/publish changes.

## Budget extension 2 (2026-12-24)

- Observed cumulative assistant requests ~264 (initial ~94 + extension run 170); extended by user with an additional 150 `openai-codex/gpt-6-luna` requests to rerun the nine T19 scenarios on the frozen reviewer-fix source. Total authorized cap: 410.

## Final rerun record (2026-12-24)

- User authorized 120 deepseek requests to rerun `review` and `feature-complex` on source `a09c9b9362` and finish T20/candidate.
- Actual rerun used 105 assistant requests (review 25, feature-complex 80), below the 120 cap.
- Final T19 report merges the 7 previously passed deepseek cases (97 requests from source `ae8f6c221c`) with the rerun cases; product delta since ae8 is additive wrapped-JSON extraction, red-phase prompt, and reviewer workspace scope.
- Earlier exploratory runs exceeded prior caps; those overruns were disclosed and separately authorized before this final rerun.

## Deepseek authorizations (merged T19 evidence)

- Prior 7 passed cases ran under user authorization: “改用 zkdn-ds-proxy/deepseek-v4.1-flash，最多 200 请求重跑 T19 剩余两项” (2026-12-24); observed 97 assistant requests for the full initial deepseek run.
- `review` + `feature-complex` rerun ran under user authorization: “授权 deepseek 最多 120 次，重跑 review 和 feature-complex，然后完成 T20 复审和 candidate 收口” (2026-12-24); observed 105 assistant requests.
- Merged prior report archived at `probes/t19-real-model-prior-7.json` with SHA-256 recorded in `probes/t19-real-model.json.priorReport`; per-case provenance records source commit and bundle hash for each case.
