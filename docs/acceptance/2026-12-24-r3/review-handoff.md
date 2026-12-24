# R3 Review Handoff

**Goal**: verify R3 first complete engineering chain satisfies §12 R3 and T07/A21/A13 basics.
**Scope**: `src/workflow/engine.ts`, `src/workflow/host.ts`, copied check/scope/review/journal modules, `tests/e2e/simple.test.ts`, packed probe scripts/driver, evidence.
**Plan**: dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md §12 R3 / T07 / A21.
**Implementation summary**: durable run engine with journal/checkpoint; G0 preauth; inline task-loop real Red/Green; fresh reviewer port (default public subagents event contract); integration verify; G3/G4/G5; finalizing/completed; host guard changes and submit actions; bounded repair and negative blocked cases.
**Commit**: R3 delta fixes `56310f7c1fa89623c88227d13a4e6cef10b08307` (prior fixes `8376c1afc1`, original source `9851c1886b`).
**Evidence**: workflow-tests.txt 38/38, typecheck.txt + .exit, build.txt + .exit, packed-simple-run.txt, packed-simple-result.json, raw probes/ (stdout/events/driver/review-provider), had worktree clean at code commit.
**Known boundaries**: Plan goal remains explicit unavailable; serial SDD and workspace are R4; packed probe uses deterministic faux provider; finalizing lease is local run lock pending full Gate lease integration in R5; event listener cleanup and crash repair remain R5.
