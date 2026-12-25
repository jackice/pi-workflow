import test from 'node:test';
import assert from 'node:assert/strict';
import { greenPassed, redAssertionObserved, type CheckEvidenceView } from '../../src/workflow/check-report.ts';
import type { CheckDefinition } from '../../src/workflow/check.ts';
import { parseReviewReport, ReviewReportError } from '../../src/workflow/review-schema.ts';

const check = {
  id: 'unit', expectedExitCodes: [0], redExpectedExitCodes: [1],
  regression: { id: 'reg', expectedFailure: 'broken', testInputs: ['test/x.mjs'] },
  report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'adds' },
} as unknown as CheckDefinition;

function evidence(overrides: Partial<CheckEvidenceView>): CheckEvidenceView {
  return { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 0, stderr: '', ...overrides };
}

test('[H5/Q12] zero tests, skipped/error reports, stale reports and assertion weakening are not PASS', () => {
  const emptyReport = { format: 'tap' as const, path: '.test-output/unit.tap', digest: '', stale: false, cases: [], parseError: 'REPORT_EMPTY' };
  assert.equal(greenPassed(evidence({ report: emptyReport }), check), false);
  assert.equal(redAssertionObserved(evidence({ exitCode: 1, report: emptyReport }), check), false);
  const skippedReport = { format: 'tap' as const, path: 'p', digest: '', stale: false, cases: [{ name: 'adds', status: 'skipped' as const }] };
  assert.equal(greenPassed(evidence({ report: skippedReport }), check), false);
  const staleReport = { format: 'tap' as const, path: 'p', digest: '', stale: true, cases: [{ name: 'adds', status: 'passed' as const }] };
  assert.equal(greenPassed(evidence({ report: staleReport }), check), false);
  const wrongFailure = { format: 'tap' as const, path: 'p', digest: '', stale: false, cases: [{ name: 'adds', status: 'failed' as const, message: 'different failure' }] };
  assert.equal(redAssertionObserved(evidence({ exitCode: 1, report: wrongFailure }), check), false);
  const validGreen = { format: 'tap' as const, path: 'p', digest: '', stale: false, cases: [{ name: 'adds', status: 'passed' as const }] };
  assert.equal(greenPassed(evidence({ report: validGreen }), check), true);
});

test('[H5/Q13] pseudo PASS with hidden high-severity findings or failed dimensions is rejected', () => {
  const base = {
    version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['target'], reviewedPackageDigest: 'a'.repeat(64),
  };
  assert.doesNotThrow(() => parseReviewReport(base));
  assert.throws(() => parseReviewReport({ ...base, findings: [{ id: 'f1', severity: 'high', message: 'bad', evidenceRefs: ['x'] }] }), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
  assert.throws(() => parseReviewReport({ ...base, dimensions: { spec: 'fail', quality: 'pass' } }), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
  assert.throws(() => parseReviewReport({ ...base, findings: [{ id: 'f1', severity: 'critical', message: 'bad', evidenceRefs: ['x'] }] }), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
});
