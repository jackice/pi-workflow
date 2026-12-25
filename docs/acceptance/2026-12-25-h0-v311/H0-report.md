# pi-workflow v3.1.1 — H0 Baseline and Admission Report

Status: **H0-02 external-service option PASS; H0-01 partial; H0-03/H0-04 baseline FAIL; H0-05 packed simple PASS; H0 Exit still NOT_READY for v3.1.1 implementation**.

## Baseline

- Design: `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md` (sha256 `24bf1064…`)
- pi-workflow: `6290b27b54efc5421762ef02aecd95a8a421f033`
- pi-subagents: `74fe63c8ff8032af3cf1c0451f9e793028aee033`
- dotfiles: `a89f0069c0e2441ab5813a6356dd8b22243f500b` (`feat/refactor-pi`)
- pi-approval-gate: `bb4af819f42e4bc11cdc6d7687595b90a377e900`
- Pi 1.9.1, Node v25.9.0, Bun 1.3.14, Git 2.55.0, Python 3.14.7
- Evidence manifest: `docs/acceptance/2026-12-25-h0-v311/manifest.json`

## H0-01 Skill capability probe — observations (not a full PASS)

Evidence: `probes/h0-01-skills.json`

Public Pi API `loadSkills` + `formatSkillsForPrompt` works in an isolated agentDir/project:

- `fixture-skill`, `last30days`, `optional-skill`, and trusted project `project-skill` are visible in the native catalog with user/project source metadata.
- Formatting includes fixture/last30days; fixture resource `references/guide.md` is readable; `last30days.py --resolve-save-dir` exits 0 and prints `/Users/jackice/Documents/Last30Days`; fixture script execution exits 0.
- Existing `pi-subagents` resolver gaps found:
  - `inheritSkills` defaults to `false` in `parseAgentMarkdown`; v3.1.1 requires default `true`.
  - Missing optional skill currently throws `SKILL_NOT_FOUND`; requires diagnostic without blocking unrelated tasks.
  - Requiring `last30days` fails because `references/research-runbook.md` exceeds the 32 KiB per-resource limit (`SKILL_RESOURCE_TOO_LARGE`); on-demand/inherited resource semantics required by v3.1.1 are not available.
  - Required missing correctly rejects (`required skill not found`); digest changes after fixture resource edit; explicit `inheritSkills: false` is accepted.
- `last30days` live research execution is NOT_RUN in H0-01 (network/credential authorization is separate per §15.4).

## H0-02 Research script isolation — external-service route PASS

Evidence: `probes/h0-02-script-isolation.json`

- Current v3 workflow guard blocks bash in Plan/idle entirely; there is no safe script-execution seam.
- Direct script execution in an isolated temp Git repo:
  - `--project-write` created `pwned.txt`
  - `--outside-write` created `../outside/escape.txt`
  - `--subprocess-write` created `child-pwned.txt` from a child process
  - `--sleep` required forced SIGTERM at 500 ms
- Therefore local bash research scripts remain disallowed without isolation; per user decision, use the verified external research service instead of opening arbitrary bash.

### External research service re-probe — PASS

Evidence: `probes/h0-02-external-research.json`

Using `@jackice/pi-sources` Surf wrapper (`pi-sources-surf read https://pi.dev/roam`) as the external research service:

- Real page read completed (URL/title/content, 3689 bytes, content SHA-256 recorded, source URL traceable).
- Research cwd and temp project remained clean; project git status unchanged; no `pwned.txt`.
- Loopback host rejected (`blocked_host`); unexpected arguments rejected (`--shell`).
- Host guard blocks `bash` and arbitrary `surf_tool`; allows `surf_read` / `surf_oracle_ask` (without local file/github access); `surf_oracle_ask` file/github access is blocked.
- Verdict: **PASS** for the external-service isolation route. Last30days local script remains blocked/failed under the no-sandbox rule; external service is the approved research route.

## H0-03 Native/Auto/request identity probe — baseline FAIL

Evidence: `probes/h0-03-04-host.json`

Using production installed bundle `72b976ed…` with a mock packed host:

- Default `before_agent_start` injects `## Workflow: chat (auto)`; **Native bypass is absent** (`nativeBypassDefault:false`, `nativeDefaultViolation:true`).
- Request identity currently includes leaf+text; duplicate same-leaf event is rejected, same text with a new leaf is accepted. Design requires host real request identity and no text-hash-only identity.
- Separate Auto pending route is not implemented; `autoPendingNotImplemented:true`.
- Same-batch select/write barrier is covered by existing e2e tests, but the new Native/Auto contract is not implemented.
- Verdict: **FAIL** for v3.1.1 baseline.

## H0-04 G0 interactive authorization/recovery probe — baseline FAIL

Evidence: `probes/h0-03-04-host.json`

- No-preauth managed `workflow.select` returns explicit error; there is **no interactive awaiting-approval path** (`interactiveAwaitingApproval:false`).
- Model `workflow cancel` is accepted and cancels the active run (`modelCancelAllowed:true`, status `cancelled`), violating the v3.1.1 rule that models cannot exit quality constraints/cancel on their own.
- Verdict: **FAIL** for v3.1.1 baseline.

## H0-05 Packed cross-package chain probe — partial PASS with blockers/regression noted

Evidence:
- `probes/h0-05-packed-r3.json` — initial run without loading approval-gate failed (`GATE_LEASE_UNAVAILABLE:GATE_LEASE_TIMEOUT`, then `expected phase=red`).
- `probes/h0-05-packed-r3-gate.json` — rerun with `@jackice/pi-approval-gate` loaded and `PI_APPROVAL_ACTIVITY=1`: `allPassed:true`, run completed, red/green/integration check records, 2 reviews, workflow/write calls all successful.

Interpretation:
- Workflow + subagents + gate + Pi packed simple red/green/reviewer chain is reachable when gate activity is loaded.
- The first failure identifies a harness wiring requirement: packed H0/H1 probes must load approval-gate and enable activity; cannot test gated checks without it.
- Remaining H0-05 subitems (role/delegate/wait/worktree, failure repair, interrupt recovery, missing workspace, wrong digest, stale review negatives) are not re-run in this H0 batch; existing R4/R7 evidence is historical/prior baseline and must be rebound to v3.1.1 candidates before H0 exit.

## H0 Exit conclusion

H0 **NOT_READY for full v3.1.1 implementation**. External-service research route (H0-02 option B) is verified PASS; large resolver gaps remain in H0-01, and H0-03/H0-04 still fail because v3.1.1 Native/Auto/G0 semantics are not implemented yet. H0-05 packed simple chain passes with approval-gate loaded; broader delegate/worktree/repair/interrupt negatives remain to re-run. Next implementation path: keep external Surf research route, implement H1 native capability/Skill resolver changes, then H3 Native/Auto/G0, then rerun H0/H1 acceptance.

No product source was changed by this H0 batch; only acceptance probe scripts/results were created (untracked).
