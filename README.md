# @jackice/pi-workflow (v3 refactor branch)

This branch is implementing the v3.0 workflow architecture described in:

`../dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md`

## Status

- Current phase: **R1 in progress** (v3 schema/loader/registry, 8 canonical YAML, v3 host cutover, packed Direct guard/selection/Chat probes landed; R1 Exit review NOT_READY with remaining findings tracked in `docs/acceptance/2026-12-23-r1/review/`).
- Branch: `v3-refactor`
- Production is frozen; no production install or npm publish is authorized by this branch work.
- Legacy v2 source/tests are stored outside the repository at `../pi-workflow-backups/v3-legacy-v2-2026-12-23`; working tree, package files, typecheck and tests contain only v3 workflow code and v3 tests. Old H7 evidence is historical only and is not v3 candidate evidence.

## R0 deliverables

- `docs/acceptance/2026-12-23-r1/` — R1 schema/registry/host probes, e2e tests, archive manifest, review findings and resolution.
- `docs/acceptance/2026-12-23-r0/` — inventory, host/Gate/Runtime/trust probes, clean-clone and RED evidence.
- `docs/acceptance/2026-12-23-r0/schema-freeze.md` — frozen v3 workflow schema contract.
- `docs/acceptance/2026-12-23-r0/role-freeze.md` — Role/Agent/Skill ownership and binding contract.
- `docs/acceptance/2026-12-23-r0/test-plan.md` — T01–T20 long-term test map and commands.

## Verification commands

```bash
node scripts/r0-inventory.mjs
H0_EVIDENCE_ROOT=$PWD/docs/acceptance/2026-12-23-r0/probes/host node scripts/h0-host-probe.mjs
H2_EVIDENCE=$PWD/docs/acceptance/2026-12-23-r0/probes/gate-lease H2_SCENARIO=lease node probes/h2-gate-lease-probe.mjs
node scripts/r0-runtime-probe.mjs
node scripts/r0-trust-probe.mjs
node --test tests/contracts/*.test.ts tests/e2e/*.test.ts tests/unit/*.test.ts
```

No old schema/version compatibility bridge will be added; R1 starts the single v3 schema/loader/registry migration.
