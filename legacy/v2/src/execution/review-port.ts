import { parseReviewReport, type Dimension, type ReviewReport } from '../evidence/review-schema.ts';

export type ReviewVerdict = 'pass' | 'fail' | 'blocked';

export interface ReviewRequest {
  readonly runId: string;
  readonly artifactId: string;
  readonly digest: string;
  readonly content: string;
  readonly kind: string;
  readonly reviewer: 'primary' | 'independent';
}

export interface ReviewResult {
  readonly reviewer: string;
  readonly verdict: ReviewVerdict;
  readonly digest: string;
  readonly model: string;
  readonly dimensions: { readonly spec: Dimension; readonly quality: Dimension };
  readonly attemptId: string;
  readonly attemptRunId?: string;
  readonly summary?: string;
  readonly fresh?: boolean;
  readonly reused?: boolean;
  readonly schemaValid?: boolean;
}

export interface ReviewPort {
  review(input: ReviewRequest): Promise<ReviewResult>;
}

export function parseReviewOutput(text: string, kind: 'code' | 'document' = 'code'): ReviewReport | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return undefined; }
  try { return parseReviewReport(parsed, { kind }); } catch { return undefined; }
}


