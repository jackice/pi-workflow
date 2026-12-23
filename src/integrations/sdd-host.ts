import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { CheckDefinition } from '../evidence/check.ts';
import type { EngineeringTask } from '../core/reducer.ts';
import { freezeSddManifests, runComplexSdd, type SddApproval } from '../execution/sdd.ts';
import { runFreshReviewer, type ReviewDelegationResult } from '../execution/fresh-reviewer.ts';
import { buildReviewPackage, verifyReviewPackage } from '../evidence/review-package.ts';
import { reviewSchemaDigest } from '../evidence/review-schema.ts';
import { createRedRebuildPort } from '../execution/red-rebuild.ts';
import type { SerialSddPorts, SddReviewOutcome } from '../execution/serial-sdd.ts';
import { runManagedCheck, type ManagedCheckBinding, type ManagedCheckClaimPort, type ManagedCheckLeasePort } from '../execution/managed-check.ts';

export interface SddHostConfig {
  readonly root: string;
  readonly tasks: readonly EngineeringTask[];
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  readonly specContent: string;
  readonly planContent: string;
  readonly spec: { readonly ref: string; readonly digest: string };
  readonly plan: { readonly ref: string; readonly digest: string; readonly dependencies: Readonly<Record<string, string>> };
  readonly scope: { readonly digest: string; readonly revision: number };
  readonly allowedPaths: readonly string[];
  readonly integrationCheck: CheckDefinition;
  readonly implementer: string;
  readonly reviewer: string;
  readonly prompts?: Readonly<Record<string, { readonly red?: string; readonly green?: string }>>;
  readonly objective: string;
}

export interface HostTaskOutcome {
  readonly isError: boolean;
  readonly text: string;
  readonly ref?: { readonly runId: string; readonly attemptId: string };
  readonly state?: string;
  readonly reusedFrom?: unknown;
  readonly reuseKey?: unknown;
  readonly cleanup: 'confirmed' | 'unknown';
}

export interface SddHostResult {
  readonly status: 'completed' | 'blocked' | 'failed';
  readonly reasons: readonly string[];
  readonly completed: readonly string[];
  readonly approvals: readonly SddApproval[];
  readonly evidence: unknown;
}

function sha(value: string): string { return createHash('sha256').update(value).digest('hex'); }

function extractReport(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('REVIEW_JSON_MISSING');
  return JSON.parse(text.slice(start, end + 1));
}

function reviewPrompt(task: EngineeringTask, packageDigest: string, packageBody: string): string {
  return [
    `You are an independent reviewer for task ${task.id}.`,
    `Review package digest: ${packageDigest}.`,
    `Acceptance: ${task.acceptance.join('; ')}`,
    `Immutable package content (authoritative):\n${packageBody}`,
    'Inspect the current workspace files and tests. Do not access paths outside the workspace. Do not modify files.',
    'Return ONLY JSON: {"version":1,"verdict":"pass|fail|blocked","dimensions":{"spec":"pass|fail|not_applicable","quality":"pass|fail|not_applicable"},"summary":"...","findings":[{"severity":"critical|high|medium|low","message":"..."}]}.',
    'Code review requires exactly the spec and quality dimensions. Do not add any other dimension keys.',
  ].join('\n');
}

