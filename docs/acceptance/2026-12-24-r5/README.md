# R5 Reliability, UI, Performance & Cleanup — Implementation Progress

- Date: 2026-12-24
- Stage: R5
- Status: READY (independent R5 Exit review READY; see `review/r5-review.md`)
- Handoff: `review-handoff.md`

## Implemented

- **Durable recovery**: journal records now carry durable state snapshots; `restore()` tolerates checkpoint lag, rejects mid-file/checkpoint-ahead corruption, and `repairTail()` audits/truncates only a half-written active tail (`events.jsonl.tail-corrupt.*.audit`).
- **Crash boundaries**: engine persists inflight effect intents around agent/review/check/fanout calls; `recover()` blocks ambiguous inflight (`RECONCILE_REQUIRED:*`) instead of re-dispatching, resumes exact cursor/task phase from clean boundaries, reconciles pending Gate leases via `recoverRelease`, and completes/rejects killed finalizing runs by snapshot digest with stale lock handling.
- **Cancel & reload**: durable `cancel()` with lock cleanup, host `/workflow cancel|recover|resume` and matching tool actions, workspace `retain` disposition record for cancelled managed workspaces, session start restores latest active run from journal.
- **Gate lease**: host implements Gate activity v1 event client (`hello/query/tryAcquire/release/recoverRelease` surface, currently `tryAcquire/release/recoverRelease`); managed checks acquire before spawn, persist lease state, persist check evidence, release after evidence; busy/cleanup-unknown/unknown-release fail closed.
- **Reliability tests**: `tests/integration/recovery.test.ts` (T12, 8 tests) and `tests/integration/lease.test.ts` (T11, 5 tests); `tests/e2e/integrations.test.ts` (T13, 3 tests: no-UI approval, reload recovery, missing capability/no duplicate tools).
- **Projection/UI**: `src/workflow/projection.ts` read-only projection v2 (selection/executionConstraint/definitionSource/gate/goal/tasks) + width-safe renderer/context summary; host emits `workflow:projection:v2` and status lines via public `ctx.ui.setStatus`; unit tests. Real Pi TUI tmux probe `probes/r5-ui-tmux.sh` at 40/64/80/120/240 (`probes/ui/result.json`).
- **Performance**: `src/workflow/performance.ts` deterministic SLO comparator + unit test; `scripts/benchmark.mjs` measures 1000 durable journal events/replay, 20 durable transition P95, legacy-definition 100 in-memory projection cycles plus separately reported `durableCycles100Ms`, 1000 projections, bounded context summary, 100-task projection, handle delta, and a real check-runner >=300s long task with cleanup confirmation.
- **Architecture/pack**: `tests/contracts/architecture.test.ts` (T15) checks no legacy Playbook/old registry/private subagents/pi-tui/global tools paths, product registration and package workflow/8 YAML inventory; `scripts/test-packed.mjs` bundle check; `scripts/validate.mjs` preflight/candidate/production validator with negative checks; `package.json` adds `test:integration`, `test:architecture`, `test:packed`, `benchmark`, `validate`; CI runs tests/architecture/integration/typecheck/build/packed/benchmark.
- **Clean clone**: fresh clone at code commit `44b1de9fb9` ran `npm ci --prefer-offline`, `npm run typecheck`, `npm test` (82/82), `npm run build`, `npm pack --json` (27 entries, no tests/probes/docs), `npm run test:packed`, and `npm run benchmark` successfully.
- **Build determinism**: silenced `bun build` stdout so `npm pack --json` is valid JSON; package tarball contains only `README.md`, `bundle/index.js`, `package.json`, `src/workflow/*` (runtime sources), and 8 canonical YAML workflows.

## Verification

| Check | Result | Evidence |
|---|---|---|
| `npm test` | 82/82 pass | `tests.txt` + `tests.exit` |
| `npm run typecheck` | exit 0 | `typecheck.txt` + `.exit` |
| `npm run build` | exit 0 | `build.txt` + `.exit` |
| `npm run test:packed` | bundle OK, no legacy markers | `packed-check.json` |
| T11 lease/finalize | 5/5 | `probes/t11-lease.txt` |
| T12 recovery | 8/8 | `probes/t12-recovery.txt` |
| T13 integrations | 3/3 | `probes/t13-integrations.txt` |
| T14 UI/perf unit | 4/4 | `probes/t14-ui-perf-unit.txt` |
| T14 real TUI tmux | 5 widths captured, 0 overflow, 0 crash | `probes/ui/result.json` |
| T14 benchmark | budget ok, handles delta 0, durable transition P95 4.021ms, 300s real check-runner overshoot 35.885ms cleanup confirmed | `probes/benchmark-result.json` + `probes/long-task-result.json` |
| T15 architecture | 3/3 | `probes/t15-architecture.txt` |
| T16 clean clone pack | npm ci/tsc/test(82/82)/build/pack/packed/benchmark all exit 0; benchmark records `piWorkflowCommit=44b1de9fb9` | `probes/clean-clone/*` |

## Explicit non-claims / remaining R5 gaps

- Full pi-ui component/Theme/Todo/HUD card integration and Ghostty visual screenshot acceptance are not implemented in v3 host; current real-TUI probe verifies Pi TUI command/status rendering at widths without overflow/crash.
- `cycles100Ms` uses the legacy in-memory reducer/projection cycle definition; durable 100 start/cancel/reload cycles are reported separately as `durableCycles100Ms` (observed 2121ms on local APFS, excluded from old in-memory budget), while durable transition P95 (4.021ms) meets <=50ms. 300s long task uses real `runCheck` child process with TAP report and cleanup confirmed (`actualMs=300035.885`, overshoot 35.885ms, exit 0).
- Legacy v2 phase harnesses/probes and old acceptance dirs remain in repository history and working tree; v2 product source is not in package or entry graph, but physical archival/deletion of old stage harnesses remains R5 cleanup follow-up.
- Paid real model and installation/rollback remain R6/R7.
