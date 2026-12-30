import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { captureGitBaseline, validateScope, type GitBaseline, type ScopedFileState } from './scope.ts';

export interface NormalizedProjectPath {
  readonly relative: string;
  readonly absolute: string;
  readonly canonicalRelative: string;
  readonly realpath?: string;
}

function canonicalRoot(root: string): string {
  try { return realpathSync(root); } catch { return path.resolve(root); }
}

function relativeInside(root: string, candidate: string): string | undefined {
  const relative = path.relative(root, candidate);
  if (relative.length === 0) return '';
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join('/');
}

export function normalizeProjectPath(root: string, raw: string): string | undefined {
  const cleaned = raw.trim().replace(/\\/gu, '/');
  if (cleaned.length === 0 || cleaned.includes('\0')) return undefined;
  const rootAbs = path.resolve(root);
  const absolute = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(rootAbs, cleaned);
  const relative = relativeInside(rootAbs, absolute);
  return relative === undefined || relative.length === 0 ? undefined : relative;
}

function resolveTreePath(root: string, relative: string): { readonly ok: boolean; readonly realpath?: string; readonly canonicalRelative?: string } {
  const rootReal = canonicalRoot(root);
  const resolveSegments = (segments: readonly string[], depth: number): { readonly ok: boolean; readonly path?: string; readonly realpath?: string } => {
    if (depth > 40) return { ok: false };
    let current = rootReal;
    let realpath: string | undefined;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]!;
      const candidate = path.join(current, segment);
      let stat;
      try {
        stat = lstatSync(candidate);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          const rest = segments.slice(index);
          const target = path.resolve(current, ...rest);
          const rel = relativeInside(rootReal, target);
          if (rel === undefined) return { ok: false };
          return { ok: true, path: target, ...(realpath === undefined ? {} : { realpath }) };
        }
        return { ok: false };
      }
      if (stat.isSymbolicLink()) {
        const link = readlinkSync(candidate);
        const target = path.isAbsolute(link) ? path.resolve(link) : path.resolve(path.dirname(candidate), link);
        const relTarget = relativeInside(rootReal, target);
        if (relTarget === undefined) return { ok: false };
        const targetSegments = relTarget.split('/').filter((entry) => entry.length > 0);
        const resolvedTarget = resolveSegments(targetSegments, depth + 1);
        if (!resolvedTarget.ok || resolvedTarget.path === undefined) return { ok: false };
        const remaining = segments.slice(index + 1);
        const combined = path.resolve(resolvedTarget.path, ...remaining);
        const rel = relativeInside(rootReal, combined);
        if (rel === undefined) return { ok: false };
        const resolvedRemaining = resolveSegments(rel.split('/').filter((entry) => entry.length > 0), depth + 1);
        if (!resolvedRemaining.ok || resolvedRemaining.path === undefined) return { ok: false };
        const resolved = path.resolve(resolvedRemaining.path);
        if (relativeInside(rootReal, resolved) === undefined) return { ok: false };
        return { ok: true, path: resolved, ...(resolvedRemaining.realpath === undefined ? {} : { realpath: resolvedRemaining.realpath }) };
      }
      realpath = candidate;
      current = candidate;
    }
    let final = current;
    if (existsSync(current)) {
      try { final = realpathSync(current); } catch { final = current; }
    }
    if (relativeInside(rootReal, final) === undefined) return { ok: false };
    return { ok: true, path: final, realpath: final };
  };
  const segments = relative.split('/').filter((segment) => segment.length > 0);
  const resolved = resolveSegments(segments, 0);
  if (!resolved.ok || resolved.path === undefined) return { ok: false };
  const canonical = relativeInside(rootReal, resolved.path);
  if (canonical === undefined) return { ok: false };
  return { ok: true, ...(resolved.realpath === undefined ? {} : { realpath: resolved.realpath }), canonicalRelative: canonical };
}

export function resolveProjectPathStrict(root: string, raw: string): { ok: true; value: NormalizedProjectPath } | { ok: false; reason: string } {
  const relative = normalizeProjectPath(root, raw);
  if (relative === undefined) return { ok: false, reason: `PATH_OUTSIDE_ROOT:${raw}` };
  const checked = resolveTreePath(root, relative);
  if (!checked.ok || checked.canonicalRelative === undefined) return { ok: false, reason: `SYMLINK_OUTSIDE_ROOT:${raw}` };
  return {
    ok: true,
    value: {
      relative,
      absolute: path.resolve(root, relative),
      canonicalRelative: checked.canonicalRelative,
      ...(checked.realpath === undefined ? {} : { realpath: checked.realpath }),
    },
  };
}

