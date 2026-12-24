# R6 Frozen Candidate Acceptance

- Source commit (product + harness): `3a01b6b9880d8e72ddcf61b9d0ae172e93efabeb`
- Product source commit for T19 evidence: `a09c9b9362` (T19 harness-only abort/merge delta after it; bundle SHA matches).
- Dependencies: pi-subagents `cfe387674145e2aa672d41c00363796e35475a12`, pi-approval-gate `bb4af819f42e4bc11cdc6d7687595b90a377e900`.
- Package: `candidate/jackice-pi-workflow-3.0.0.tgz` (27 entries), bundle `d9ca49924f5686d814a4e35eb330fb2fc5f76002b5a638b030d901b0e0f483bf`.
- Status: candidate validator `ok=true`; independent T20 review READY (P0/P1=0); T01–T19 evidence complete (T19 9/9 real-model with documented provenance); production NOT_RUN / not authorized.
- Handoff: `review-handoff.md`.
- Authorization record: `model-authorization.md` (including disclosed exploratory overruns and final 120-request rerun cap).

## Verification summary

| Area | Result | Evidence |
|---|---|---|
| Unit/contract/e2e/integration | 82/82 pass; tsc/build pass | `probes/npm-test.txt`, `probes/T01..T16.txt` |
| T17 validator negatives | 19/19 pass | `probes/t17-validator.json` |
| T18 install/drift/rollback | 22/22 checks pass | `probes/t18-install-drill.json` |
| T19 real model | 9/9 scenarios pass | `probes/t19-real-model.json` |
| Clean clone | ci/tsc/test/build/pack/packed/benchmark pass | `probes/clean-clone/*` |
| Benchmark/TUI | budget ok, 5 widths no overflow/crash | `probes/benchmark-result.json`, `probes/ui/result.json` |
| Preflight validator | ok=true, 26 evidence, 0 blockers | `preflight.json` |
