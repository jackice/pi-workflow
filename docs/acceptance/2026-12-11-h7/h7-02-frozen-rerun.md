# H7-02 Frozen Candidate Rerun (Feature/Bug)

## Timeout cause

Frozen tarballs were extracted without package `node_modules`; approval-gate could not resolve `@jackice/pi-ui`. The extension failed to load, so `/workflow start` never became ready.

Fix: symlink each extracted candidate package to its source `node_modules` for the acceptance harness only; no package content changed.

## Frozen Feature

- workflow bundle: `c73fa81b…2670` (frozen tarball)
- subagents bundle: `ccb276fd…f349`
- child model: `openai-codex/gpt-6-luna`

| Fixture | Status | Nested requests | Input | Output |
|---|---|---|---|---|
| feature-simple | completed | 11 | 10,910 | 420 |
| complex-two-task | completed | 21 | 27,254 | 1,154 |

Evidence: `h7-02/frozen-feature/result.json`.

## Frozen Bug Fix

- playbook: `bug-fix-standard`
- status: completed
- nested requests: 12
- input: 13,813
- output: 535

Evidence: `h7-02/frozen-bug/result.json`.

## Still not closed

Routing/chat-plan/Writing/Investigation/Dual-Pass have not yet been rerun against the frozen candidate. H7-02 remains `NOT_RUN` in the release manifest until all are rebound.
