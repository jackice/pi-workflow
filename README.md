# @jackice/pi-workflow

Pi extension providing the declarative engineering workflow harness for Pi, based on the v3.1.1 final architecture baseline.

## Status

- Current package version: **3.1.2** (production installed from the frozen tarball; not yet published to npm).
- Current published production release: **3.1.1**.
- Current production install: **3.1.2** frozen tarball installed at `/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-workflow`; settings package entry is `npm:@jackice/pi-workflow@3.1.2`.
- Architecture baseline: `../dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md`.
- Legacy v2 source/tests are archived outside the repository at `../pi-workflow-backups/v3-legacy-v2-2026-12-23`; old H7 evidence is historical only.

### 3.1.2 stability scope

- Block Auto mode model-selected `native` fallback from bypassing quality gates.
- Reject failed or skipped evidence declared as PASS in release validators.
- Require verified workspace close / resource reconciliation before cancel or finalize completion.
- Recompute risk and re-authorize G0 when a goal revision escalates risk.
- Pre-check inline write paths against the authorized scope.
- Bind acceptance requirements to current plan, task, check, snapshot, and review evidence.
- Use host request identity (explicit id or session generation + leaf) without text-based dedupe fallback; fail closed when identity is unavailable.

### Release evidence

- 3.1.2 candidate evidence: `docs/acceptance/2026-12-28-h7-v312/`
  - `preflight.json`: 80 evidence entries / 45 required IDs, validator PASS.
  - `candidate.json`: 86 evidence entries / 50 required IDs, candidate validator PASS.
  - `candidate-freeze.json`: `CANDIDATE_READY`, blockers empty.
  - T14-LONG (300s), T14-UI (Widths 40–240), T17 (40/40), T18 (11 roles), T19 (9/9 real model, 179 assistant messages), T20 READY, Q20 and H3/H6/q19/packed probes are bound to source `3ec084bd` and bundle `a9ed8f21…`.
  - Model authorization usage: 418 / 539 cumulative assistant messages (239 prior + 179 this round).
- 3.1.2 production evidence: `docs/acceptance/2026-12-28-h7-v312/`
  - `production.json`: 95 evidence entries / 50 required IDs, production validator PASS.
  - Frozen tarball SHA-256 `49a0eecd…`; installed files 26/26 match tarball; loaded bundle `a9ed8f21…`.
  - `probes/production/production-smoke.json`: real Task + Workflow smoke passed; active owner/workspace/gate counts 0.
  - `probes/production-switch-v312.json`, `probes/backup-v312.json`, `probes/rollback-v312.json`, `probes/quiescence-v312-*.json`.
  - Backup `/Users/jackice/.pi/agent/backups/r7-pre-v312-20261228-171716` (3997 files verified, manifest `9ac93be5…`).
  - Independent production review: `review/t20-production-independent-review.json` READY (P0/P1 = 0, 3 non-blocking P2 findings).
- Production notes:
  - `npm/package.json` and `npm/package-lock.json` in the production agent dir still carry the prior 3.1.1 registry state until `3.1.2` is published; do not run `npm install`, `pi install`, or `pi update --extensions` before publication.
  - One read-only historical writing run (`15803572-85f0-4593-bb32-3b1b0b071190`) is preserved in `running` state; no live Pi process, writer, owner, workspace, or gate lease is active.
  - Old production Pi processes (`37885`, `74903`) were stopped during the switch; restart Pi to load 3.1.2.
- Historical 3.1.1 evidence remains under `docs/acceptance/2026-12-25-h7-v311/`.
- npm publish, tag/release, and production package-lock synchronization remain pending explicit authorization.

## Managed workflows

Seven canonical managed workflows are bundled:

- `feature`
- `bug-fix`
- `refactoring`
- `performance`
- `investigation`
- `review`
- `writing`

## Verification

```bash
npm install --no-audit --no-fund
npm run typecheck
npm test
npm run test:architecture
npm run test:integration
npm run build
npm run test:packed
npm run benchmark -- --out-dir artifacts/perf
node scripts/validate.mjs --phase preflight --manifest docs/acceptance/2026-12-28-h7-v312/preflight.json
node scripts/validate.mjs --phase candidate --manifest docs/acceptance/2026-12-28-h7-v312/candidate.json
node scripts/validate.mjs --phase production --manifest docs/acceptance/2026-12-28-h7-v312/production.json
node scripts/r1-v3-request-identity-probe.mjs
```

`npm run test:packed` verifies the canonical workflow IDs, bundle markers, and package export contract.

## Release process

1. The 3.1.2 candidate is frozen from source commit `3ec084bd` with preflight, candidate, T17/T18/T19/T20/Q20 evidence and independent READY review.
2. Production install from the frozen tarball, Task/Workflow smoke, rollback drill, backup verification, and production evidence are completed and independently reviewed READY.
3. Publish 3.1.2 to npm and create the tag/release only after explicit user authorization.
4. After publication, update production `npm/package.json` and `package-lock.json` to 3.1.2, reinstall/verify from the registry, and rerun the production validator.
