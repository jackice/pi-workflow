# H5 Start Summary

## Entry state

H4 Exit: PASS (H4 scope), independent review READY at `e5800da`/`9a36435`.
H5 depends on H3 (recovery/claims) and H4 (registry/UI model).

## Existing implementation

| Area | Current state | Evidence |
|---|---|---|
| H5-01 Todo projection consumer | read-only, owner/generation/revision, fail-closed | `todo-projection.test.ts` |
| H5-01 UI model | one-line status, optional Todo HUD, no duplicate cards | `ui-model.test.ts` |
| H5-01 live source wiring | `jackice:workflow:projection:v2` emitted; consumer rejects stale owner/generation/revision; packed fixture PASS | `projection-v2.ts`, `projection/result.json` |
| H5-02 journal recovery | tail truncation, checkpoint rebuild, mid-corruption refusal | `recovery.test.ts` |
| H5-02 CLI recovery | dry-run/apply/offline confirmation/live-lock refusal | `recovery-cli.test.ts` |
| H5-02 journal rotation | segments + hash chain/checkpoint | `journal.test.ts` |
| H5-02 load combinations | installed extensions both orders (skipped when unavailable) | `extension-load-combinations.test.ts` |
| H5-02 cross-process crash/restart | only partial packed evidence from H3 | H3 probes |
| H5-03 context/budget | progressive context + detail expansion | `context.test.ts` |
| H5-03 benchmark/SLO | 1000 events/100 tasks/cycles, A/B, long-task | `performance.test.ts` |
| H5-05 real TUI/UX | not started | — |

## Acceptance gaps

### H5-01
- No live `projection:v2` producer/consumer wiring; tests only exercise the consumer in isolation.
- No `pi-ui`/`pi-session-todo` packed event fixture proving unified status and no duplicate Todo HUD.
- UI01–UI15 have no per-ID evidence map.
- A25 (H5-01) and A35 applicability not yet recorded.

### H5-02
- No packed multi-process crash/restart matrix for receipt/claim/cancel/repair/journal segments.
- `extension-load-combinations` test is `skip`-based; not a real source/version inventory.
- Missing late ACK, unknown, capacity recovery negative fixtures at H5 scope.
- A02–A10/A16–A19/A23 not yet mapped to concrete H5 evidence.

### H5-03
- No real host/macOS+Linux CI run; benchmark is local only.
- No Ghostty/tmux manual test.
- No SLO artifact with full A26/A27/A33–A35 mapping.
- No idle-worker/polling measurement evidence beyond `extraHandles`.

### H5-04/H5-05
- No full packed support matrix with optional extensions missing.
- No user UX review, selector/use/pin/source, Plan/approval conflicts, large-catalog V20, V09–V13/V18/V20–V22.
- No paired default Chat/managed performance comparison.

## Recommended order

1. H5-01 live projection bridge + packed UI fixture.
2. H5-02 packed crash/restart and load-order/source inventory.
3. H5-03 CI/SLO/terminal reruns.
4. H5-04/H5-05 packed matrix and UX/performance.
