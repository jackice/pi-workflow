# H7-03 Independent Candidate Review

- Verdict: **BLOCKED**
- Reviewer: H7CandidateReview (read-only, independent)
- Date: 2026-12-08

## P1 Findings

1. **Fixture not packed**: `scripts/h7-managed-sdd.mjs` imports `src/execution/serial-sdd.ts`; `bundle/index.js` does not include `runSerialSdd`/`runComplexSdd`; direct fixtures use `--no-extensions`. H7-02 did not exercise the packed workflow product (gate/approval/annotate).
2. **Review parsing**: prior implementation scanned first `verdict` in raw JSONL; reviewer could read prior session output. Fixed in follow-up by parsing final assistant JSON with `version:1`, isolated reviewer session dir, read-only tools.
3. **Predecessor dependency**: original B Red test did not assert A's add fix; rebuilt Red could pass without A artifacts. Fixed by asserting `add(2,3)===5` and requiring `MULTIPLY_MISSING`.
4. **Usage undercount**: scripts kept last usage event; corrected to sum all `message_end` assistant usage. Real cost approximately `$0.028` managed + `$0.003` direct, not `$0.0065/$0.00046`.
5. **Head/provenance mismatch**: manifest pinned subagents `7df72bb`, but real fixture used post-fix `26a8f29`; bundle hashes absent.
6. **Production state**: production had post-fix bundle without H7 evidence. Restored H6 bundle `436d9401...`; H7-04 remains NOT_RUN.

## Decision

H7-02 cannot be PASS until the real model SDD fixture runs through the packed workflow product (or an explicit `runComplexSdd`/`runFreshReviewer` host path) with bound bundle hashes, clean-tree tests, and complete usage. H7-03 FAIL.
