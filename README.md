# @jackice/pi-workflow

Pi extension providing the declarative quality harness for Pi, implementing the v3.2.0 declarative quality harness design.

## Status

- Current package version: **3.2.0** (candidate; not published to npm `latest` yet).
- Current published production release: **3.1.2**.
- Current production install: **3.1.2** at `/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-workflow`; production remains on 3.1.2 until explicit H9 release authorization.
- Architecture baseline: `../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-design.md` and implementation plan `pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md`.
- H9 evidence: `docs/v320/h9-evidence/` (real-model matrix, blind review, candidate freeze, independent review).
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
- Post-publish reinstall verification: `docs/acceptance/2026-12-28-h7-v312/probes/post-publish-reinstall-v312.json`
  - npm published `@jackice/pi-workflow@3.1.2` (`latest`); registry tarball shasum `5e0ca808…`, integrity `sha512-5F24D30im7HQYeWYica2/CQnyVJ9w+PBjsg/zCzJWrys9F+ZFsJy5Wp5OKV8XB9P1XfnLFFTdroEsVUF51+zDg==`, matching frozen tarball `49a0eecd…`.
  - Production `npm/package.json` dependency `^3.1.2`, `package-lock.json` resolved to registry tarball `3.1.2` with matching integrity; `npm ls` reports 3.1.2; 26/26 installed files match frozen tarball; bundle `a9ed8f21…`.
  - Post-publish Task+Workflow smoke passed (`probes/post-publish-production/production-smoke.json`, workflow run `b3323a98-45a2-43db-8421-ddef3995020a`).
  - Lock-sync backup: `/Users/jackice/.pi/agent/backups/r7-v312-lock-sync-20261228-173657` (manifest `bf9ace51…`).
- Production notes:
  - One read-only historical writing run (`15803572-85f0-4593-bb32-3b1b0b071190`) is preserved in `running` state; no live Pi process, writer, owner, workspace, or gate lease is active.
  - Old production Pi processes (`37885`, `74903`) were stopped during the switch; restart Pi to load 3.1.2.
- Historical 3.1.1 evidence remains under `docs/acceptance/2026-12-25-h7-v311/`.
- npm `3.1.2` publication and production package-lock synchronization/reinstall verification are complete.

## Managed workflows

Seven canonical managed workflows are bundled:

- `feature`
- `bug-fix`
- `refactoring`
- `performance`
- `investigation`
- `review`
- `writing`

### v3.2 YAML discovery and schema

- Default YAML source of truth: `scripts/generate-default-yaml.mjs`; run `node scripts/generate-default-yaml.mjs` to regenerate the seven files under `workflows/`.
- Discovery priority: bundled `workflows/` < global `${PI_CODING_AGENT_DIR:-~/.pi/agent}/workflows` < project `.pi/workflows` (project layer requires trusted project + `projectRoots` opt-in). Same-ID higher layer overrides; an invalid higher-layer definition blocks that ID with diagnostics instead of silently falling back.
- Activation freezes the compiled definition snapshot and `definitionDigest`; editing a YAML while a run is active does not mutate the active run.
- Optional schema extensions: top-level `ui.icon` (`code|bug|branch|gauge|pen|search|shield|workflow`, default `workflow`) and `review.inputs` (prior artifacts only). Built-in icons map to feature/bug-fix/refactoring/performance/investigation/review/writing.
- Declared roles (`agent`, `reviewer`, `fanout.agents`, `fanout.verifier`) are validated before managed activation; missing roles report `ROLE_UNAVAILABLE`, an unavailable role registry reports `ROLE_REGISTRY_UNAVAILABLE` for workflows that need non-main roles, and roles are never silently replaced by `main`.

### v3.2 H3 activation, target, and capability

- Native remains transparent: ordinary low-confidence Auto requests stay Native without workflow prompts, runs, or tool guards; Managed runs keep native Bash/unknown extension/Skill/Task capability instead of applying a global tool allowlist.
- Document write target resolution priority is explicit `/workflow target` > clear natural-language intent (Chinese/English, negated, explanation-only HTML, multi-file, out-of-scope path) > legal default. Ambiguous or missing-path file intent returns `TARGET_CLARIFICATION_REQUIRED` before G0 and never silently downgrades to `response`.
- Activation freezes `goalSnapshot` (`goal/intent/delivery/target/requestedPaths/source/reason/risk/scope/revision/definitionDigest/planDigest`) before execution. G0 shows goal, allowed paths, risk, target, definition digest, and plan digest; only a real interactive user approval or matching settings preauthorization produces a `g0Receipt`. Model-supplied `approved=true` is rejected and interactive rejection/timeout starts no run.
- Plan mode, failed activation/mismatch, and blocked/reconcile runs keep formal-action guards; other workflow phases preserve native capabilities and defer real side-effect policy to Gate/宿主.
- Document `project-file` runs complete on Git or non-Git projects with inline delivery, actual file readback, UTF-8/format/HTML parsing via `parse5`, final-copy consistency, reviewed-draft binding, and a durable delivery receipt (path/hash/size/checker IDs). Empty/stale/bad HTML/unrequested/premature writes, unreviewed polish changes, and response-target project writes are blocked.
- Report and response deliveries now persist receipts; code workflows still require Git and a red-green check manifest.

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
3. `@jackice/pi-workflow@3.1.2` was published to npm (`latest`) from the frozen tarball; registry metadata and tarball integrity are verified.
4. Production `npm/package.json` and `package-lock.json` were synchronized to `3.1.2`, reinstalled from the registry, and verified with `npm ls`, file-hash comparison, and post-publish production smoke.
