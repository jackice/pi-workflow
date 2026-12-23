import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

export interface ReviewCheckSummary {
  readonly id: string;
  readonly checkId: string;
  readonly exitCode: number | null;
  readonly stdoutHash: string;
  readonly stderrHash: string;
  readonly cleanup: 'confirmed' | 'unknown';
}

export interface ReviewPackageInput {
  readonly root: string;
  readonly evidenceRoot: string;
  readonly runId: string;
  readonly taskId?: string;
  readonly round: number;
  readonly baseOid: string;
  readonly briefRef: string;
  readonly briefDigest: string;
  readonly acceptance: readonly string[];
  readonly checks: readonly ReviewCheckSummary[];
  readonly scopePaths: readonly string[];
}

export interface ReviewFileEntry {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface ReviewManifest {
  readonly version: 1;
  readonly schema: 'review-package@1';
  readonly runId: string;
  readonly taskId?: string;
  readonly round: number;
  readonly baseOid: string;
  readonly headOid: string;
  readonly snapshot: { readonly diffSha256: string; readonly filesDigest: string; readonly statusDigest: string };
  readonly briefRef: string;
  readonly briefDigest: string;
  readonly acceptanceHash: string;
  readonly checks: readonly ReviewCheckSummary[];
  readonly files: readonly ReviewFileEntry[];
}

export interface BuiltReviewPackage {
  readonly dir: string;
  readonly ref: string;
  readonly digest: string;
  readonly manifest: ReviewManifest;
}

export type ReviewPackageErrorCode = 'SCOPE_VIOLATION' | 'SYMLINK' | 'BINARY' | 'LIMIT' | 'INVALID_PACKAGE' | 'EVIDENCE_INSIDE_REPO';

export class ReviewPackageError extends Error {
  readonly code: ReviewPackageErrorCode;

