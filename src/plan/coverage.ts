import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { canonicalJson } from '../core/digest.ts';

export interface PlanQuestion {
  readonly id: string;
  readonly required: boolean;
  readonly sourceIds: readonly string[];
}

export interface PlanSource {
  readonly id: string;
  readonly required: boolean;
  readonly rootRef: string;
  readonly selectors: readonly string[];
  readonly exclude?: readonly string[];
}

export interface PlanCoverageSpec {
  readonly version: 1;
  readonly scopeDigest: string;
  readonly scopeRevision: number;
  readonly questions: readonly PlanQuestion[];
  readonly sources: readonly PlanSource[];
}

export interface SnapshotEntry {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface PlanInputSnapshot {
  readonly version: 1;
  readonly root: string;
  readonly entries: readonly SnapshotEntry[];
  readonly directories: readonly string[];
  readonly digest: string;
}

export interface SnapshotDrift {
  readonly drift: boolean;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
  readonly directoriesChanged: readonly string[];
}

export class PlanCoverageError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PlanCoverageError';
    this.code = code;
  }
}

const MAX_FILES = 5000;
const MAX_BYTES = 64 * 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const SAFE_SELECTOR = /^(?:\.|[A-Za-z0-9._-][A-Za-z0-9._/-]*)(?:\/\*\*)?$/u;

function assertSelector(value: string, what: string): void {
  if (!SAFE_SELECTOR.test(value) || value.includes('..') || path.isAbsolute(value)) {
    throw new PlanCoverageError('INVALID_SELECTOR', `${what} must be a root-relative path or dir/**: ${JSON.stringify(value)}`);
  }
}

export function validatePlanCoverage(spec: PlanCoverageSpec): PlanCoverageSpec {
  if (spec.version !== 1) throw new PlanCoverageError('INVALID_COVERAGE', 'version must be 1');
  if (!/^[0-9a-f]{64}$/u.test(spec.scopeDigest)) throw new PlanCoverageError('INVALID_COVERAGE', 'scopeDigest must be sha256');
  if (!Number.isInteger(spec.scopeRevision) || spec.scopeRevision < 0) throw new PlanCoverageError('INVALID_COVERAGE', 'scopeRevision must be a non-negative integer');
  const questionIds = new Set<string>();
  for (const question of spec.questions) {
    if (!SAFE_ID.test(question.id)) throw new PlanCoverageError('INVALID_COVERAGE', `unsafe question id: ${question.id}`);
    if (questionIds.has(question.id)) throw new PlanCoverageError('INVALID_COVERAGE', `duplicate question id: ${question.id}`);
    questionIds.add(question.id);
    if (question.sourceIds.length === 0 && question.required) throw new PlanCoverageError('INVALID_COVERAGE', `required question ${question.id} needs a source`);
  }
  const sourceIds = new Set<string>();
  for (const source of spec.sources) {
    if (!SAFE_ID.test(source.id)) throw new PlanCoverageError('INVALID_COVERAGE', `unsafe source id: ${source.id}`);
    if (sourceIds.has(source.id)) throw new PlanCoverageError('INVALID_COVERAGE', `duplicate source id: ${source.id}`);
    sourceIds.add(source.id);
    assertSelector(source.rootRef, 'rootRef');
    if (source.selectors.length === 0) throw new PlanCoverageError('INVALID_COVERAGE', `source ${source.id} needs selectors`);
    for (const selector of source.selectors) assertSelector(selector, 'selector');
    for (const selector of source.exclude ?? []) assertSelector(selector, 'exclude');
  }
  for (const question of spec.questions) {
    for (const sourceId of question.sourceIds) {
      if (!sourceIds.has(sourceId)) throw new PlanCoverageError('INVALID_COVERAGE', `question ${question.id} references unknown source ${sourceId}`);
    }
  }
  return spec;
}

function matches(relative: string, selector: string): boolean {
  if (selector === '.') return true;
  if (selector.endsWith('/**')) return relative === selector.slice(0, -3) || relative.startsWith(`${selector.slice(0, -3)}/`);
  return relative === selector;
}

function excluded(relative: string, excludes: readonly string[]): boolean {
  return excludes.some((selector) => matches(relative, selector));
}

function walk(root: string, current: string, selectors: readonly string[], excludes: readonly string[], state: { files: SnapshotEntry[]; directories: string[]; bytes: number }): void {
  const entries = readdirSync(current).sort();
  let relevant = false;
  for (const name of entries) {
    const absolute = path.join(current, name);
    const relative = path.relative(root, absolute);
    if (excluded(relative, excludes)) continue;
    const info = lstatSync(absolute);
    if (info.isSymbolicLink()) throw new PlanCoverageError('SYMLINK', `coverage must not follow symlinks: ${relative}`);
    if (info.isDirectory()) {
      const childRelevant = selectors.some((selector) => matches(relative, selector) || selector.startsWith(`${relative}/`) || relative.startsWith(`${selector.replace(/\/\*\*$/u, '')}/`));
      if (childRelevant) {
        state.directories.push(relative);
        walk(root, absolute, selectors, excludes, state);
        relevant = true;
      }
      continue;
    }
    if (!info.isFile()) throw new PlanCoverageError('SPECIAL_FILE', `coverage only supports regular files: ${relative}`);
    if (!selectors.some((selector) => matches(relative, selector))) continue;
    state.bytes += info.size;
    state.files.push({ path: relative, sha256: createHash('sha256').update(readFileSync(absolute)).digest('hex'), bytes: info.size });
    if (state.files.length > MAX_FILES) throw new PlanCoverageError('COVERAGE_LIMIT', `coverage exceeds ${MAX_FILES} files`);
    if (state.bytes > MAX_BYTES) throw new PlanCoverageError('COVERAGE_LIMIT', `coverage exceeds ${MAX_BYTES} bytes`);
    relevant = true;
  }
  void relevant;
}

