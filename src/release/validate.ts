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
  readonly environment: Readonly<Record<string, unknown>>;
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

function validateEnvironmentIdentity(manifest: ReleaseManifest, docsRoot: string, phase: ReleasePhase): string[] {
  const environment = manifest.environment as unknown as {
    workflowHead?: unknown; subagentsHead?: unknown; candidateResultPath?: unknown;
    bundles?: { workflow?: unknown; subagents?: unknown; gate?: unknown; todo?: unknown };
    candidate?: Record<string, { gitHead?: unknown; sha256?: unknown } | undefined>;
  };
  if (phase === 'preflight' && environment.workflowHead === undefined && environment.bundles === undefined && environment.candidate === undefined) return [];
  const reasons: string[] = [];
  if (typeof environment.workflowHead !== 'string' || !/^[0-9a-f]{40}$/u.test(environment.workflowHead)) reasons.push('ENVIRONMENT_WORKFLOW_HEAD_INVALID');
  if (typeof environment.subagentsHead !== 'string' || !/^[0-9a-f]{40}$/u.test(environment.subagentsHead)) reasons.push('ENVIRONMENT_SUBAGENTS_HEAD_INVALID');
  for (const key of ['workflow', 'subagents', 'gate'] as const) {
    if (typeof environment.bundles?.[key] !== 'string' || !/^[0-9a-f]{64}$/u.test(environment.bundles[key])) reasons.push(`ENVIRONMENT_${key.toUpperCase()}_BUNDLE_INVALID`);
  }
  const candidateResultPath = typeof environment.candidateResultPath === 'string' ? environment.candidateResultPath : undefined;
  const candidate = (() => {
    if (candidateResultPath === undefined) return { packages: environment.candidate };
    if (candidateResultPath.includes('..') || path.isAbsolute(candidateResultPath)) return undefined;
    const file = path.join(docsRoot, candidateResultPath);
    if (!existsSync(file)) return undefined;
    try { return JSON.parse(readFileSync(file, 'utf8')) as { packages?: Record<string, { gitHead?: unknown; sha256?: unknown } | undefined> }; } catch { return undefined; }
  })();
  if (candidate === undefined) reasons.push('CANDIDATE_RESULT_MISSING');
  for (const name of ['workflow', 'subagents', 'gate', 'todo'] as const) {
    const declared = environment.candidate?.[name];
    if (typeof declared?.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(declared.sha256)) reasons.push(`ENVIRONMENT_CANDIDATE_${name.toUpperCase()}_INVALID`);
    else if (candidate?.packages?.[name]?.sha256 !== declared.sha256) reasons.push(`CANDIDATE_${name.toUpperCase()}_TARBALL_MISMATCH`);
    if (typeof declared?.gitHead === 'string' && candidate?.packages?.[name]?.gitHead !== declared.gitHead) reasons.push(`CANDIDATE_${name.toUpperCase()}_HEAD_MISMATCH`);
  }
  if (environment.candidate?.workflow?.gitHead !== environment.workflowHead) reasons.push('ENVIRONMENT_GIT_HEAD_MISMATCH');
  if (environment.candidate?.subagents?.gitHead !== environment.subagentsHead) reasons.push('ENVIRONMENT_SUBAGENTS_HEAD_MISMATCH');
  return reasons;
}

function hashFile(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function verifyEmbeddedArtifacts(baseDir: string, docsRoot: string, record: Record<string, unknown>, label: string, blockers: string[]): void {
  const entries: Array<{ path: unknown; sha256: unknown }> = [];
  if (Array.isArray(record.artifacts)) {
    for (const entry of record.artifacts) if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) entries.push(entry as { path: unknown; sha256: unknown });
  }
  if (record.payloadLog !== null && typeof record.payloadLog === 'object' && !Array.isArray(record.payloadLog)) entries.push(record.payloadLog as { path: unknown; sha256: unknown });
  for (const entry of entries) {
    if (typeof entry.path !== 'string' || entry.path.includes('..') || path.isAbsolute(entry.path)) { blockers.push(`${label}:ARTIFACT_PATH_UNSAFE`); continue; }
    const relativeFile = path.resolve(baseDir, entry.path);
    const rootFile = path.resolve(docsRoot, entry.path);
    const file = existsSync(relativeFile) ? relativeFile : rootFile;
    if (!existsSync(file)) { blockers.push(`${label}:ARTIFACT_MISSING:${entry.path}`); continue; }
    if (typeof entry.sha256 !== 'string' || hashFile(file) !== entry.sha256) blockers.push(`${label}:ARTIFACT_HASH_MISMATCH:${entry.path}`);
  }
}