  constructor(code: ReviewPackageErrorCode, message: string) {
    super(message);
    this.name = 'ReviewPackageError';
    this.code = code;
  }
}

const MAX_FILE_BYTES = 1024 * 1024;

function sha(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function git(root: string, args: readonly string[]): Buffer {
  return execFileSync('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024 });
}

function statusPaths(root: string, baseOid: string): string[] {
  const ignored = ['.test-output'];
  const keep = (file: string): boolean => !ignored.some((dir) => file === dir || file.startsWith(`${dir}/`));
  const changed = git(root, ['diff', '--name-only', '-z', baseOid, '--']).toString('utf8').split('\0').filter(Boolean).filter(keep);
  const untracked = git(root, ['ls-files', '-z', '--others', '--exclude-standard']).toString('utf8').split('\0').filter(Boolean).filter(keep);
  return [...new Set([...changed, ...untracked])].sort();
}

function matchesScope(file: string, scope: readonly string[]): boolean {
  return scope.some((pattern) => pattern === '**' || pattern === file || (pattern.endsWith('/**') && (file === pattern.slice(0, -3) || file.startsWith(`${pattern.slice(0, -3)}/`))));
}

function manifestDigest(manifest: ReviewManifest): string {
  return sha(canonicalJson(manifest));
}

export async function buildReviewPackage(input: ReviewPackageInput): Promise<BuiltReviewPackage> {
  const root = realpathSync(input.root);
  const evidenceRoot = path.resolve(input.evidenceRoot);
  const relative = path.relative(root, evidenceRoot);
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    throw new ReviewPackageError('EVIDENCE_INSIDE_REPO', 'review package must live outside the reviewed repository');
  }
  const dir = path.join(evidenceRoot, randomUUID());
  mkdirSync(path.join(dir, 'files'), { recursive: true, mode: 0o700 });

  const changed = statusPaths(root, input.baseOid);
  const outOfScope = changed.filter((file) => !matchesScope(file, input.scopePaths));
  if (outOfScope.length > 0) throw new ReviewPackageError('SCOPE_VIOLATION', `changed paths outside scope: ${outOfScope.join(', ')}`);

  const files: ReviewFileEntry[] = [];
  for (const file of changed) {
    const source = path.join(root, file);
    const info = lstatSync(source);
    if (info.isSymbolicLink()) throw new ReviewPackageError('SYMLINK', `review package must not contain symlinks: ${file}`);
    if (!info.isFile()) throw new ReviewPackageError('SYMLINK', `review package only supports regular files: ${file}`);
    if (info.size > MAX_FILE_BYTES) throw new ReviewPackageError('LIMIT', `file exceeds ${MAX_FILE_BYTES} bytes: ${file}`);
    const bytes = readFileSync(source);
    if (bytes.includes(0)) throw new ReviewPackageError('BINARY', `binary file requires manual review: ${file}`);
    const target = path.join(dir, 'files', file);
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    copyFileSync(source, target);
    files.push({ path: file, sha256: sha(bytes), bytes: info.size });
  }

  const diff = git(root, ['diff', '--binary', input.baseOid, '--']);
  const headOid = git(root, ['rev-parse', 'HEAD']).toString('utf8').trim();
  const statusDigest = sha(changed.join('\0'));
  writeFileSync(path.join(dir, 'diff.patch'), diff, { mode: 0o600 });
  writeFileSync(path.join(dir, 'acceptance.md'), `${input.acceptance.map((line) => `- ${line}`).join('\n')}\n`, { mode: 0o600 });
  writeFileSync(path.join(dir, 'checks.json'), `${JSON.stringify(input.checks, null, 2)}\n`, { mode: 0o600 });

  const manifest: ReviewManifest = {
    version: 1,
    schema: 'review-package@1',
    runId: input.runId,
    ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
    round: input.round,
    baseOid: input.baseOid,
    headOid,
    snapshot: { diffSha256: sha(diff), filesDigest: sha(canonicalJson(files)), statusDigest },
    briefRef: input.briefRef,
    briefDigest: input.briefDigest,
    acceptanceHash: sha(input.acceptance.join('\n')),
    checks: input.checks,
    files,
  };
  const digest = manifestDigest(manifest);
  writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify({ ...manifest, manifestDigest: digest }, null, 2)}\n`, { mode: 0o600 });
  return { dir, ref: dir, digest, manifest };
}

export function verifyReviewPackageSync(dir: string, expectedDigest: string): { valid: boolean; reasons: readonly string[] } {
  const reasons: string[] = [];
  let manifest: ReviewManifest & { manifestDigest?: string };
  try {
    manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as ReviewManifest & { manifestDigest?: string };
  } catch {
    return { valid: false, reasons: ['MANIFEST_UNREADABLE'] };
  }
  const { manifestDigest: recorded, ...body } = manifest;
  if (recorded !== expectedDigest || manifestDigest(body as ReviewManifest) !== expectedDigest) reasons.push('DIGEST_MISMATCH');
  for (const file of body.files ?? []) {
    try {
      const bytes = readFileSync(path.join(dir, 'files', file.path));
      if (sha(bytes) !== file.sha256) reasons.push(`FILE_TAMPERED:${file.path}`);
    } catch {
      reasons.push(`FILE_MISSING:${file.path}`);
    }
  }
  if (sha(canonicalJson(body.files)) !== body.snapshot.filesDigest) reasons.push('FILES_DIGEST_MISMATCH');
  if (sha(body.files.map((file) => file.path).join('\0')) !== body.snapshot.statusDigest) reasons.push('STATUS_DIGEST_MISMATCH');
  try {
    const diff = readFileSync(path.join(dir, 'diff.patch'));
    if (sha(diff) !== body.snapshot.diffSha256) reasons.push('DIFF_TAMPERED');
  } catch {
    reasons.push('DIFF_MISSING');
  }
  try {
    const checks = JSON.parse(readFileSync(path.join(dir, 'checks.json'), 'utf8'));
    if (canonicalJson(checks) !== canonicalJson(body.checks)) reasons.push('CHECKS_TAMPERED');
  } catch {
    reasons.push('CHECKS_MISSING');
  }
  try {
    const acceptance = readFileSync(path.join(dir, 'acceptance.md'), 'utf8').split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2)).join('\n');
    if (sha(acceptance) !== body.acceptanceHash) reasons.push('ACCEPTANCE_TAMPERED');
  } catch {
    reasons.push('ACCEPTANCE_MISSING');
  }
  return { valid: reasons.length === 0, reasons };
}

export async function verifyReviewPackage(dir: string, expectedDigest: string): Promise<{ valid: boolean; reasons: readonly string[] }> {
  return verifyReviewPackageSync(dir, expectedDigest);
}
