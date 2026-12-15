import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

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
  readonly summary?: string;
}

export interface ReviewPort {
  review(input: ReviewRequest): Promise<ReviewResult>;
}

export function parseReviewOutput(text: string): { verdict: ReviewVerdict; summary?: string } | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return undefined; }
  if (parsed === null || typeof parsed !== 'object') return undefined;
  const record = parsed as { verdict?: unknown; summary?: unknown };
  const verdict = typeof record.verdict === 'string' ? record.verdict.toLowerCase() : '';
  if (verdict !== 'pass' && verdict !== 'fail' && verdict !== 'blocked') return undefined;
  return { verdict, ...(typeof record.summary === 'string' ? { summary: record.summary } : {}) };
}

function reviewPrompt(input: ReviewRequest): string {
  const rubric = input.kind === 'writing'
    ? 'Accept only if the note includes preconditions, concrete steps, verification, rollback, and explicit approval. Fail unsafe or incomplete recovery.'
    : input.kind === 'investigation'
      ? 'Accept if the report states the question, evidence, findings, confidence, limitations, and recommendations, and labels claims as established, observed, or not established. Fail only if it asserts unproven idempotence, omits limitations, or makes unsupported claims. Do not fail merely because external production traces are unavailable when the report explicitly labels that limitation.'
      : 'Accept only if the artifact is internally consistent and has no unsupported claims.';
  return [
    `You are an independent reviewer for a ${input.kind} artifact.`,
    rubric,
    'Return JSON only: {"verdict":"pass|fail|blocked","summary":string,"findings":[{"severity":"critical|high|medium|low","message":"..."}]}',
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
        const parsed = parseReviewOutput(output);
        if (parsed === undefined) throw new Error('REVIEW_OUTPUT_INVALID');
        return { reviewer: `${input.reviewer}:${randomUUID()}`, verdict: parsed.verdict, digest: input.digest, model, ...(parsed.summary === undefined ? {} : { summary: parsed.summary }) };
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  };
}
