import { createHash } from 'node:crypto';
import { canonicalJson } from './digest.ts';

export type Dimension = 'pass' | 'fail' | 'not_applicable';
export type Verdict = 'pass' | 'fail' | 'blocked';

export interface ReviewFinding {
  readonly id: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly message: string;
  readonly evidenceRefs: readonly string[];
  readonly file?: string;
  readonly line?: number;
}

export interface ReviewReport {
  readonly version: 1;
  readonly verdict: Verdict;
  readonly dimensions: { readonly spec: Dimension; readonly quality: Dimension };
  readonly summary: string;
  readonly findings: readonly ReviewFinding[];
  readonly coverage: readonly string[];
  readonly reviewedPackageDigest: string;
}

export const REVIEW_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['version', 'verdict', 'dimensions', 'summary', 'findings', 'coverage', 'reviewedPackageDigest'],
  properties: {
    version: { const: 1 },
    verdict: { enum: ['pass', 'fail', 'blocked'] },
    dimensions: {
      type: 'object',
      additionalProperties: false,
      required: ['spec', 'quality'],
      properties: {
        spec: { enum: ['pass', 'fail', 'not_applicable'] },
        quality: { enum: ['pass', 'fail', 'not_applicable'] },
      },
    },
    summary: { type: 'string', minLength: 1, maxLength: 4000 },
    reviewedPackageDigest: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    coverage: { type: 'array', maxItems: 1000, items: { type: 'string', minLength: 1, maxLength: 1024 } },
    findings: {
      type: 'array',
      maxItems: 200,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'severity', 'message', 'evidenceRefs'],
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 128 },
          severity: { enum: ['critical', 'high', 'medium', 'low'] },
          message: { type: 'string', minLength: 1, maxLength: 4000 },
          evidenceRefs: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 1024 } },
          file: { type: 'string', maxLength: 1024 },
          line: { type: 'integer', minimum: 0 },
        },
      },
    },
  },
} as const);

export function reviewSchemaDigest(): string {
  return createHash('sha256').update(canonicalJson(REVIEW_SCHEMA)).digest('hex');
}

export type ReviewReportErrorCode = 'INVALID_REPORT' | 'DIMENSION_REQUIRED' | 'VERDICT_CONTRADICTION';

export class ReviewReportError extends Error {
  readonly code: ReviewReportErrorCode;

  constructor(code: ReviewReportErrorCode, message: string) {
    super(message);
    this.name = 'ReviewReportError';
    this.code = code;
  }
}

const REPORT_KEYS = new Set(['version', 'verdict', 'dimensions', 'summary', 'findings', 'coverage', 'reviewedPackageDigest']);
const DIMENSION_KEYS = new Set(['spec', 'quality']);
const FINDING_KEYS = new Set(['id', 'severity', 'message', 'evidenceRefs', 'file', 'line']);
const DIMENSIONS: readonly string[] = ['pass', 'fail', 'not_applicable'];
const SEVERITIES: readonly string[] = ['critical', 'high', 'medium', 'low'];

function fail(message: string): never {
  throw new ReviewReportError('INVALID_REPORT', message);
}

export function parseReviewReport(input: unknown, options: { kind?: 'code' | 'document' } = {}): ReviewReport {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) fail('report must be an object');
  const value = input as Record<string, unknown>;
  for (const key of Object.keys(value)) if (!REPORT_KEYS.has(key)) fail(`unexpected report field ${key}`);
  if (value.version !== 1) fail('version must be 1');
  if (value.verdict !== 'pass' && value.verdict !== 'fail' && value.verdict !== 'blocked') fail('verdict is invalid');
  if (value.dimensions === null || typeof value.dimensions !== 'object') fail('dimensions must be an object');
  const dimensions = value.dimensions as Record<string, unknown>;
  for (const key of Object.keys(dimensions)) if (!DIMENSION_KEYS.has(key)) fail(`unexpected dimension ${key}`);
  for (const key of ['spec', 'quality']) {
    if (typeof dimensions[key] !== 'string' || !DIMENSIONS.includes(dimensions[key] as string)) fail(`dimension ${key} is invalid`);
  }
  if (options.kind !== 'document' && (dimensions.spec === 'not_applicable' || dimensions.quality === 'not_applicable')) {
    throw new ReviewReportError('DIMENSION_REQUIRED', 'code review requires both spec and quality dimensions');
  }
  if (typeof value.summary !== 'string' || value.summary.length === 0 || value.summary.length > 4000) fail('summary is invalid');
  if (typeof value.reviewedPackageDigest !== 'string' || !/^[0-9a-f]{64}$/u.test(value.reviewedPackageDigest)) fail('reviewedPackageDigest must be a sha256 hex digest');
  if (!Array.isArray(value.coverage) || value.coverage.length > 1000 || value.coverage.some((entry) => typeof entry !== 'string' || entry.length === 0 || entry.length > 1024)) fail('coverage must be an array of path strings');
  if (!Array.isArray(value.findings) || value.findings.length > 200) fail('findings must be an array of at most 200');
  const findingIds = new Set<string>();
  const findings: ReviewFinding[] = value.findings.map((item) => {
    if (item === null || typeof item !== 'object') fail('finding must be an object');
    const finding = item as Record<string, unknown>;
    for (const key of Object.keys(finding)) if (!FINDING_KEYS.has(key)) fail(`unexpected finding field ${key}`);
    if (typeof finding.id !== 'string' || finding.id.length === 0 || finding.id.length > 128) fail('finding id is invalid');
    if (findingIds.has(finding.id)) fail(`duplicate finding id ${finding.id}`);
    findingIds.add(finding.id);
    if (typeof finding.severity !== 'string' || !SEVERITIES.includes(finding.severity)) fail('finding severity is invalid');
    if (typeof finding.message !== 'string' || finding.message.length === 0 || finding.message.length > 4000) fail('finding message is invalid');
    if (!Array.isArray(finding.evidenceRefs) || finding.evidenceRefs.length > 100 || finding.evidenceRefs.some((entry) => typeof entry !== 'string' || entry.length === 0 || entry.length > 1024)) fail('finding evidenceRefs is invalid');
    if (finding.file !== undefined && (typeof finding.file !== 'string' || finding.file.length > 1024)) fail('finding file is invalid');
    if (finding.line !== undefined && (!Number.isSafeInteger(finding.line) || (finding.line as number) < 0)) fail('finding line is invalid');
    return {
      id: finding.id,
      severity: finding.severity as ReviewFinding['severity'],
      message: finding.message,
      evidenceRefs: finding.evidenceRefs as string[],
      ...(typeof finding.file === 'string' ? { file: finding.file } : {}),
      ...(typeof finding.line === 'number' ? { line: finding.line } : {}),
    };
  });
  if (value.verdict === 'pass' && findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high')) {
    throw new ReviewReportError('VERDICT_CONTRADICTION', 'pass verdict contradicts critical/high findings');
  }
  if (value.verdict === 'pass') {
    if (dimensions.spec !== 'pass') throw new ReviewReportError('VERDICT_CONTRADICTION', 'pass verdict requires spec pass');
    if (options.kind !== 'document' ? dimensions.quality !== 'pass' : dimensions.quality === 'fail') {
      throw new ReviewReportError('VERDICT_CONTRADICTION', 'pass verdict contradicts failing quality dimension');
    }
  }
  return {
    version: 1,
    verdict: value.verdict,
    dimensions: { spec: dimensions.spec as Dimension, quality: dimensions.quality as Dimension },
    summary: value.summary,
    findings,
    coverage: value.coverage as string[],
    reviewedPackageDigest: value.reviewedPackageDigest,
  };
}