function hasFalseCheck(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasFalseCheck);
  for (const entry of Object.values(value)) {
    if (entry === false) return true;
    if (hasFalseCheck(entry)) return true;
  }
  return false;
}

function sourceFailure(record: Record<string, unknown>): boolean {
  if (record.allPassed === false || record.ok === false || record.pass === false || record.status === 'FAIL' || record.status === 'NOT_RUN') return true;
  if (record.readyForMigration === false || record.apply === false) return true;
  if (typeof record.passed === 'number' && typeof record.total === 'number' && (record.total <= 0 || record.passed !== record.total)) return true;
  if (Array.isArray(record.blockers) && record.blockers.length > 0) return true;
  if (Array.isArray(record.errors) && record.errors.length > 0) return true;
  if (Array.isArray(record.metrics) && record.metrics.some((metric) => metric !== null && typeof metric === 'object' && (metric as { pass?: unknown }).pass === false)) return true;
  if (record.comparison !== null && typeof record.comparison === 'object' && (record.comparison as { ok?: unknown }).ok === false) return true;
  if (record.checks !== undefined && record.checks !== null && typeof record.checks === 'object' && !Array.isArray(record.checks)) {
    const values = Object.values(record.checks as Record<string, unknown>);
    if (values.every((value) => typeof value === 'boolean') && values.some((value) => value === false)) return true;
  }
  const inspection = record.inspection;
  if (inspection !== null && typeof inspection === 'object' && !Array.isArray(inspection)) {
    const value = inspection as { canUpgrade?: unknown; noop?: unknown; blockers?: unknown };
    if (value.canUpgrade === false || value.noop === false) return true;
    if (Array.isArray(value.blockers) && value.blockers.length > 0) return true;
  }
  return false;
}

function sourceDomainPositive(record: Record<string, unknown>): boolean {
  if (record.pass === true) return true;
  if (record.readyForMigration === true && Array.isArray(record.blockers) && record.blockers.length === 0) return true;
  if (record.apply === true && Array.isArray(record.errors) && record.errors.length === 0) return true;
  if (record.hello === true && record.spawn === true && record.done === true && record.error === null) return true;
  const inspection = record.inspection;
  if (inspection !== null && typeof inspection === 'object' && !Array.isArray(inspection)) {
    const value = inspection as { canUpgrade?: unknown; noop?: unknown; blockers?: unknown };
    if (value.canUpgrade === true && value.noop === true && Array.isArray(value.blockers) && value.blockers.length === 0) return true;
  }
  return false;
}

function sourcePositive(body: unknown, requirePositive = false): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  if (sourceFailure(record)) return false;
  if (requirePositive) {
    const positive = record.allPassed === true || record.ok === true || record.status === 'PASS'
      || (typeof record.passed === 'number' && typeof record.total === 'number' && record.total > 0 && record.passed === record.total)
      || sourceDomainPositive(record);
    if (!positive) return false;
  }
  return true;
}

function reviewSummaryValid(docsRoot: string, summary: unknown): string[] {
  const reasons: string[] = [];
  if (summary === null || typeof summary !== 'object' || Array.isArray(summary)) return ['REVIEW_SUMMARY_INVALID'];
  const record = summary as { reviewers?: unknown };
  const reviewers = Array.isArray(record.reviewers) ? record.reviewers as Array<{ name?: unknown; verdict?: unknown; file?: unknown; sha256?: unknown }> : [];
  if (reviewers.length < 4) reasons.push('REVIEW_SUMMARY_INSUFFICIENT');
  const names = new Set<string>();
  for (const reviewer of reviewers) {
    if (typeof reviewer.name !== 'string' || reviewer.name.length === 0 || names.has(reviewer.name)) reasons.push('REVIEWER_IDENTITY_INVALID');
    else names.add(reviewer.name);
    if (reviewer.verdict !== 'READY') reasons.push(`REVIEWER_NOT_READY:${String(reviewer.name)}`);
    if (typeof reviewer.file !== 'string' || reviewer.file.includes('..') || path.isAbsolute(reviewer.file)) reasons.push('REVIEW_FILE_INVALID');
    else {
      const file = path.join(docsRoot, reviewer.file);
      if (!existsSync(file)) reasons.push(`REVIEW_FILE_MISSING:${reviewer.file}`);
      else if (reviewer.sha256 !== hashFile(file)) reasons.push(`REVIEW_FILE_HASH_MISMATCH:${reviewer.file}`);
    }
  }
  return reasons;
}

