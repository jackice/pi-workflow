# UI01–UI15 Evidence

Packed pi-ui: `0.11.8`, tarball SHA-256 `0a751849ea770a4a10bc1cd64790ce79922bba8fe7e6091341e4e37a38b3e64a`.
No pi-tui/pi-ui dependency in pi-workflow.

| ID | Status | Evidence |
|---|---|---|
| UI01 | PASS | `package.json` has no pi-tui/pi-ui; workflow renders through `UiPort` (`src/integrations/ui-model.ts`). |
| UI02 | PASS | Packed pi-ui `StatusLine` + `TodoView`; `ui/result.json`, `gallery-ansi.txt`. |
| UI03 | PASS (scope) | Workflow registers no tool cards; it does not render Read/Write/Edit/Bash. pi-tool-ui regression not run. |
| UI04 | PASS | One workflow status line; no Task Card/HUD/Inspector duplication (`ui-model.test.ts`). |
| UI05 | PASS | `WorkflowProjectionConsumer` is read-only, no Todo store copy; packed projection fixture. |
| UI06 | PASS | Approval uses Annotate/pi-ui; no custom generic dialog (H4-03 rendered approval). |
| UI07 | PASS | Theme tokens only; gallery has no hardcoded background SGR (`ansiBackground=false`). |
| UI08 | PASS | Catppuccin Mocha + Latte renders at all widths; transparent background. |
| UI09 | PASS | 40/64/80/120/240 columns, CJK/emoji, no overflow (`result.json`). |
| UI10 | PASS | Live streaming/resize transcript: `stream.jsonl`, `resize-40/60/100/240.txt`; no overflow/background. |
| UI11 | PASS | UI model is synchronous/event-driven; no timers/polling in workflow UI path. |
| UI12 | PASS | UI consumes projection/model only; does not read workflow/runtime stores. |
| UI13 | PASS | UI port optional; without UI no fabricated approval (H4-03). |
| UI14 | PASS (scope) | real Pi TUI in tmux 120x32: `tmux/help.txt`, `tmux/status.txt`, `tmux/paused.txt`; Ghostty 1.4.0 window `ghostty.png`. |
| UI15 | PASS | Reuses pi-ui StatusLine/TodoView; no second design system. |

## Visual artifacts

- `gallery-ansi.txt`: rendered ANSI for mocha/latte at 40/80/240.
- `tmux/`: real Pi TUI captures (help/status/paused).
- `result.json`: overflow/background checks.
