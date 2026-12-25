# R7 Production Switch & Exit Evidence Summary (2026-12-25)

## Scope and authorization

- User authorization: 2026-12-25 request to commit/push candidate changes and rerun R7 production install and smoke; earlier R7 production switch authorization covered offline backup/rollback.
- Candidate source: pi-workflow `47b660ab4d` product/harness (bundle `fa8bc87f…`), branch `v3-refactor`; dependencies pi-subagents `cfe387674145…` (bundle `c880f52f…`), pi-approval-gate `bb4af819f42e…` (index `3cf07fd6…`), unchanged.
- Production packages installed from frozen local tarballs:
  - `pi-workflow@3.0.0` tarball SHA-256 `6fd8a70184fe4248e2869a20cbe8e2db7364817840b2e19c4a0304c1b04a0120`, bundle `fa8bc87ff2c71089ce4cb14c6a74d7f14f769c3ed95872619f8e458acf66ea38`
  - `pi-subagents@0.3.15` tarball SHA-256 `76918e2534f26e1748ba5a516b051da9dcf0667c4231d20181f93e0039adb21e`, bundle `c880f52f97dafb2bffcc8a096de7f6e04fbcd008e59b37bcfc35ad2e6e4c6a07`
- Installed path: `/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-workflow`; settings package entries `npm:@jackice/pi-workflow@3.0.0`, `npm:@jackice/pi-subagents@0.3.15`.

## Production validation

| Item | Result | Evidence |
|---|---|---|
| Candidate validator | `ok=true` | `../2026-12-24-r6/candidate.json` (sha256 `c94662ae…`) |
| Preflight validator | `ok=true` | `../2026-12-24-r6/preflight.json` |
| Production validator | `ok=true`, 36 evidence entries | `production.json` (sha256 `641574fd…`) |
| Production switch (attempt 3) | all checks true | `probes/production-switch.json` |
| Task smoke | PASS; matched `R7_TASK_OK`; error=false; active owners=0; active workspaces=0 | `probes/production-smoke.json`, `probes/task-real-*` |
| Workflow smoke | PASS; run `3319efd7-28c5-4089-807e-507529a9fa06`; status completed; artifacts `["report"]`; invalid inspect rejected | `probes/production-smoke.json`, `probes/workflow-real-*` |
| `pi list` production load | 3.0.0 / 0.3.15 loaded; gate/todo unchanged | `probes/pi-list-after.txt`, `probes/quiescence-production-current.json` |
| Validator negatives | 28/28 pass | `probes/t17-production-validator.json` |
| Current quiescence | active owners=[], workspaces=[], gate leases=[], active executions=[], finalize locks=false | `probes/quiescence-production-current.json` |
| Offline backup/rollback | backup manifest exists; settings hash matches backup; previous actual rollback verified | `probes/backup.json`, `probes/rollback.json`, `probes/quiescence-after.json` |
| Candidate packages record | current frozen hashes | `probes/candidate-packages.json` |

## P1/P2 remediation after first Exit review

- **Old pi process**: the pre-switch `pi` PID 6648 observed during the first Exit review exited naturally before remediation. Recaptured `probes/quiescence-production-current.json` at 2026-12-25 shows `activePiProcesses: []`, `active.owners: []`, `active.workspaces: []`, empty gate leases/active executions, and no finalize locks.
- **Candidate package record**: `probes/candidate-packages.json` corrected to final candidate hashes: workflow tarball `6fd8a701…` / bundle `fa8bc87f…` / 27 files; subagents tarball `76918e25…` / bundle `c880f52f…` / 94 files. Corrected copy is committed and pushed.
- **Residual production runs**: failed/ready smoke artifacts (`2352659e…`, `477092a9…`, `638b3e5b…`, `9bbdf240…`, `feae85ac…`) were moved to `~/.pi/agent/workflows/v3/runs-archive-r7-failed-20261225/`; production `workflows/v3/runs` retains only completed smoke run `3319efd7…`. Archive record: `probes/r7-run-archive.json`.
- **Rollback provenance**: `production.rollback` now distinguishes prior-production rollback (`probes/rollback.json`, from prior failed candidate) from final-candidate rollback proof (`../2026-12-24-r6/probes/t18-install-drill.json`).
- **Evidence binding**: `probes/quiescence-production-current.json`, `probes/backup.json`, `probes/t17-production-validator.json`, `probes/candidate-packages.json`, and `probes/r7-run-archive.json` are committed and hash-bound in `production.json`.

## Reviewer handoff

See `review-handoff.md`.

## Independent Exit review

- First review (pre-remediation): `NOT_READY` (P0=0, P1=2) — `review/exit-review.json` (historical record).
- Post-remediation re-review: `READY` (P0=0, P1=0; residual docs-artifact P2 addressed by committing this artifact) — `review/exit-review-final.json`, reviewer `R7ExitReReviewer`, source `5fc3d19a7c7a96cbc9a5dab491019ecfbab19e3c`.
