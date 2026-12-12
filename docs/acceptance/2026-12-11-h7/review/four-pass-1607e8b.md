# H7-03 Four-Pass Review — Candidate 1607e8b

Verdict: **NOT_READY** (4/4). No P0.

## P1

1. Long-task evidence is not a ≥300s real-provenance task; `long-feature` is the same simple fixture renamed, 33.6s, faux parent input 0.
2. Routing evidence was generated from an uncommitted fixture (`maxTurns:1`, `allowed:["chat","investigation"]`); committed fixture had `0`/`["chat"]`.
3. Managed Investigation result is `checkEvidence:false`, `allPassed:false`, yet H7-02 is PASS and docs claim check evidence.
4. G5 `integrations.every` evaluates all historical evidence; one failed check permanently blocks later passing retries. Need latest per checkId/attempt.
5. Plan/Investigation completion no longer executes configured integration checks (regression).
6. A failed integration check leaves `pendingHandoff`/`consumedHandoff` set, so the run cannot recover/retry.
7. Managed Writing completion relies on in-memory drafts; no durable artifact, `restoreRun` cannot rehydrate drafts.
8. Reviews are self-attested: `review_artifact` accepts any reviewer string/verdict; standard writing allows self-review; host dual `sameArtifact` compares constants.
9. Check evidence is not bound to Gate lease/workspace claim; no-op lease when Gate absent; `run_check` allowed in coding runs in `ctx.cwd`.
10. Routing `expectedGate` is never enforced; `unacceptable` values do not map to actual outcomes.
11. Validator environment is optional/incomplete; only workflow package compared; `environment.bundles.subagents` uses tarball hash not bundle hash.
12. Abnormal probe requires `completed && blocked`, so `allPassed` can never be true.

## P2

- `readGateChecks` drops `expectedExitCodes`/`assertionFailure` (verify current code).
- `checks.json` digest bound before validation; malformed file can permanently bind.
- Complex writing G4 review evidence never populated from drafts.
- Chat default runs after custom override is installed.
- Managed check evidence not archived in evidence root.

## Verified

- 26 manifest hashes, 4 candidate tarballs, frozen160 results, H7-01 refreshed architecture/performance, candidate 1607e8b/bundle fb49d60c all match.
- Tests 222/222; tsc pass; preflight ok.
