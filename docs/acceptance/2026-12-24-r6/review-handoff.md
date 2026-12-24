# R6 Candidate Review Handoff (T20)

**Goal**: independent read-only review of R6 frozen candidate against plan §12 R6 / §13.3 and T16–T20, including design/source/security/evidence denominator/final package.

**Source**: pi-workflow `3a01b6b9880d8e72ddcf61b9d0ae172e93efabeb` (product unchanged since `a09c9b9362`; later commits only T19 harness abort/merge and docs). Dependencies: pi-subagents `cfe387674145e2aa672d41c00363796e35475a12`, pi-approval-gate `bb4af819f42e4bc11cdc6d7687595b90a377e900`.

**Pack**: `docs/acceptance/2026-12-24-r6/candidate/jackice-pi-workflow-3.0.0.tgz`, bundle `docs/acceptance/2026-12-24-r6/candidate/bundle-index.js`, SHA-256 frozen in `preflight.json`.

**Evidence**:
- `docs/acceptance/2026-12-24-r6/preflight.json` (preflight validator ok=true, 26 evidence entries, includes fresh T01–T18 and T19).
- `docs/acceptance/2026-12-24-r6/probes/t19-real-model.json` — 9/9 real deepseek scenarios; 7 cases merged from prior deepseek run at product source `ae8f6c221c` after additive host prompt/JSON-extraction fixes; review+feature-complex rerun at `a09c9b9362` using 105 requests under the final 120-request cap.
- `docs/acceptance/2026-12-24-r6/model-authorization.md` — disclosed exploratory budget overruns and subsequent user authorizations.
- T17/T18/T16/UI/perf evidence under `probes/`.

**Known scope/delta notes to verify**:
1. T19 report merges 7 prior passed cases from source `ae8f6c221c` with review+feature-complex rerun at `a09c9b9362`. Product delta since ae8: wrapped `<thinking>` JSON extraction, explicit red-phase no-edit prompt, implementer green edit instruction, reviewer workspace structure, reviewer output without strict subagent schema (engine/host validates REVIEW_SCHEMA).
2. T19 controller aborts long model turns at approval/terminal boundaries; script-only delta after product commit, bundle SHA unchanged.
3. `probes/long-task-result.json` and UI captures are from the same source line; verify binding or note if stale.
4. No production install/publish; candidate validator not yet generated (must be produced after this review).

**Requested verdict**: READY/NOT_READY with P0/P1/P2 findings and evidence. Do not modify files.
