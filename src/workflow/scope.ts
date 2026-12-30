import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';

export interface ScopedFileState {
  readonly exists: boolean;
  readonly type?: 'file' | 'symlink' | 'other';
  readonly mode?: number;
  readonly size: number;
  readonly sha256: string;
  readonly realpath?: string;
}

export interface GitBaseline {
  readonly head: string | null;
  readonly statusZ: string;
  readonly changedPaths: readonly string[];
  readonly digest: string;
  readonly kind?: 'git' | 'non-git';
  readonly entries?: Readonly<Record<string, ScopedFileState>>;
  readonly entryPaths?: readonly string[];
}

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function safeEntryState(absolute: string): ScopedFileState {
  try {
    const stat = lstatSync(absolute);
    const mode = stat.mode & 0o777;
    if (stat.isSymbolicLink()) {
      const link = readlinkSync(absolute);
      let realpath: string | undefined;
      try { realpath = realpathSync(absolute); } catch { realpath = undefined; }
      return {
        exists: true,
        type: 'symlink',
        mode,
        size: Buffer.byteLength(link),
        sha256: createHash('sha256').update(link).digest('hex'),
        ...(realpath === undefined ? {} : { realpath }),
      };
    }
    if (stat.isFile()) {
      const content = readFileSync(absolute);
      let realpath: string | undefined;
      try { realpath = realpathSync(absolute); } catch { realpath = undefined; }
      return {
        exists: true,
        type: 'file',
        mode,
        size: content.length,
        sha256: createHash('sha256').update(content).digest('hex'),
        ...(realpath === undefined ? {} : { realpath }),
      };
    }
    return { exists: true, type: 'other', mode, size: stat.size, sha256: `SPECIAL:${stat.mode}` };
  } catch {
    return { exists: false, size: 0, sha256: 'MISSING' };
  }
}

function untrackedContentDigest(root: string, statusZ: string): Array<{ readonly path: string; readonly sha256: string }> {
  const records = statusZ.split('\0').filter((entry) => entry.length > 0);
  const files = records
    .filter((record) => record.startsWith('?? '))
    .map((record) => record.slice(3))
    .filter((relative) => relative.length > 0)
    .sort();
  return files.map((relative) => ({ path: relative, sha256: safeEntryState(path.join(root, relative)).sha256 }));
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

const SKIP_DIRS = new Set(['.git', 'node_modules', '.pnpm-store', '.cache']);

function listScopedFiles(root: string, relative = ''): string[] {
  const dir = path.join(root, relative);
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = relative.length === 0 ? entry.name : `${relative}/${entry.name}`;
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.isDirectory()) {
      files.push(...listScopedFiles(root, rel));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(rel.replace(/\\/gu, '/'));
    }
  }
  return files;
}

function captureFileEntries(root: string, listedFiles?: readonly string[]): Record<string, ScopedFileState> {
  const files = [...(listedFiles ?? listScopedFiles(root))].sort();
  const entries: Record<string, ScopedFileState> = {};
  for (const rel of files) {
    entries[rel] = safeEntryState(path.join(root, rel));
  }
  return entries;
}

function captureNonGitBaseline(root: string, excludePaths: readonly string[] = []): GitBaseline {
  const allEntries = captureFileEntries(root);
  const excluded = new Set(excludePaths);
  const entries = excluded.size === 0
    ? allEntries
    : Object.fromEntries(Object.entries(allEntries).filter(([key]) => !excluded.has(key)));
  const changedPaths = Object.keys(entries).sort();
  const digest = createHash('sha256').update(JSON.stringify({ kind: 'non-git', entries })).digest('hex');
  return { head: null, statusZ: '', changedPaths, digest, kind: 'non-git', entries };
}

function listAllowedEntryFiles(root: string, patterns: readonly string[]): string[] {
  const collected = new Set<string>();
  for (const rawPattern of patterns) {
    let base = rawPattern.replace(/^\.\//u, '');
    if (base.length === 0 || base === '.' || base === '**') {
      for (const relative of listScopedFiles(root)) collected.add(relative);
      continue;
    }
    if (base.endsWith('/**')) base = base.slice(0, -3);
    else if (base.includes('*') || base.includes('?')) {
      const slash = base.lastIndexOf('/');
      base = slash < 0 ? '' : base.slice(0, slash);
    }
    base = base.replace(/^\/+/u, '').replace(/\/+$/u, '');
    if (base.length === 0) {
      for (const relative of listScopedFiles(root)) collected.add(relative);
      continue;
    }
    const absolute = path.join(root, base);
    if (!existsSync(absolute)) continue;
    try {
      const stat = lstatSync(absolute);
      if (stat.isDirectory()) {
        for (const relative of listScopedFiles(root, base)) collected.add(relative);
      } else {
        collected.add(base.replace(/\\/gu, '/'));
      }
    } catch {
      continue;
    }
  }
  return [...collected].filter((relative) => validateScope({ allowedPaths: patterns, changedPaths: [relative] }).ok);
}

export function captureGitBaseline(root: string, options: { readonly includeEntries?: boolean; readonly entryPaths?: readonly string[]; readonly excludePaths?: readonly string[] } = {}): GitBaseline {
  let inside: string;
  try {
    inside = git(root, ['rev-parse', '--is-inside-work-tree']).trim();
  } catch {
    try {
      readdirSync(root);
      return captureNonGitBaseline(root, options.excludePaths);
    } catch {
      throw new Error(`PROJECT_ROOT_UNREADABLE:${root}`);
    }
  }
  if (inside !== 'true') {
    try {
      readdirSync(root);
      return captureNonGitBaseline(root, options.excludePaths);
    } catch {
      throw new Error(`PROJECT_ROOT_UNREADABLE:${root}`);
    }
  }
  let head: string | null = null;
  try {
    head = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
  } catch {
    head = null;
  }
  const rawStatusZ = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const excluded = new Set(options.excludePaths ?? []);
  const statusZ = excluded.size === 0
    ? rawStatusZ
    : rawStatusZ.split('\0').filter((record) => record.length === 0 || !excluded.has(record.slice(3))).join('\0');
  const excludeArgs = (options.excludePaths ?? []).map((entry) => `:(exclude)${entry}`);
  const diff = head === null
    ? git(root, ['diff', '--binary', '--', ...excludeArgs])
    : git(root, ['diff', '--binary', 'HEAD', '--', ...excludeArgs]);
  const untracked = untrackedContentDigest(root, statusZ);
  const rawEntries = options.includeEntries === true
    ? captureFileEntries(root, [...new Set([
      ...git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter((entry) => entry.length > 0),
      ...listAllowedEntryFiles(root, options.entryPaths ?? []),
    ])])
    : undefined;
  const entries = rawEntries === undefined
    ? undefined
    : excluded.size === 0
      ? rawEntries
      : Object.fromEntries(Object.entries(rawEntries).filter(([key]) => !excluded.has(key)));
  const digest = createHash('sha256').update(JSON.stringify({ head, statusZ, diff, untracked })).digest('hex');
  return { head, statusZ, changedPaths: parseStatus(statusZ), digest, kind: 'git', ...(entries === undefined ? {} : { entries }), ...(options.entryPaths === undefined ? {} : { entryPaths: options.entryPaths }) };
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
