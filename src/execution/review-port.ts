import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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

function reviewPrompt(input: ReviewRequest): string {
  const isDocument = input.kind === 'writing' || input.kind === 'investigation' || input.kind === 'spec';
  const rubric = input.kind === 'writing'
    ? 'Accept only if the note includes preconditions, concrete steps, verification, rollback, and explicit approval. Fail unsafe or incomplete recovery.'
    : input.kind === 'investigation'
      ? 'Accept if the report states the question, evidence, findings, confidence, limitations, and recommendations, and labels claims as established, observed, or not established. Fail only if it asserts unproven idempotence, omits limitations, or makes unsupported claims. Do not fail merely because external production traces are unavailable when the report explicitly labels that limitation.'
      : 'Accept only if the artifact is internally consistent and has no unsupported claims.';
  return [
    `You are an independent reviewer for a ${input.kind} artifact.`,
    rubric,
    `Return JSON only with exactly: {"version":1,"verdict":"pass|fail|blocked","dimensions":{"spec":"pass|fail${isDocument ? '|not_applicable' : ''}","quality":"pass|fail|not_applicable"},"summary":string,"findings":[{"severity":"critical|high|medium|low","message":"..."}]}`,
    'A pass verdict requires spec=pass; for code reviews quality must also be pass. Pass with critical or high findings is invalid.',
    'Do not edit files. Do not run commands.',
    '',
    input.content,
  ].join('\n');
}

/** Host-issued reviewer: the caller never supplies a reviewer name or verdict. */
export function createLocalReviewPort(options: {
  agentDir: string;
  model?: string;
  models?: { primary?: string; independent?: string };
  bin?: string;
  timeoutMs?: number;
}): ReviewPort {
  return {
    async review(input) {
      const model = options.models?.[input.reviewer] ?? options.model;
      if (model === undefined) throw new Error('REVIEW_MODEL_MISSING');
      const root = mkdtempSync(path.join(tmpdir(), 'pi-review-'));
      const bin = options.bin ?? process.env.PI_BIN ?? 'pi';
      try {
        const { promise, resolve, reject } = Promise.withResolvers<string>();
        const child = spawn(bin, [
          '--agent-dir', options.agentDir,
          '--session-dir', path.join(root, 'sessions'),
          '--no-extensions', '--no-tools', '--no-skills',
          '--no-prompt-templates', '--no-themes', '--no-context-files',
            '--model', model, '-p', reviewPrompt(input),
        ], { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('REVIEW_TIMEOUT')); }, options.timeoutMs ?? 180_000);
        child.on('error', (error) => { clearTimeout(timer); reject(error); });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) reject(new Error(`REVIEW_FAILED:${code}:${stderr.slice(-500)}`));
          else resolve(stdout);
        });
        const output = await promise;
        const reviewKind = input.kind === 'writing' || input.kind === 'investigation' || input.kind === 'spec' ? 'document' : 'code';
        const parsed = parseReviewOutput(output, reviewKind);
        if (parsed === undefined) throw new Error('REVIEW_OUTPUT_INVALID');
        const attemptId = createHash('sha256').update(`${input.runId}:${input.artifactId}:${input.digest}:${model}:${output}`).digest('hex').slice(0, 32);
        return { reviewer: `${input.reviewer}:${attemptId}`, verdict: parsed.verdict, digest: input.digest, model, dimensions: parsed.dimensions, attemptId, summary: parsed.summary, fresh: true, reused: false, schemaValid: true };
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  };
}
