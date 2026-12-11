# H5-04 Packed Combinations / UX

## Packed combinations

`packed-combinations.log`:

- packed workflow alone
- packed workflow + core
- packed workflow + full
- packed workflow + core reversed
- each installed optional extension omitted once

All combinations: 0 loader errors/warnings; `workflow` tool/command present; no duplicate names; packed-only exposes only `workflow`.

`extension-load.log`: installed full/core/without-optional in forward/reverse order; same tools/commands; no duplicates.

## Cross-extension regression

- LSP/DAP coexistence: `../../2026-12-11-h4/capabilities/result.json` (H4-04).
- Annotate rendered approval: `../../2026-12-11-h4/h4-03/`.
- Project trust/V08: `../../2026-12-11-h4/project-trust/result.json`.
- H5-02 crash matrix: `../crash/matrix.json`.

## UX review

Prior real-user review: `../../2026-12-08-h5/ux-review.md`.

Current automated checks:
- one-line status at 40/64/80/120/240.
- Todo read-only HUD; no duplicate cards.
- missing UI/optional extension: plain status, no fabricated approval.
- approval: Annotate v2 + native fallback.

No new user interview was conducted in this pass.

## Status

PASS (scope) for packed combinations and cross-extension regression. Independent review: READY. UX reuse is documented; a fresh interview is still open if H5 Exit requires one.
