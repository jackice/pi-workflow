import { parseReviewReport, ReviewReportError, reviewSchemaDigest, type ReviewReport } from '../evidence/review-schema.ts';

export interface ReviewAttemptRef {
  readonly runId: string;
  readonly attemptId: string;
}

export interface ReviewDelegationResult {
  readonly status: 'succeeded' | 'failed' | 'unknown';
  readonly fresh: boolean;
  readonly reused?: boolean;
  readonly cleanup: 'confirmed' | 'unknown';
  readonly attempt: ReviewAttemptRef;
  readonly schemaDigest?: string;
  readonly structured?: unknown;
}

export interface ReviewDelegationPort {
  delegate(input: {
    packageRef: string;
    packageDigest: string;
    schemaDigest: string;
    kind: 'code' | 'document';
  }): Promise<ReviewDelegationResult>;
}

export interface FreshReviewResult {
  readonly status: 'accepted' | 'rejected';
  readonly reasons: readonly string[];
  readonly report?: ReviewReport;
  readonly attempt?: ReviewAttemptRef;
  readonly fresh?: boolean;
  readonly reused?: boolean;
  readonly cleanup?: 'confirmed' | 'unknown';
}

/**
 * Fresh reviewer：新 AgentSession、只读工具、caller schema；不接受 reuse/resume/followUp/自审。
 * 结果必须绑定原 package digest，执行成功且 cleanup confirmed 才有资格。
 */
export async function runFreshReviewer(input: {
  packageRef: string;
  packageDigest: string;
  kind: 'code' | 'document';
  delegation: ReviewDelegationPort;
  verifyPackage: (ref: string, digest: string) => Promise<{ valid: boolean; reasons: readonly string[] }>;
}): Promise<FreshReviewResult> {
  const before = await input.verifyPackage(input.packageRef, input.packageDigest);
  if (!before.valid) return { status: 'rejected', reasons: ['PACKAGE_DRIFT', ...before.reasons] };
  const schemaDigest = reviewSchemaDigest();
  const result = await input.delegation.delegate({
    packageRef: input.packageRef,
    packageDigest: input.packageDigest,
    schemaDigest,
    kind: input.kind,
  });
  const fresh = result.fresh === true;
  const reused = result.reused === true;
  if (!fresh || reused) {
    return { status: 'rejected', reasons: ['SELF_OR_REUSED_REVIEW'], attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
  }
  if (result.status !== 'succeeded') return { status: 'rejected', reasons: [`EXECUTION_${result.status.toUpperCase()}`], attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
  if (result.cleanup !== 'confirmed') return { status: 'rejected', reasons: ['CLEANUP_UNKNOWN'], attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
  if (result.schemaDigest !== schemaDigest) return { status: 'rejected', reasons: ['SCHEMA_MISMATCH'], attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
  let report: ReviewReport;
  try {
    report = parseReviewReport(result.structured, { kind: input.kind });
  } catch (error) {
    const code = error instanceof ReviewReportError ? error.code : 'INVALID_REPORT';
    return { status: 'rejected', reasons: [`${code}:${error instanceof Error ? error.message : String(error)}`], attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
  }
  const after = await input.verifyPackage(input.packageRef, input.packageDigest);
  if (!after.valid) return { status: 'rejected', reasons: ['PACKAGE_DRIFT', ...after.reasons], attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
  return { status: 'accepted', reasons: [], report, attempt: result.attempt, fresh, reused, cleanup: result.cleanup };
}
