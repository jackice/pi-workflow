import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type ReleasePhase = 'preflight' | 'candidate' | 'production';
export type ReleaseStatus = 'PASS' | 'FAIL' | 'NOT_RUN';

export interface ReleaseEvidenceRef {
  readonly path: string;
  readonly sha256: string;
}

export interface ReleaseItem {
  readonly id: string;
  readonly phase: ReleasePhase;
  readonly requiredAt: string;
  readonly status: ReleaseStatus;
  readonly evidence?: readonly ReleaseEvidenceRef[];
  readonly reason?: string;
}

export interface ReleaseManifest {
  readonly version: 1;
  readonly environment: Readonly<Record<string, string>>;
  readonly items: readonly ReleaseItem[];
}

export interface ValidationResult {
  readonly phase: ReleasePhase;
  readonly ok: boolean;
  readonly blockers: readonly string[];
  readonly included: readonly string[];
  readonly excluded: readonly string[];
  readonly counts: Readonly<Record<ReleaseStatus, number>>;
}

const PHASES: readonly ReleasePhase[] = ['preflight', 'candidate', 'production'];
const STATUSES: readonly ReleaseStatus[] = ['PASS', 'FAIL', 'NOT_RUN'];

export function loadReleaseManifest(file: string): ReleaseManifest {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ReleaseManifest>;
  if (parsed.version !== 1 || typeof parsed.environment !== 'object' || parsed.environment === null || !Array.isArray(parsed.items)) {
    throw new Error('INVALID_RELEASE_MANIFEST');
  }
  const ids = new Set<string>();
  for (const item of parsed.items) {
    if (typeof item.id !== 'string' || item.id.length === 0 || ids.has(item.id)) throw new Error(`INVALID_RELEASE_ITEM:${String(item.id)}`);
    ids.add(item.id);
    if (!PHASES.includes(item.phase) || !STATUSES.includes(item.status) || typeof item.requiredAt !== 'string') throw new Error(`INVALID_RELEASE_ITEM:${item.id}`);
    for (const evidence of item.evidence ?? []) {
      if (typeof evidence.path !== 'string' || evidence.path.includes('..') || path.isAbsolute(evidence.path)) throw new Error(`UNSAFE_EVIDENCE:${item.id}`);
      if (!/^[0-9a-f]{64}$/u.test(evidence.sha256)) throw new Error(`INVALID_EVIDENCE_HASH:${item.id}`);
    }
  }
  return parsed as ReleaseManifest;
}

function validateEnvironmentIdentity(manifest: ReleaseManifest, docsRoot: string): string[] {
  const environment = manifest.environment as unknown as { workflowHead?: unknown; bundles?: { workflow?: unknown }; candidate?: { workflow?: { gitHead?: unknown; sha256?: unknown } } };
  if (environment.workflowHead === undefined && environment.bundles === undefined && environment.candidate === undefined) return [];
  const candidateFile = path.join(docsRoot, '2026-12-11-h7/candidate/result.json');
  if (typeof environment.workflowHead !== 'string' || !/^[0-9a-f]{40}$/u.test(environment.workflowHead)) return ['ENVIRONMENT_WORKFLOW_HEAD_INVALID'];
  if (typeof environment.bundles?.workflow !== 'string' || !/^[0-9a-f]{64}$/u.test(environment.bundles.workflow)) return ['ENVIRONMENT_BUNDLE_INVALID'];
  if (typeof environment.candidate?.workflow?.gitHead !== 'string' || environment.candidate.workflow.gitHead !== environment.workflowHead) return ['ENVIRONMENT_GIT_HEAD_MISMATCH'];
  if (typeof environment.candidate.workflow.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(environment.candidate.workflow.sha256)) return ['ENVIRONMENT_TARBALL_INVALID'];
  if (!existsSync(candidateFile)) return ['CANDIDATE_RESULT_MISSING'];
  const candidate = JSON.parse(readFileSync(candidateFile, 'utf8')) as { packages?: { workflow?: { gitHead?: unknown; sha256?: unknown } } };
  const reasons: string[] = [];
  if (candidate.packages?.workflow?.gitHead !== environment.workflowHead) reasons.push('CANDIDATE_GIT_HEAD_MISMATCH');
  if (candidate.packages?.workflow?.sha256 !== environment.candidate.workflow.sha256) reasons.push('CANDIDATE_TARBALL_MISMATCH');
  return reasons;
}

function hashFile(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const REQUIRED: Readonly<Record<ReleasePhase, readonly string[]>> = {
  preflight: ['H7-01'],
  candidate: ['H7-01', 'H7-02', 'H7-03'],
  production: ['H7-01', 'H7-02', 'H7-03', 'H7-04'],
};

export function validateRelease(input: { manifest: ReleaseManifest; docsRoot: string; phase: ReleasePhase }): ValidationResult {
  const included = input.manifest.items.filter((item) => PHASES.indexOf(item.phase) <= PHASES.indexOf(input.phase));
  const excluded = input.manifest.items.filter((item) => PHASES.indexOf(item.phase) > PHASES.indexOf(input.phase));
  const blockers: string[] = [...validateEnvironmentIdentity(input.manifest, input.docsRoot)];
  for (const id of REQUIRED[input.phase]) {
    const matches = input.manifest.items.filter((item) => item.id === id);
    if (matches.length === 0) blockers.push(`${id}:MISSING`);
    else if (matches.length > 1) blockers.push(`${id}:DUPLICATE`);
    else if (PHASES.indexOf(matches[0]!.phase) > PHASES.indexOf(input.phase)) blockers.push(`${id}:PHASE_AFTER:${matches[0]!.phase}`);
  }
  const counts: Record<ReleaseStatus, number> = { PASS: 0, FAIL: 0, NOT_RUN: 0 };
  for (const item of included) {
    counts[item.status] += 1;
    if (item.status !== 'PASS') {
      blockers.push(`${item.id}:${item.status}${item.reason === undefined ? '' : `:${item.reason}`}`);
      continue;
    }
    if ((item.evidence ?? []).length === 0) {
      blockers.push(`${item.id}:EVIDENCE_MISSING`);
      continue;
    }
    for (const evidence of item.evidence ?? []) {
      const file = path.join(input.docsRoot, evidence.path);
      if (!existsSync(file)) {
        blockers.push(`${item.id}:EVIDENCE_MISSING:${evidence.path}`);
        continue;
      }
      if (hashFile(file) !== evidence.sha256) blockers.push(`${item.id}:EVIDENCE_HASH_MISMATCH:${evidence.path}`);
    }
  }
  return {
    phase: input.phase,
    ok: blockers.length === 0,
    blockers,
    included: included.map((item) => `${item.id}:${item.status}`),
    excluded: excluded.map((item) => `${item.id}:${item.status}`),
    counts,
  };
}
