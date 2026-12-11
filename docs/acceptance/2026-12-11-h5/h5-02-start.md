# H5-02 Start: Cross-process Crash/Receipt/Claim

## Current evidence

### pi-workflow

| Capability | Evidence |
|---|---|
| journal tail truncation + durable receipt | `tests/unit/recovery.test.ts` |
| checkpoint rebuild from journal | same |
| mid-journal corruption refuses rewrite | same |
| stale lock only after owner PID proven dead | same |
| another live/dead session lock never stolen | same |
| journal rotation + hash chain/checkpoint | `tests/unit/journal.test.ts` |
| recovery CLI dry-run/apply/offline/live-lock refusal | `tests/unit/recovery-cli.test.ts` |
| installed extension combinations + load order | `tests/unit/extension-load-combinations.test.ts` |
| managed check crash/recoverRelease | H3 probes `h3-managed-check-*` |
| finalize/owner close/cancel recovery | H3-04 probes |

### pi-subagents

| Capability | Evidence |
|---|---|
| orphan accepted cancel settled unknown, never replayed | `tests/unit/runtime-recovery.test.ts` |
| live/unverified target blocks recovery | same |
| prepared operation without receipt reported, not rewritten | same |
| claimed slot released only with cleanup evidence | same |
| offline confirmation mandatory | same |
| real SIGKILLed detached runner leaves claimed slot | `tests/integration/real-crash-recovery.test.ts` |
| parent SIGKILL leaves detached runner fenced | `tests/integration/parent-crash-recovery.test.ts` |
| module load order does not change durable state | `tests/integration/load-order.test.ts` |

### Fresh targeted runs

- pi-subagents H5-02 name-filtered run: 118 tests, 0 fail (includes non-matching files).
- pi-workflow H5-02 name-filtered run: 58 tests, 0 fail.
- Existing evidence: `docs/acceptance/2026-12-08-h5/contract-matrix.md`.

## Gaps

1. **No current H5-02 evidence bundle** binding pi-subagents 0.3.15 and current workflow HEAD; old matrix cites 391/128 and older versions.
2. **No single cross-process matrix** combining Workflow journal + Runtime receipt/claim/cancel/repair in one crash sequence.
3. **Actual source inventory** is read from installed settings; no packed candidate source/version/hash list per combination.
4. **A02–A10/A16–A19/A23 mapping not rebuilt**; unit tests exist but are not mapped to IDs.
5. **Late ACK/unknown/capacity recovery** at H5 scope not consolidated; partially covered in H3/H2 probes.
6. **Repair CLI cross-runtime**: workflow recovery and subagents repair are separate; no combined offline recovery fixture.
7. **Workflow journal segment crash** under real process kill (not only synthetic tail) not re-run at current HEAD.

## Completed in this pass

- Inventory frozen: `crash/inventory.json`.
- Packed matrix: `crash/matrix.json` (H1 parent crash, managed-check crash/recover, subagents crash suites).

## Recommended order

1. Freeze source/version inventory for packed workflow + subagents + gate.
2. Packed crash matrix: receipt prepared/lost, claim claimed/unknown, cancel accepted, repair.
3. Offline recovery in a second process; assert no replay/idempotence.
4. Map A02–A10/A16–A19/A23 and record PASS/NOT_RUN.
