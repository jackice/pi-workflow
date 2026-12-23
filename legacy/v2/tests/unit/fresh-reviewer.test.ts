import assert from 'node:assert/strict';
import test from 'node:test';
import { runFreshReviewer, type ReviewDelegationResult } from '../../src/execution/fresh-reviewer.ts';
import { reviewSchemaDigest } from '../../src/evidence/review-schema.ts';

const report = { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] };
const attempt = { runId: 'run-1', attemptId: 'attempt-1' };

function delegation(overrides: Partial<ReviewDelegationResult> = {}, onDelegate?: () => void) {
  const state = { calls: 0 };
  return {
    state,
    port: {
      async delegate() {
        state.calls += 1;
        onDelegate?.();
        return {
          status: 'succeeded' as const,
          fresh: true,
          cleanup: 'confirmed' as const,
          attempt,
          schemaDigest: reviewSchemaDigest(),
          structured: report,
          ...overrides,
        };
      },
    },
  };
}

const verifier = (valid = true) => async () => ({ valid, reasons: valid ? [] : ['TAMPERED'] });

test('[H2-04] fresh reviewer accepts a valid report bound to the exact package', async () => {
  const d = delegation();
  const result = await runFreshReviewer({ packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'code', delegation: d.port, verifyPackage: verifier() });
  assert.equal(result.status, 'accepted');
  assert.equal(result.report?.verdict, 'pass');
  assert.equal(d.state.calls, 1);
});

test('[H2-04] reuse, self-review, wrong schema and cleanup unknown are rejected', async () => {
  for (const [overrides, reason] of [
    [{ fresh: false }, 'SELF_OR_REUSED_REVIEW'],
    [{ reused: true }, 'SELF_OR_REUSED_REVIEW'],
    [{ schemaDigest: 'b'.repeat(64) }, 'SCHEMA_MISMATCH'],
    [{ cleanup: 'unknown' as const }, 'CLEANUP_UNKNOWN'],
    [{ status: 'failed' as const }, 'EXECUTION_FAILED'],
  ] as const) {
    const result = await runFreshReviewer({ packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'code', delegation: delegation(overrides).port, verifyPackage: verifier() });
    assert.equal(result.status, 'rejected');
    assert.equal(result.reasons.includes(reason), true, `${reason}: ${result.reasons.join(',')}`);
  }
});

test('[H2-04] package drift before or after execution invalidates the review', async () => {
  let valid = true;
  const before = await runFreshReviewer({ packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'code', delegation: delegation().port, verifyPackage: verifier(false) });
  assert.equal(before.reasons.includes('PACKAGE_DRIFT'), true);
  valid = true;
  const d = delegation({}, () => { valid = false; });
  const after = await runFreshReviewer({ packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'code', delegation: d.port, verifyPackage: async () => ({ valid, reasons: valid ? [] : ['TAMPERED'] }) });
  assert.equal(after.status, 'rejected');
  assert.equal(after.reasons.includes('PACKAGE_DRIFT'), true);
});

test('[H2-04] invalid JSON or contradictory verdict is rejected; document review allows quality N/A', async () => {
  const invalid = await runFreshReviewer({ packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'code', delegation: delegation({ structured: { verdict: 'pass' } }).port, verifyPackage: verifier() });
  assert.equal(invalid.status, 'rejected');
  assert.match(invalid.reasons.join('\n'), /INVALID_REPORT/);

  const contradiction = await runFreshReviewer({
    packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'code', verifyPackage: verifier(),
    delegation: delegation({ structured: { ...report, findings: [{ severity: 'critical', message: 'unsafe' }] } }).port,
  });
  assert.equal(contradiction.status, 'rejected');
  assert.match(contradiction.reasons.join('\n'), /VERDICT_CONTRADICTION/);

  const document = await runFreshReviewer({
    packageRef: '/pkg', packageDigest: 'a'.repeat(64), kind: 'document', verifyPackage: verifier(),
    delegation: delegation({ structured: { ...report, dimensions: { spec: 'pass', quality: 'not_applicable' } } }).port,
  });
  assert.equal(document.status, 'accepted');
});
