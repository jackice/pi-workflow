# @jackice/pi-workflow

Pi extension providing the declarative engineering workflow harness for Pi, based on the v3.1.1 final architecture baseline.

## Status

- Current package version: **3.1.2** (candidate evidence READY; not yet published to npm or installed in production).
- Current production release: **3.1.1**.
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
- Historical 3.1.1 evidence remains under `docs/acceptance/2026-12-25-h7-v311/`.
- Production install, production smoke/rollback, and npm publish for 3.1.2 remain pending explicit authorization.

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
node scripts/r1-v3-request-identity-probe.mjs
```

`npm run test:packed` verifies the canonical workflow IDs, bundle markers, and package export contract.

## Release process

1. The 3.1.2 candidate is frozen from source commit `3ec084bd` with preflight, candidate, T17/T18/T19/T20/Q20 evidence and independent READY review.
2. Run production install, smoke, and rollback checks in an isolated environment and bind production evidence.
3. Run the production validator and complete release review.
4. Only publish to npm or switch production after explicit user authorization.
