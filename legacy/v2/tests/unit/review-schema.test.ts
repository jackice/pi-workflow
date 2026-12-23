import assert from 'node:assert/strict';
import test from 'node:test';
import { ReviewReportError, parseReviewReport, reviewSchemaDigest } from '../../src/evidence/review-schema.ts';

const report = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  verdict: 'pass',
  dimensions: { spec: 'pass', quality: 'pass' },
  summary: 'looks correct',
  findings: [],
  ...overrides,
});

test('[H2-04] review report schema is strict and bounded', () => {
  assert.equal(parseReviewReport(report()).verdict, 'pass');
  assert.throws(() => parseReviewReport(report({ extra: true })), (error: unknown) => error instanceof ReviewReportError && error.code === 'INVALID_REPORT');
  assert.throws(() => parseReviewReport(report({ verdict: 'ok' })), ReviewReportError);
  assert.throws(() => parseReviewReport(report({ dimensions: { spec: 'pass' } })), ReviewReportError);
  assert.throws(() => parseReviewReport(report({ findings: [{ severity: 'high', message: '', file: 'a' }] })), ReviewReportError);
  assert.throws(() => parseReviewReport(report({ findings: [{ severity: 'urgent', message: 'x' }] })), ReviewReportError);
});

test('[H2-04] code review requires both dimensions; document review may mark quality N/A', () => {
  assert.throws(() => parseReviewReport(report({ dimensions: { spec: 'pass', quality: 'not_applicable' } }), { kind: 'code' }), (error: unknown) => error instanceof ReviewReportError && error.code === 'DIMENSION_REQUIRED');
  assert.equal(parseReviewReport(report({ dimensions: { spec: 'pass', quality: 'not_applicable' } }), { kind: 'document' }).verdict, 'pass');
});

test('[H2-04] pass with high or critical findings is a contradiction', () => {
  const contradiction = report({ findings: [{ severity: 'critical', message: 'unsafe' }] });
  assert.throws(() => parseReviewReport(contradiction), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
  assert.equal(parseReviewReport(report({ verdict: 'fail', findings: [{ severity: 'high', message: 'issue' }] })).verdict, 'fail');
  assert.throws(() => parseReviewReport(report({ dimensions: { spec: 'fail', quality: 'pass' } })), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
  assert.throws(() => parseReviewReport(report({ dimensions: { spec: 'pass', quality: 'fail' } })), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
  assert.throws(() => parseReviewReport(report({ dimensions: { spec: 'pass', quality: 'fail' } }), { kind: 'document' }), (error: unknown) => error instanceof ReviewReportError && error.code === 'VERDICT_CONTRADICTION');
});

test('[H2-04] schema digest is stable and caller-schema bound', () => {
  assert.match(reviewSchemaDigest(), /^[0-9a-f]{64}$/);
  assert.equal(reviewSchemaDigest(), reviewSchemaDigest());
});