export async function runSddFromConfig(input: {
  config: SddHostConfig;
  agentDir: string;
  runDir: string;
  approvals: readonly SddApproval[];
  executeTask: (agent: string, task: string, name: string) => Promise<HostTaskOutcome>;
  managedCheck?: {
    lease: ManagedCheckLeasePort;
    claim: ManagedCheckClaimPort;
    persist?: (evidence: import('../evidence/check-runner.ts').CheckRunEvidence, binding: ManagedCheckBinding) => Promise<void>;
    persistPending?: (pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding) => Promise<void>;
    finalizePending?: (pending: { pendingId: string; checkId: string; cleanupConfirmed: boolean; releaseConfirmed: boolean }, binding: ManagedCheckBinding) => Promise<void>;
  };
  gate?: { query(): Promise<{ busy: boolean }> };
}): Promise<SddHostResult> {
  const { config } = input;
  if (config.reviewer === config.implementer) {
    return { status: 'blocked', reasons: ['SDD_SELF_REVIEW_FORBIDDEN'], completed: [], approvals: [], evidence: {} };
  }
  const evidenceRoot = path.join(input.runDir, 'sdd-evidence');
  mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
  const baseOid = execFileSync('git', ['-C', config.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const statusZ = execFileSync('git', ['-C', config.root, 'status', '--porcelain=v1', '-z'], { encoding: 'utf8' });
  const packageBase = { root: config.root, evidenceRoot, runId: `sdd-${Date.now()}`, baseOid, briefRef: 'sdd', briefDigest: 'b'.repeat(64), checks: [], scopePaths: config.allowedPaths };
  let reviewSeq = 0;
  const packageBodies = new Map<string, string>();

  const delegateReview = async (task: EngineeringTask, ref: string, digest: string, packageBody: string): Promise<SddReviewOutcome> => {
    const schemaDigest = reviewSchemaDigest();
    const delegation = {
      async delegate(): Promise<ReviewDelegationResult> {
        reviewSeq += 1;
        const outcome = await input.executeTask(config.reviewer, reviewPrompt(task, digest, packageBody), `review-${task.id}-${reviewSeq}`);
        if (outcome.ref === undefined) return { status: 'failed', fresh: false, reused: false, cleanup: outcome.cleanup, attempt: { runId: 'unknown', attemptId: 'unknown' } };
        const attempt = outcome.ref;
        if (outcome.isError) return { status: 'failed', fresh: true, reused: false, cleanup: outcome.cleanup, attempt };
        let structured: unknown;
        try { structured = extractReport(outcome.text); } catch { return { status: 'failed', fresh: true, reused: false, cleanup: outcome.cleanup, attempt, schemaDigest }; }
        return { status: 'succeeded', fresh: true, reused: false, cleanup: outcome.cleanup, attempt, schemaDigest, structured };
      },
    };
    const runOnce = () => runFreshReviewer({
      packageRef: ref,
      packageDigest: digest,
      kind: 'code',
      delegation,
      verifyPackage: async (packageRef, packageDigest) => verifyReviewPackage(packageRef, packageDigest),
    });
    let result = await runOnce();
    for (let attempt = 0; attempt < 2 && result.status !== 'accepted' && (result.reasons ?? []).some((reason) => String(reason).includes('INVALID_REPORT')); attempt += 1) {
      result = await runOnce();
    }
    if (result.status !== 'accepted' || result.report === undefined || result.attempt === undefined) {
      return { fresh: result.fresh === true, reused: result.reused === true, cleanup: result.cleanup ?? 'unknown', verdict: 'fail', schemaValid: false, attempt: result.attempt ?? { runId: 'review-rejected', attemptId: 'review-rejected' }, reasons: result.reasons };
    }
    return { fresh: result.fresh === true, reused: result.reused === true, cleanup: result.cleanup ?? 'confirmed', verdict: result.report.verdict === 'pass' ? 'pass' : 'fail', schemaValid: true, attempt: result.attempt };
  };

  const ports: SerialSddPorts = {
    async implement({ task, phase, round }) {
      const prompt = config.prompts?.[task.id]?.[phase]
        ?? `Implement task ${task.id} (${phase}, round ${round}). Objective: ${config.objective}. Acceptance: ${task.acceptance.join('; ')}. Owned paths: ${task.ownedPaths.join(', ')}. Do not touch files outside owned paths.`;
      const outcome = await input.executeTask(config.implementer, prompt, `implement-${task.id}-${phase}-${round}`);
      return { cleanup: outcome.isError ? 'unknown' : outcome.cleanup, ...(outcome.ref === undefined ? {} : { evidenceRef: `${outcome.ref.runId}/${outcome.ref.attemptId}` }) };
    },
    async packageFor({ task, round, checks }) {
      const built = await buildReviewPackage({ ...packageBase, taskId: task.id, round, acceptance: task.acceptance, checks: checks ?? [] });
      const files = built.manifest.files.map((entry) => `--- ${entry.path} ---\n${readFileSync(path.join(built.dir, 'files', entry.path), 'utf8')}`).join('\n');
      const manifest = readFileSync(path.join(built.dir, 'manifest.json'), 'utf8');
      packageBodies.set(built.digest, `${manifest}\n${files}`);
      return { ref: built.ref, digest: built.digest };
    },
    async review({ task, package: pkg }) {
      return delegateReview(task, pkg.ref, pkg.digest, packageBodies.get(pkg.digest) ?? '');
    },
    rebuildSuccessorRed: createRedRebuildPort({
      agentDir: input.agentDir,
      ...(input.managedCheck === undefined ? {} : {
        checkRunner: (definition, root) => runManagedCheck({
          definition, root,
          lease: input.managedCheck!.lease,
          claim: input.managedCheck!.claim,
          ...(input.managedCheck!.persist === undefined ? {} : { persist: input.managedCheck!.persist }),
          ...(input.managedCheck!.persistPending === undefined ? {} : { persistPending: input.managedCheck!.persistPending }),
          ...(input.managedCheck!.finalizePending === undefined ? {} : { finalizePending: input.managedCheck!.finalizePending }),
        }),
      }),
    }),
    integrationCheck: config.integrationCheck,
    ...(input.managedCheck === undefined ? {} : { managedCheck: input.managedCheck }),
    async finalReview({ packages }) {
      const last = packages[packages.length - 1];
      if (last === undefined) return { fresh: true, reused: false, cleanup: 'confirmed', verdict: 'fail', schemaValid: false, attempt: { runId: 'final', attemptId: 'final' } };
      const finalTask = { ...config.tasks[0]!, id: 'final', acceptance: config.tasks.flatMap((task) => task.acceptance) };
      return delegateReview(finalTask, last.ref, last.digest, packages.map((entry) => packageBodies.get(entry.digest) ?? '').join('\n\n--- cumulative package ---\n\n'));
    },
  };

  const manifests = freezeSddManifests(config.tasks, config.checks);
  if (input.gate !== undefined && (await input.gate.query()).busy) {
    return { status: 'blocked', reasons: ['SDD_GATE_BUSY: approval or execution is still in flight'], completed: [], approvals: input.approvals, evidence: {} };
  }
  const result = await runComplexSdd({
    root: config.root,
    spec: { ref: config.spec.ref, digest: config.spec.digest },
    plan: { ref: config.plan.ref, digest: config.plan.digest, dependencies: config.plan.dependencies },
    tasks: config.tasks,
    checks: config.checks,
    approvals: input.approvals,
    scope: config.scope,
    workspace: { ready: true, baseOid, clean: statusZ.length === 0 },
    allowedPaths: config.allowedPaths,
    ports,
  });
  const evidence = Object.fromEntries(Object.entries(result.evidence).map(([id, value]) => [id, {
    red: {
      exitCode: value.red.exitCode,
      stderrHash: value.red.stderrHash,
      stderr: value.red.stderr,
      ...(value.red.report === undefined ? {} : { report: value.red.report }),
      ...(config.checks[value.red.checkId] === undefined ? {} : { definition: config.checks[value.red.checkId] }),
    },
    green: {
      exitCode: value.green.exitCode,
      ...(value.green.report === undefined ? {} : { report: value.green.report }),
      ...(config.checks[value.green.checkId] === undefined ? {} : { definition: config.checks[value.green.checkId] }),
    },
    ...(value.binding === undefined ? {} : { regression: value.binding }),
    ...(value.bindings === undefined ? {} : { regressions: value.bindings }),
    package: value.package,
  }]));
  return { status: result.status, reasons: result.reasons, completed: result.completed, approvals: input.approvals, evidence };
}

export function freezeConfigManifests(config: SddHostConfig): { tasksDigest: string; checksDigest: string } {
  return freezeSddManifests(config.tasks, config.checks);
}

export function configDigest(config: SddHostConfig): string {
  return sha(canonicalJson(config));
}

export function scopeDigestOf(config: SddHostConfig): string {
  const { scope: _scope, ...rest } = config;
  return sha(canonicalJson(rest));
}

export function readSddConfig(file: string): SddHostConfig {
  const config = JSON.parse(readFileSync(file, 'utf8')) as SddHostConfig;
  return { ...config, scope: { ...config.scope, digest: scopeDigestOf(config) } };
}

export function writeSddResult(runDir: string, result: SddHostResult): string {
  const file = path.join(runDir, 'sdd', `result-${Date.now()}.json`);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  return file;
}