export function snapshotPlanInputs(input: { root: string; selectors: readonly string[]; exclude?: readonly string[] }): PlanInputSnapshot {
  const root = realpathSync(input.root);
  for (const selector of input.selectors) assertSelector(selector, 'selector');
  for (const selector of input.exclude ?? []) assertSelector(selector, 'exclude');
  const state = { files: [] as SnapshotEntry[], directories: [] as string[], bytes: 0 };
  walk(root, root, input.selectors, input.exclude ?? [], state);
  state.files.sort((left, right) => left.path.localeCompare(right.path));
  state.directories.sort();
  const digest = createHash('sha256').update(canonicalJson({ entries: state.files, directories: state.directories })).digest('hex');
  return { version: 1, root, entries: state.files, directories: state.directories, digest };
}

export function comparePlanSnapshots(before: PlanInputSnapshot, after: PlanInputSnapshot): SnapshotDrift {
  const beforeFiles = new Map(before.entries.map((entry) => [entry.path, entry.sha256]));
  const afterFiles = new Map(after.entries.map((entry) => [entry.path, entry.sha256]));
  const added = [...afterFiles.keys()].filter((file) => !beforeFiles.has(file)).sort();
  const removed = [...beforeFiles.keys()].filter((file) => !afterFiles.has(file)).sort();
  const changed = [...beforeFiles.keys()].filter((file) => afterFiles.has(file) && afterFiles.get(file) !== beforeFiles.get(file)).sort();
  const beforeDirs = new Set(before.directories);
  const afterDirs = new Set(after.directories);
  const directoriesChanged = [...new Set([...afterDirs].filter((dir) => !beforeDirs.has(dir)).concat([...beforeDirs].filter((dir) => !afterDirs.has(dir))))].sort();
  return { drift: added.length > 0 || removed.length > 0 || changed.length > 0 || directoriesChanged.length > 0, added, removed, changed, directoriesChanged };
}

export function evaluateCoverage(input: {
  spec: PlanCoverageSpec;
  snapshot: PlanInputSnapshot;
  bySource: Readonly<Record<string, PlanInputSnapshot>>;
  answers: Readonly<Record<string, readonly string[]>>;
}): { ok: boolean; reasons: readonly string[] } {
  validatePlanCoverage(input.spec);
  const reasons: string[] = [];
  for (const question of input.spec.questions) {
    const answer = input.answers[question.id];
    if (question.required && (answer === undefined || answer.length === 0)) {
      reasons.push(`required question ${question.id} has no answer`);
      continue;
    }
    for (const sourceId of question.sourceIds) {
      if (input.bySource[sourceId] === undefined) reasons.push(`question ${question.id} references source ${sourceId} without snapshot`);
    }
  }
  for (const source of input.spec.sources) {
    if (source.required && input.bySource[source.id] === undefined) reasons.push(`required source ${source.id} was not frozen`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function snapshotForSpec(root: string, spec: PlanCoverageSpec): { snapshot: PlanInputSnapshot; bySource: Record<string, PlanInputSnapshot> } {
  validatePlanCoverage(spec);
  const bySource: Record<string, PlanInputSnapshot> = {};
  const entries: SnapshotEntry[] = [];
  const directories = new Set<string>();
  for (const source of spec.sources) {
    const base = path.resolve(root, source.rootRef);
    const snapshot = snapshotPlanInputs({ root: base, selectors: source.selectors, ...(source.exclude === undefined ? {} : { exclude: source.exclude }) });
    bySource[source.id] = snapshot;
    for (const entry of snapshot.entries) {
      entries.push({ path: path.posix.join(source.rootRef === '.' ? '' : source.rootRef, entry.path).replace(/^\/+/u, ''), sha256: entry.sha256, bytes: entry.bytes });
    }
    for (const directory of snapshot.directories) {
      directories.add(path.posix.join(source.rootRef === '.' ? '' : source.rootRef, directory).replace(/^\/+/u, ''));
    }
  }
  entries.sort((left, right) => left.path.localeCompare(right.path));
  const sortedDirectories = [...directories].sort();
  const digest = createHash('sha256').update(canonicalJson({ entries, directories: sortedDirectories })).digest('hex');
  return { snapshot: { version: 1, root, entries, directories: sortedDirectories, digest }, bySource };
}
