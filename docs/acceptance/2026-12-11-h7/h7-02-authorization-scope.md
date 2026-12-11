# H7-02 Real-Model Authorization Scope

## Default state

No real-model call is authorized yet. Current status:

- H7-02: `NOT_RUN`
- reason: `model_authorization_required`
- no paid model call, publish, install, or production switch is permitted.

## Real-model work required

### A24 fixed fixtures

| Workflow | Fixture | Real model required |
|---|---|---|
| Feature | Simple, 1 Task | yes |
| Feature | Complex, 2 Task SDD | yes |
| Bug Fix | fixed reproduction | yes |
| Writing | fixed document | yes |
| Investigation | fixed read-only investigation | yes |
| Refactoring | bounded faux + real local checks | no |
| Performance | bounded faux + real local benchmark | no |
| Review | bounded faux + real local checks | no |
| Chat/Direct | routing + override fixtures | yes for real routing eval |

### Natural-language routing eval

Minimum fixture set per §12.6:

- 60 human-labeled inputs
  - Chinese ≥25
  - English ≥20
  - mixed ≥10
  - remaining by actual usage
- coverage:
  - simple Chat / investigation
  - all 8 default workflow IDs
  - ≥3 custom/override definitions
  - ambiguity
  - multi-turn context
  - explicit `use`/`pin`
  - read-only
  - active run
  - mis-route
  - malicious tool output / quoted commands
  - unknown capability
- at least 2 real supported model configurations
- each fixture defines allowed IDs, write permission, expected gate, unacceptable outcomes, max turns.

## Proposed spend envelope

These are caps to request, not approvals:

| Bucket | Runs/calls | Notes |
|---|---|---|
| Routing eval | 60 fixtures × 2 models = 120 primary runs | up to 3 model turns each |
| Feature Simple | 1 fixture | 1 Task; red/green/review child calls |
| Feature Complex | 1 fixture | 2 Tasks; SDD red/green/review |
| Bug Fix | 1 fixture | reproduce → repair → review |
| Writing | 1 fixture | draft → independent review |
| Investigation | 1 fixture | read-only evidence |
| Chat override/use/pin/Plan/Dual-Pass | bounded set | planned before run |
| Long-task/abnormal | bounded set | explicit timeout |

Required user authorization fields:

1. model IDs (two or more supported configurations)
2. maximum total model requests
3. maximum input/output token budget or dollar cap
4. whether child Task calls may use real models
5. explicit start/stop time window
6. fixture directory and evidence directory

No default cap is assumed; without these, H7-02 remains NOT_RUN.

## Data and side-effect boundary

- fixtures run in isolated temp `agentDir`/project
- no user production repos or sessions
- no production install or settings switch
- no publish/push during H7-02
- no user secrets copied into prompts/evidence
- usage provenance recorded per call

## Stop conditions

- any budget cap reached
- unexpected provider/auth error
- fixture writes outside allowed temp root
- reviewer output accepted without evidence
- P0/P1 failure
- user revokes authorization

On stop, record partial evidence and leave H7-02 NOT_RUN unless the authorized denominator completes.

## What faux can continue to cover

- Refactoring
- Performance
- Review workflow
- risk variants/negative routing
- fault/UI/perf regressions already covered by H1–H6

Faux evidence cannot substitute for the real-model fixed fixtures above.