const CANDIDATE_REQUIRED: readonly string[] = [
  'H7-01', 'H7-02', 'H7-03',
  ...Array.from({ length: 36 }, (_, index) => `A${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 25 }, (_, index) => `ARC${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 10 }, (_, index) => `HC${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 15 }, (_, index) => `UI${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 24 }, (_, index) => `V${String(index + 1).padStart(2, '0')}`),
];

const REQUIRED: Readonly<Record<ReleasePhase, readonly string[]>> = {
  preflight: ['H7-01'],
  candidate: CANDIDATE_REQUIRED,
  production: [...CANDIDATE_REQUIRED, 'H7-04'],
};

export function validateRelease(input: { manifest: ReleaseManifest; docsRoot: string; phase: ReleasePhase }): ValidationResult {
  const included = input.manifest.items.filter((item) => PHASES.indexOf(item.phase) <= PHASES.indexOf(input.phase));
  const excluded = input.manifest.items.filter((item) => PHASES.indexOf(item.phase) > PHASES.indexOf(input.phase));
  const blockers: string[] = [...validateEnvironmentIdentity(input.manifest, input.docsRoot, input.phase)];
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
      const enforced = item.id === 'H7-02' || item.id === 'H7-03' || item.id === 'H7-04'
        || /^(?:A[0-3][0-9]|ARC[0-2][0-9]|HC(?:0[1-9]|10)|UI[0-1][0-9]|V[0-2][0-9])$/u.test(item.id);
      if (!file.endsWith('.json')) {
        if (enforced) blockers.push(`${item.id}:EVIDENCE_NOT_JSON:${evidence.path}`);
        continue;
      }
      let body: unknown;
      try { body = JSON.parse(readFileSync(file, 'utf8')); } catch { blockers.push(`${item.id}:EVIDENCE_JSON_INVALID:${evidence.path}`); continue; }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        if (enforced) blockers.push(`${item.id}:EVIDENCE_NOT_OBJECT:${evidence.path}`);
        continue;
      }
      const record = body as {
        binding?: { candidateHead?: unknown; workflowTarballSha256?: unknown; workflowBundleSha256?: unknown; subagentsBundleSha256?: unknown; gateSha256?: unknown; workflowLoaded?: unknown };
        candidateHead?: unknown; workflowLoaded?: unknown; allPassed?: unknown; ok?: unknown; passed?: unknown; total?: unknown; status?: unknown;
        builds?: { workflowBundleSha256?: unknown; subagentsBundleSha256?: unknown; gateBundleSha256?: unknown };
        checks?: unknown; review?: { verdict?: unknown }; sourceEvidence?: Array<{ path?: unknown; sha256?: unknown }>;
        reviewers?: unknown; reviewSummary?: unknown;
      };
      if (record.checks !== undefined && hasFalseCheck(record.checks)) blockers.push(`${item.id}:EVIDENCE_CHECKS_FAILED:${evidence.path}`);
      verifyEmbeddedArtifacts(path.dirname(file), input.docsRoot, record as unknown as Record<string, unknown>, item.id, blockers);
      if (record.review !== undefined && record.review !== null && typeof record.review === 'object' && typeof record.review.verdict === 'string' && !['pass', 'reviewed', 'READY'].includes(record.review.verdict)) blockers.push(`${item.id}:EVIDENCE_REVIEW_FAILED:${evidence.path}`);
      if (Array.isArray(record.sourceEvidence)) {
        if (record.sourceEvidence.length === 0) blockers.push(`${item.id}:SOURCE_EVIDENCE_EMPTY:${evidence.path}`);
        for (const source of record.sourceEvidence) {
          if (typeof source.path !== 'string' || source.path.includes('..') || path.isAbsolute(source.path)) { blockers.push(`${item.id}:SOURCE_EVIDENCE_UNSAFE:${evidence.path}`); continue; }
          const sourceFile = path.join(input.docsRoot, source.path);
          if (!existsSync(sourceFile)) { blockers.push(`${item.id}:SOURCE_EVIDENCE_MISSING:${source.path}`); continue; }
          if (hashFile(sourceFile) !== source.sha256) blockers.push(`${item.id}:SOURCE_EVIDENCE_HASH_MISMATCH:${source.path}`);
          if (!sourceFile.endsWith('.json')) { if (enforced) blockers.push(`${item.id}:SOURCE_EVIDENCE_NOT_JSON:${source.path}`); continue; }
          if (sourceFile.endsWith('.json')) {
            try {
              const sourceBody = JSON.parse(readFileSync(sourceFile, 'utf8'));
              if (!sourcePositive(sourceBody, enforced)) blockers.push(`${item.id}:SOURCE_EVIDENCE_FAILED:${source.path}`);
              if (sourceBody !== null && typeof sourceBody === 'object' && !Array.isArray(sourceBody)) {
                const sourceRecord = sourceBody as { binding?: { candidateHead?: unknown; workflowLoaded?: unknown; workflowBundleSha256?: unknown; subagentsBundleSha256?: unknown; gateSha256?: unknown; workflowTarballSha256?: unknown }; builds?: { workflowBundleSha256?: unknown; subagentsBundleSha256?: unknown; gateBundleSha256?: unknown }; candidateHead?: unknown; workflowTarballSha256?: unknown; workflowLoaded?: unknown };
                verifyEmbeddedArtifacts(path.dirname(sourceFile), input.docsRoot, sourceBody as Record<string, unknown>, `${item.id}:${source.path}`, blockers);
                if (sourceRecord.binding?.workflowLoaded === false || sourceRecord.workflowLoaded === false) blockers.push(`${item.id}:SOURCE_EVIDENCE_WORKFLOW_NOT_LOADED:${source.path}`);
                if (typeof sourceRecord.binding?.candidateHead === 'string' && typeof sourceRecord.candidateHead === 'string' && sourceRecord.binding.candidateHead !== sourceRecord.candidateHead) blockers.push(`${item.id}:SOURCE_EVIDENCE_CANDIDATE_CONFLICT:${source.path}`);
                const sourceHead = typeof sourceRecord.binding?.candidateHead === 'string' ? sourceRecord.binding.candidateHead : typeof sourceRecord.candidateHead === 'string' ? sourceRecord.candidateHead : undefined;
                const sourceEnv = input.manifest.environment as { workflowHead?: unknown; bundles?: { workflow?: unknown; subagents?: unknown; gate?: unknown }; candidate?: { workflow?: { sha256?: unknown } } };
                if (sourceHead === undefined) blockers.push(`${item.id}:SOURCE_EVIDENCE_CANDIDATE_MISSING:${source.path}`);
                if (sourceHead !== undefined && typeof sourceEnv.workflowHead === 'string' && sourceHead !== sourceEnv.workflowHead) blockers.push(`${item.id}:SOURCE_EVIDENCE_CANDIDATE_MISMATCH:${source.path}`);
                if (sourceHead !== undefined) {
                  const workflowBundle = typeof sourceRecord.binding?.workflowBundleSha256 === 'string' ? sourceRecord.binding.workflowBundleSha256 : typeof sourceRecord.builds?.workflowBundleSha256 === 'string' ? sourceRecord.builds.workflowBundleSha256 : undefined;
                  const subagentsBundle = typeof sourceRecord.binding?.subagentsBundleSha256 === 'string' ? sourceRecord.binding.subagentsBundleSha256 : typeof sourceRecord.builds?.subagentsBundleSha256 === 'string' ? sourceRecord.builds.subagentsBundleSha256 : undefined;
                  const gateBundle = typeof sourceRecord.binding?.gateSha256 === 'string' ? sourceRecord.binding.gateSha256 : typeof sourceRecord.builds?.gateBundleSha256 === 'string' ? sourceRecord.builds.gateBundleSha256 : undefined;
                  const workflowTarball = typeof sourceRecord.binding?.workflowTarballSha256 === 'string' ? sourceRecord.binding.workflowTarballSha256 : typeof sourceRecord.workflowTarballSha256 === 'string' ? sourceRecord.workflowTarballSha256 : undefined;
                  if (workflowBundle === undefined) blockers.push(`${item.id}:SOURCE_EVIDENCE_BUNDLE_MISSING:${source.path}`);
                  else if (typeof sourceEnv.bundles?.workflow === 'string' && workflowBundle !== sourceEnv.bundles.workflow) blockers.push(`${item.id}:SOURCE_EVIDENCE_BUNDLE_MISMATCH:${source.path}`);
                  if (subagentsBundle !== undefined && typeof sourceEnv.bundles?.subagents === 'string' && subagentsBundle !== sourceEnv.bundles.subagents) blockers.push(`${item.id}:SOURCE_EVIDENCE_SUBAGENTS_MISMATCH:${source.path}`);
                  if (gateBundle !== undefined && typeof sourceEnv.bundles?.gate === 'string' && gateBundle !== sourceEnv.bundles.gate) blockers.push(`${item.id}:SOURCE_EVIDENCE_GATE_MISMATCH:${source.path}`);
                  if (workflowTarball === undefined) blockers.push(`${item.id}:SOURCE_EVIDENCE_TARBALL_MISSING:${source.path}`);
                  else if (typeof sourceEnv.candidate?.workflow?.sha256 === 'string' && workflowTarball !== sourceEnv.candidate.workflow.sha256) blockers.push(`${item.id}:SOURCE_EVIDENCE_TARBALL_MISMATCH:${source.path}`);
                }
              }
            } catch { blockers.push(`${item.id}:SOURCE_EVIDENCE_INVALID_JSON:${source.path}`); }
          }
        }
      } else if (body !== null && typeof body === 'object' && 'sourceEvidence' in (body as Record<string, unknown>)) {
        blockers.push(`${item.id}:SOURCE_EVIDENCE_INVALID:${evidence.path}`);
      }
      const environment = input.manifest.environment as unknown as {
        workflowHead?: string;
        bundles?: { workflow?: string; subagents?: string; gate?: string };
        candidate?: { workflow?: { sha256?: string } };
      };
      if (typeof record.binding?.candidateHead === 'string' && typeof record.candidateHead === 'string' && record.binding.candidateHead !== record.candidateHead) blockers.push(`${item.id}:EVIDENCE_CANDIDATE_CONFLICT:${evidence.path}`);
      const boundHead = typeof record.binding?.candidateHead === 'string' ? record.binding.candidateHead : typeof record.candidateHead === 'string' ? record.candidateHead : undefined;
      const workflowHead = environment.workflowHead;
      if (boundHead !== undefined && typeof workflowHead === 'string' && boundHead !== workflowHead) blockers.push(`${item.id}:EVIDENCE_CANDIDATE_MISMATCH:${evidence.path}`);
      if (record.binding?.workflowLoaded === false || record.workflowLoaded === false) blockers.push(`${item.id}:EVIDENCE_WORKFLOW_NOT_LOADED:${evidence.path}`);
      if (enforced && record.binding?.workflowLoaded !== true && record.workflowLoaded !== true) blockers.push(`${item.id}:EVIDENCE_WORKFLOW_LOADED_MISSING:${evidence.path}`);
      if (record.allPassed === false || record.ok === false) blockers.push(`${item.id}:EVIDENCE_FAILED:${evidence.path}`);
      const bundleDigest = typeof record.binding?.workflowBundleSha256 === 'string' ? record.binding.workflowBundleSha256 : typeof record.builds?.workflowBundleSha256 === 'string' ? record.builds.workflowBundleSha256 : undefined;
      const expectedBundle = environment.bundles?.workflow;
      if (bundleDigest !== undefined && typeof expectedBundle === 'string' && bundleDigest !== expectedBundle) blockers.push(`${item.id}:EVIDENCE_BUNDLE_MISMATCH:${evidence.path}`);
      const tarballDigest = typeof record.binding?.workflowTarballSha256 === 'string' ? record.binding.workflowTarballSha256 : undefined;
      const expectedTarball = environment.candidate?.workflow?.sha256;
      if (tarballDigest !== undefined && typeof expectedTarball === 'string' && tarballDigest !== expectedTarball) blockers.push(`${item.id}:EVIDENCE_TARBALL_MISMATCH:${evidence.path}`);
      if (enforced) {
        if (boundHead === undefined) blockers.push(`${item.id}:EVIDENCE_UNBOUND:${evidence.path}`);
        if (bundleDigest === undefined) blockers.push(`${item.id}:EVIDENCE_BUNDLE_UNBOUND:${evidence.path}`);
        const positive = record.allPassed === true || record.ok === true
          || (typeof record.passed === 'number' && typeof record.total === 'number' && record.total > 0 && record.passed === record.total);
        if (!positive) blockers.push(`${item.id}:EVIDENCE_NOT_POSITIVE:${evidence.path}`);
      }
      const subagentsDigest = typeof record.binding?.subagentsBundleSha256 === 'string' ? record.binding.subagentsBundleSha256 : typeof record.builds?.subagentsBundleSha256 === 'string' ? record.builds.subagentsBundleSha256 : undefined;
      const gateDigest = typeof record.binding?.gateSha256 === 'string' ? record.binding.gateSha256 : typeof record.builds?.gateBundleSha256 === 'string' ? record.builds.gateBundleSha256 : undefined;
      if (typeof environment.bundles?.subagents === 'string' && subagentsDigest !== undefined && subagentsDigest !== environment.bundles.subagents) blockers.push(`${item.id}:EVIDENCE_SUBAGENTS_BUNDLE_MISMATCH:${evidence.path}`);
      if (typeof environment.bundles?.gate === 'string' && gateDigest !== undefined && gateDigest !== environment.bundles.gate) blockers.push(`${item.id}:EVIDENCE_GATE_MISMATCH:${evidence.path}`);
      if (enforced && (subagentsDigest === undefined || gateDigest === undefined)) blockers.push(`${item.id}:EVIDENCE_BUNDLE_UNBOUND:${evidence.path}`);
      if (enforced) {
        if (tarballDigest === undefined) blockers.push(`${item.id}:EVIDENCE_TARBALL_UNBOUND:${evidence.path}`);
        else if (typeof expectedTarball === 'string' && tarballDigest !== expectedTarball) blockers.push(`${item.id}:EVIDENCE_TARBALL_MISMATCH:${evidence.path}`);
      }
    }
  }
  const h7_02 = included.find((item) => item.id === 'H7-02');
  if (h7_02?.status === 'PASS') {
    const paths = (h7_02.evidence ?? []).map((entry) => entry.path);
    const requiredSurfaces = ['feature', 'bug', 'complex', 'chat-plan', 'managed-writing', 'managed-investigation', 'abnormal', 'dual-pass', 'dual-conflict', 'host-dual-pass', 'host-conflict', 'long-check', 'routing/openai-codex-gpt-6-luna.json', 'routing/openai-codex-gpt-6-1-sol.json', 'a27-slo.json'];
    for (const surface of requiredSurfaces) {
      if (!paths.some((entry) => entry.includes(surface))) blockers.push(`H7-02:SURFACE_MISSING:${surface}`);
    }
  }
  for (const id of ['H7-03', 'H7-04', 'A32', 'V24']) {
    const item = included.find((entry) => entry.id === id);
    if (item?.status !== 'PASS') continue;
    let found = false;
    for (const ref of item.evidence ?? []) {
      if (!ref.path.endsWith('.json')) continue;
      const file = path.join(input.docsRoot, ref.path);
      if (!existsSync(file)) continue;
      try {
        const body = JSON.parse(readFileSync(file, 'utf8')) as { reviewers?: unknown; reviewSummary?: unknown };
        if (Array.isArray(body.reviewers)) {
          found = true;
          for (const reason of reviewSummaryValid(input.docsRoot, body)) blockers.push(`${id}:${reason}`);
        } else if (typeof body.reviewSummary === 'string') {
          found = true;
          const summaryFile = path.join(input.docsRoot, body.reviewSummary);
          if (!existsSync(summaryFile)) blockers.push(`${id}:REVIEW_SUMMARY_MISSING:${body.reviewSummary}`);
          else {
            try { for (const reason of reviewSummaryValid(input.docsRoot, JSON.parse(readFileSync(summaryFile, 'utf8')))) blockers.push(`${id}:${reason}`); }
            catch { blockers.push(`${id}:REVIEW_SUMMARY_INVALID_JSON`); }
          }
        }
      } catch { /* invalid JSON already reported */ }
    }
    if (!found) blockers.push(`${id}:REVIEW_SUMMARY_MISSING`);
  }
  const h7_01 = included.find((item) => item.id === 'H7-01');
  const bindingEnvironment = input.manifest.environment as unknown as {
    workflowHead?: unknown;
    bundles?: { workflow?: unknown; subagents?: unknown; gate?: unknown };
    candidate?: { workflow?: { sha256?: unknown } };
  };
  if (h7_01?.status === 'PASS' && (input.phase !== 'preflight' || bindingEnvironment.workflowHead !== undefined || bindingEnvironment.bundles !== undefined)) {
    const refs = h7_01.evidence ?? [];
    let bindingPath: string | undefined;
    let bindingBody: { binding?: Record<string, unknown>; artifacts?: unknown; allPassed?: unknown } | undefined;
    for (const ref of refs) {
      if (!ref.path.endsWith('.json')) continue;
      const file = path.join(input.docsRoot, ref.path);
      if (!existsSync(file)) continue;
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as { binding?: Record<string, unknown>; artifacts?: unknown; allPassed?: unknown };
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.artifacts) && parsed.binding !== null && typeof parsed.binding === 'object') {
          bindingPath = ref.path;
          bindingBody = parsed;
          break;
        }
      } catch { /* invalid JSON already reported by evidence loop */ }
    }
    if (bindingPath === undefined || bindingBody === undefined) {
      blockers.push('H7-01:EVIDENCE_BINDING_MISSING');
    } else {
      const binding = bindingBody.binding as Record<string, unknown>;
      if (binding.candidateHead !== bindingEnvironment.workflowHead) blockers.push('H7-01:EVIDENCE_CANDIDATE_MISMATCH');
      if (binding.workflowTarballSha256 !== bindingEnvironment.candidate?.workflow?.sha256) blockers.push('H7-01:EVIDENCE_TARBALL_MISMATCH');
      if (binding.workflowBundleSha256 !== bindingEnvironment.bundles?.workflow) blockers.push('H7-01:EVIDENCE_BUNDLE_MISMATCH');
      if (binding.subagentsBundleSha256 !== bindingEnvironment.bundles?.subagents) blockers.push('H7-01:EVIDENCE_SUBAGENTS_BUNDLE_MISMATCH');
      if (binding.gateSha256 !== bindingEnvironment.bundles?.gate) blockers.push('H7-01:EVIDENCE_GATE_MISMATCH');
      if (bindingBody.allPassed !== true) blockers.push('H7-01:EVIDENCE_BINDING_FAILED');
      const artifacts = Array.isArray(bindingBody.artifacts) ? bindingBody.artifacts as Array<{ path?: unknown; sha256?: unknown }> : [];
      const requiredArtifacts = ['architecture.json', 'performance.json', 'performance.exit', 'workflow-tests.log', 'workflow-tests.exit', 'workflow-tsc.log', 'workflow-tsc.exit', 'subagents-tests.log', 'subagents-tests.exit', 'subagents-tsc.log', 'subagents-tsc.exit'];
      for (const name of requiredArtifacts) {
        const artifact = artifacts.find((entry) => typeof entry.path === 'string' && entry.path.endsWith(`/preflight/${name}`));
        if (artifact === undefined) blockers.push(`H7-01:EVIDENCE_ARTIFACT_MISSING:${name}`);
        else if (typeof artifact.path === 'string') {
          const artifactFile = path.join(input.docsRoot, artifact.path);
          if (!existsSync(artifactFile)) blockers.push(`H7-01:EVIDENCE_ARTIFACT_FILE_MISSING:${artifact.path}`);
          else if (artifact.sha256 !== hashFile(artifactFile)) blockers.push(`H7-01:EVIDENCE_ARTIFACT_HASH_MISMATCH:${artifact.path}`);
        }
      }
      for (const artifact of artifacts) {
        if (typeof artifact.path !== 'string' || artifact.path.includes('..') || path.isAbsolute(artifact.path)) { blockers.push('H7-01:EVIDENCE_ARTIFACT_UNSAFE'); continue; }
        const artifactFile = path.join(input.docsRoot, artifact.path);
        if (!existsSync(artifactFile)) blockers.push(`H7-01:EVIDENCE_ARTIFACT_FILE_MISSING:${artifact.path}`);
        else if (artifact.sha256 !== hashFile(artifactFile)) blockers.push(`H7-01:EVIDENCE_ARTIFACT_HASH_MISMATCH:${artifact.path}`);
      }
      for (const ref of refs) {
        if (ref.path === bindingPath) continue;
        const artifact = artifacts.find((entry) => entry.path === ref.path);
        if (artifact === undefined) blockers.push(`H7-01:EVIDENCE_ARTIFACT_UNBOUND:${ref.path}`);
        else if (artifact.sha256 !== ref.sha256) blockers.push(`H7-01:EVIDENCE_ARTIFACT_HASH_MISMATCH:${ref.path}`);
      }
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
