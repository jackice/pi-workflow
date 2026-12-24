# R3 Review Handoff

**Goal**: verify R3 first complete engineering chain satisfies §12 R3 and T07/A21/A13 basics.
**Scope**: `src/workflow/engine.ts`, `src/workflow/host.ts`, copied check/scope/review/journal modules, `tests/e2e/simple.test.ts`, packed probe scripts/driver, evidence.
**Plan**: dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md §12 R3 / T07 / A21.
**Implementation summary**: durable run engine with journal/checkpoint; G0 preauth; inline task-loop real Red/Green; fresh reviewer port (default public subagents event contract); integration verify; G3/G4/G5; finalizing/completed; host guard changes and submit actions; bounded repair and negative blocked cases.
**Commit**: `9851c1886bcc1ae9072f65877f89cdf0ac71146c`
**Evidence**: workflow-tests.txt 34/34, typecheck.txt, build.txt, packed-simple-probe.txt 9/9 checks, packed-simple-result.json.
**Known boundaries**: Plan goal remains explicit unavailable; serial SDD and workspace are R4; reviewer freshness/digest binding hardening before R4/R6; faux provider for packed probe.
