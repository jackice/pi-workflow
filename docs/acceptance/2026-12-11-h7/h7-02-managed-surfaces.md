# H7-02 Managed Writing / Investigation / Host Dual-Pass

Real model: `openai-codex/gpt-6-luna` (parent); dual-pass reviewers `gpt-6-luna` + `gpt-6.1-sol`.

## Managed Writing

- run mode: `writing`
- Host executed `checkId=writing-check`
- check evidence persisted under `<runDir>/check-evidence`
- final status: `completed`, stage `done`
- evidence: `h7-02/managed-writing/result.json`

## Managed Investigation

- run mode: `plan`
- stages advanced to `done`
- Host executed integration check and persisted evidence
- final status: `completed`
- evidence: `h7-02/managed-investigation/result.json`

## Host Dual-Pass

- two distinct real-model reviewers produced verdicts
- both verdicts were submitted through host `workflow review_artifact`
- host recorded both reviewer results against the same artifact digest
- artifact status: `blocked` because both reviewers returned `fail` on the seeded unsafe plan
- evidence: `h7-02/host-dual-pass/result.json`, `h7-02/dual-pass/*.json`

## Caveat

These runs use the current built bundle. The frozen candidate must be rebuilt and H7-02 rebound before H7-03.
