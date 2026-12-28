# H7 v3.1.1 Candidate T20 Independent Review Handoff

## Review Handoff

**Goal**
- 独立只读终审 pi-workflow v3.1.1 candidate（source `a974fbb49b826e6bae199125e572c4b92d9e0c75`，bundle `c4c70d73...`），判断证据是否完整、真实、可复跑，H4/H5/H6/preflight/T17/T18/T19/Q20 是否满足 candidate 门禁，输出 READY/NOT_READY 与 P0/P1 findings。

**Scope**
- Candidate manifest: `docs/acceptance/2026-12-25-h7-v311/candidate.json`
- Preflight: `docs/acceptance/2026-12-25-h7-v311/preflight.json` + `preflight/evidence/*`
- Evidence:
  - H4/H5 closure: `docs/acceptance/2026-12-25-h4-h5-v311/H4-H5-report.md`, `H4-H5-review-closure.md`
  - H6: `docs/acceptance/2026-12-25-h6-v311/H6-report.md`, `probes/h6-packed-matrix.json`, `probes/full-variants/result.json`
  - T17: `probes/t17-validator.json` (28/28 PASS, source a974fbb)
  - T18: `probes/t18-install-drill.json` (all checks PASS, source a974fbb)
  - T19 real model: `probes/t19-real-model.json` (9/9 PASS, model `opencode-go/deepseek-v4.1-flash`, env bundle hash c4c70d...)
  - T19 initial/failure provenance: `probes/t19-real-model-initial.json`, `probes/failures/*`
  - Model authorization: `model-authorization.md`
  - Q20: `probes/q20-evidence.json`
  - T17/T18/T19/Q20 evidence entries in candidate manifest
- Source: `src/workflow/*.ts`, `index.ts`, `workflows/*.yaml`, `scripts/h7-v311-preflight.mjs`, `scripts/h7-v311-real-model.mjs`, tests.
- Out of scope: production installation/publish/release; candidate only.

**Plan Basis**
- `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md` H7/T17-T20/Q20 requirements, candidate validator rules, real-model authorization requirements, no fake evidence.
- Candidate validator: `scripts/validate.mjs --phase candidate --manifest docs/acceptance/2026-12-25-h7-v311/candidate.json` currently only missing T20 independent READY review + independentReview field.

**Known state / prior reviews**
- H4/H5 third independent review PASS (0 P0/P1/P2), see `docs/acceptance/2026-12-25-h4-h5-v311/H4-H5-review-closure.md`.
- H6 full 24/24 packed matrix PASS; H1/H2/H3 Exit YES; preflight validator ok=true 45/45.
- T19 initial run 7/9 PASS: feature-complex failed ACCEPTANCE_UNCOVERED:A1 (planner acceptance ID format), review failed REVIEW_FINDING_RETENTION_MISSING (initial prompt lacked coverage instruction); runner prompts fixed, retry consumed 70 assistant messages and all 9 pass merged into `t19-real-model.json`. Must be transparent: total observed assistant messages 239 across initial/smoke/interrupted/retry; user selected model `opencode-go/deepseek-flash`, mapped to configured `opencode-go/deepseek-v4.1-flash`; caps 200/120; no production/publish.
- Candidate manifest currently has 49/50 required IDs (T20 pending) and 82 evidence entries; `realModelAuthorization` models `[opencode-go/deepseek-v4.1-flash]`; environment 9 T18 roleBindings matches T18 report and workflows/configDigest match T18.

**Requested output**
- Read-only; do not modify files.
- Conclusion READY or NOT_READY; P0/P1/P2 findings with file:line/evidence/impact; verified items; note any residual nonblocking issues. Use Chinese.
