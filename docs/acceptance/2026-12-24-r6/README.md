# R6 Frozen Candidate Acceptance

- Source commit (product + harness): `47b660ab4d81f5e75d603d5e43703f580e27d9bc`
- Product source commit for T19 evidence: `feb2f71b75` runtime (`ef37d03d8c` produced product bundle `fa8bc87f`; later commits are T19 harness-only).
- Dependencies: pi-subagents `cfe387674145e2aa672d41c00363796e35475a12`, pi-approval-gate `bb4af819f42e4bc11cdc6d7687595b90a377e900`.
- Package: `candidate/jackice-pi-workflow-3.0.0.tgz` SHA-256 `6fd8a70184fe4248e2869a20cbe8e2db7364817840b2e19c4a0304c1b04a0120` (27 entries), bundle SHA-256 `fa8bc87ff2c71089ce4cb14c6a74d7f14f769c3ed95872619f8e458acf66ea38`.
- Status: candidate validator `ok=true`; independent T20 review READY (P0/P1=0, `review/r6-review-refresh-2.json`); T01–T19 evidence complete (T19 9/9 real-model; feature-complex fresh PASS 56/100); production install pending R7 rerun.
- Handoff: `review-handoff-refresh-2.md`.
- Authorization record: `model-authorization.md` (including disclosed retries and the new hard per-request budget cap).

## Verification summary

| Area | Result | Evidence |
|---|---|---|
| Unit/contract/e2e/integration | 85/85 pass; tsc/build pass | `probes/npm-test.txt`, `probes/T01..T16.txt` |
| T17 validator negatives | 28/28 pass | `probes/t17-validator.json` |
| T18 install/drift/rollback | all checks pass | `probes/t18-install-drill.json` |
| T19 real model | 9/9 scenarios pass; feature-complex fresh 56/100 | `probes/t19-real-model.json` |
| Clean clone | ci/tsc/test/build/pack/packed/benchmark pass (predates small delta; non-blocking) | `probes/clean-clone/*` |
| Benchmark/TUI | budget ok, 5 widths no overflow/crash | `probes/benchmark-result.json`, `probes/ui/result.json` |
| Preflight validator | ok=true, 26 evidence, 0 blockers | `preflight.json` |
