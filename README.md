# @jackice/pi-workflow

Pi extension providing the declarative engineering workflow harness for Pi, based on the v3.1.1 final architecture baseline.

## Status

- Current package version: **3.1.2** (stability release preparation; not yet published to npm or installed in production).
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

Release evidence for 3.1.1 remains under `docs/acceptance/2026-12-25-h7-v311/`. A 3.1.2 candidate manifest and production smoke evidence must be rebuilt before release.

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
node scripts/validate.mjs --phase preflight --manifest docs/acceptance/2026-12-25-h7-v311/preflight.json
node scripts/r1-v3-request-identity-probe.mjs
```

`npm run test:packed` verifies the canonical workflow IDs, bundle markers, and package export contract.

## Release process

1. Freeze the candidate from a clean commit and rebuild the candidate manifest/evidence.
2. Run preflight, candidate, and production validators.
3. Run install smoke and rollback checks in an isolated environment.
4. Complete independent review before changing production or publishing to npm.
5. Only publish or switch production after explicit user authorization.
