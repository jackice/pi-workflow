# H7-03 Four-Pass Review — Candidate 26f939a

Verdict: **NOT_READY** (4/4 reviewers). No P0.

## P1

1. `/workflow start` drops first goal token when no risk flag.
   - `src/integrations/host.ts:567-571`; `riskFlag=-1` makes `index !== riskFlag+1` exclude index 0.
   - Evidence: managed-writing goal `an offline recovery note`; managed-investigation goal `the offline recovery failure`.

2. Non-coding completion accepts failed or stale check evidence.
   - `src/integrations/host.ts:1227-1255` only checks `checks.length > 0`.
   - G5 plan branch does not require integration.
   - G5 uses only the last integration check; a later pass can supersede an earlier failure.

3. Host Dual-Pass verdicts are from a different artifact.
   - `probes/h7-02-host-dual-pass.mjs` reads `dual-pass/*.json` verdicts from artifact `b193d6fc…` and applies them to host artifact `0eca8c42…`.
   - Reviewers never saw the host artifact.

4. H7-02 non-SDD evidence lacks candidate bundle binding.
   - routing/chat-plan/managed-writing/managed-investigation/host-dual-pass results record no bundle/candidate hashes.
   - Direct dual-pass does not load the workflow bundle at all, so “all probes loaded frozen26 tarballs” is false.

5. Routing contract fields are not enforced.
   - `probes/h7-02-routing-run.mjs:58` ignores `unacceptable`, `expectedGate`, `maxTurns`.
   - Coverage lacks active-run/mis-route/pin; 61/61 is overbroad.

6. H7-02 long-task/abnormal real-model evidence missing.

7. H7-01 architecture/performance evidence predates 26f939a; `preflight.json`, `validator.json`, `h7-01.md` are stale.

## P2

- `checks.json` digest is not revalidated at completion when evidence already exists.
- Missing Gate client falls back to no-op lease instead of fail-closed or explicit N/A.
- G5 integration predicate ignores `expectedExitCodes`.
- Plan completion requires check evidence while G5 plan does not.
- Probe `rpc` ignores `success:false`; some recorded steps had failed prompts.
- Validator environment identity is optional and only compares workflow package; subagents/gate/todo and bundle semantics unchecked.
- `dual-pass` `sameArtifact` is tautological.
- Chat-plan does not assert selection source.
- Managed writing standard-risk review is self-review.