export function normalizeAllowedPattern(root: string, pattern: string): string {
  if (pattern === '.' || pattern === '**') return pattern;
  if (pattern.endsWith('/**')) {
    const base = normalizeProjectPath(root, pattern.slice(0, -3));
    return base === undefined ? pattern : `${base}/**`;
  }
  return normalizeProjectPath(root, pattern) ?? pattern;
}

export function validateFormalWritePaths(input: {
  readonly root: string;
  readonly paths: readonly string[];
  readonly allowedPaths: readonly string[];
  readonly requestedPaths?: readonly string[];
}): { readonly ok: true; readonly normalizedPaths: readonly string[] } | { readonly ok: false; readonly reason: string } {
  const normalized: string[] = [];
  const canonical: string[] = [];
  for (const candidate of input.paths) {
    const resolved = resolveProjectPathStrict(input.root, candidate);
    if (!resolved.ok) return { ok: false, reason: resolved.reason };
    normalized.push(resolved.value.relative);
    canonical.push(resolved.value.canonicalRelative);
  }
  if (normalized.length === 0) return { ok: false, reason: 'FORMAL_PATH_REQUIRED' };
  const allowed = input.allowedPaths.map((pattern) => normalizeAllowedPattern(input.root, pattern));
  for (const paths of [normalized, canonical]) {
    const scope = validateScope({ allowedPaths: allowed, changedPaths: paths });
    if (!scope.ok) return { ok: false, reason: `PATH_OUT_OF_SCOPE:${scope.outOfScope.join(',')}` };
    if (input.requestedPaths !== undefined && input.requestedPaths.length > 0) {
      const requested = input.requestedPaths.map((pattern) => normalizeAllowedPattern(input.root, pattern));
      const requestedScope = validateScope({ allowedPaths: requested, changedPaths: paths });
      if (!requestedScope.ok) return { ok: false, reason: `PATH_NOT_REQUESTED:${requestedScope.outOfScope.join(',')}` };
    }
  }
  return { ok: true, normalizedPaths: [...new Set(normalized)].sort() };
}

export function captureFileState(root: string, relative: string): ScopedFileState & { readonly regular: boolean; readonly symlink: boolean } {
  const resolved = resolveProjectPathStrict(root, relative);
  if (!resolved.ok) return { exists: false, size: 0, sha256: 'MISSING', regular: false, symlink: false };
  try {
    const stat = lstatSync(resolved.value.absolute);
    const mode = stat.mode & 0o777;
    if (stat.isSymbolicLink()) return { exists: false, type: 'symlink', mode, size: 0, sha256: 'MISSING', regular: false, symlink: true };
    if (!stat.isFile()) return { exists: false, type: 'other', mode, size: stat.size, sha256: `SPECIAL:${stat.mode}`, regular: false, symlink: false };
    const content = readFileSync(resolved.value.absolute);
    return {
      exists: true,
      type: 'file',
      mode,
      size: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
      ...(resolved.value.realpath === undefined ? {} : { realpath: resolved.value.realpath }),
      regular: true,
      symlink: false,
    };
  } catch {
    return { exists: false, size: 0, sha256: 'MISSING', regular: false, symlink: false };
  }
}

export function diffWorkspaceBaseline(before: GitBaseline, after: GitBaseline): string[] {
  if (before.entries !== undefined && after.entries !== undefined) {
    const left = before.entries;
    const right = after.entries;
    const changed = new Set<string>();
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const a = left[key];
      const b = right[key];
      if (a === undefined || b === undefined || a.exists !== b.exists || a.type !== b.type || a.mode !== b.mode || a.size !== b.size || a.sha256 !== b.sha256 || a.realpath !== b.realpath) changed.add(key);
    }
    return [...changed].sort();
  }
  return [...after.changedPaths].sort();
}

export function captureWorkspaceDelta(baseline: GitBaseline, root: string): { readonly after: GitBaseline; readonly changedPaths: readonly string[] } {
  const after = captureGitBaseline(root, {
    includeEntries: baseline.entries !== undefined,
    ...(baseline.entryPaths === undefined ? {} : { entryPaths: baseline.entryPaths }),
  });
  return { after, changedPaths: diffWorkspaceBaseline(baseline, after) };
}

export function captureScopedFiles(root: string, scopedPaths: readonly string[]): Record<string, ScopedFileState> {
  const result: Record<string, ScopedFileState> = {};
  for (const raw of scopedPaths) {
    const resolved = resolveProjectPathStrict(root, raw);
    if (!resolved.ok) continue;
    const state = captureFileState(root, resolved.value.relative);
    result[resolved.value.relative] = { exists: state.exists, ...(state.type === undefined ? {} : { type: state.type }), ...(state.mode === undefined ? {} : { mode: state.mode }), size: state.size, sha256: state.sha256, ...(state.realpath === undefined ? {} : { realpath: state.realpath }) };
  }
  return result;
}
