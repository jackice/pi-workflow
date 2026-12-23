import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface GitBaseline {
  readonly head: string | null;
  readonly statusZ: string;
  readonly changedPaths: readonly string[];
  readonly digest: string;
}

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function untrackedContentDigest(root: string, statusZ: string): Array<{ readonly path: string; readonly sha256: string }> {
  const records = statusZ.split('\0').filter((entry) => entry.length > 0);
  const files = records
    .filter((record) => record.startsWith('?? '))
    .map((record) => record.slice(3))
    .filter((relative) => relative.length > 0)
    .sort();
  return files.map((relative) => {
    try {
      return { path: relative, sha256: createHash('sha256').update(readFileSync(path.join(root, relative))).digest('hex') };
    } catch {
      return { path: relative, sha256: 'MISSING' };
    }
  });
}

function parseStatus(statusZ: string): string[] {
  const paths: string[] = [];
  const records = statusZ.split('\0').filter((entry) => entry.length > 0);
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] as string;
    const code = record.slice(0, 2);
    const target = record.slice(3);
    if (target.length > 0) paths.push(target);
    if (code.includes('R') || code.includes('C')) index += 1;
  }
  return [...new Set(paths)].sort();
}

export function captureGitBaseline(root: string): GitBaseline {
  let head: string | null = null;
  try {
    head = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
  } catch {
    head = null;
  }
  const statusZ = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const diff = head === null ? git(root, ['diff', '--binary', '--']) : git(root, ['diff', '--binary', 'HEAD', '--']);
  const untracked = untrackedContentDigest(root, statusZ);
  const digest = createHash('sha256').update(JSON.stringify({ head, statusZ, diff, untracked })).digest('hex');
  return { head, statusZ, changedPaths: parseStatus(statusZ), digest };
}

function matches(relative: string, pattern: string): boolean {
  if (pattern === '.' || pattern === '**') return true;
  if (pattern.endsWith('/**')) return relative === pattern.slice(0, -3) || relative.startsWith(`${pattern.slice(0, -3)}/`);
  return relative === pattern;
}

export function validateScope(input: { allowedPaths: readonly string[]; changedPaths: readonly string[] }): { ok: boolean; outOfScope: readonly string[] } {
  const outOfScope = input.changedPaths.filter((changed) => !input.allowedPaths.some((pattern) => matches(changed, pattern)));
  return { ok: outOfScope.length === 0, outOfScope };
}

export function scopeDrift(baseline: GitBaseline, root: string): { drift: boolean; changedPaths: readonly string[]; digest: string } {
  const current = captureGitBaseline(root);
  return { drift: current.digest !== baseline.digest, changedPaths: current.changedPaths, digest: current.digest };
}


/** 包含已提交变更的 scope：baseOid..HEAD 与工作树状态合并。 */
export function committedChangedPaths(root: string, baseOid: string): string[] {
  try {
    return [...new Set(git(root, ['diff', '--name-only', `${baseOid}..HEAD`, '--']).split('\n').filter((line) => line.length > 0))].sort();
  } catch {
    return [];
  }
}
