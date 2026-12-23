import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EngineeringTask, WorkflowRun } from '../core/reducer.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import { captureGitBaseline, committedChangedPaths } from '../evidence/scope.ts';
import { buildReviewPackage, verifyReviewPackage, type ReviewCheckSummary } from '../evidence/review-package.ts';
import { reviewSchemaDigest } from '../evidence/review-schema.ts';
import { verifyRegressionBinding, type RegressionBinding } from '../evidence/regression.ts';
import { runFreshReviewer, type ReviewDelegationResult } from '../execution/fresh-reviewer.ts';
import { runManagedCheck, type ManagedCheckBinding } from '../execution/managed-check.ts';
import { runSerialSdd, type SerialSddPorts, type SddReviewOutcome } from '../execution/serial-sdd.ts';
import type { GateClient } from './gate.ts';
import type { HostRuntimePorts, HostRuntimeWorkspace } from './runtime-ports.ts';
import { atomicWriteFile } from '../storage/atomic.ts';
import { canonicalJson } from '../core/digest.ts';

export interface CodingTaskOutcome {
  readonly isError: boolean;
  readonly text: string;
  readonly ref?: { readonly runId: string; readonly attemptId: string };
  readonly state?: string;
  readonly cleanup: 'confirmed' | 'unknown';
}

export interface CodingLoopInput {
  readonly run: WorkflowRun;
  readonly runDir: string;
  readonly agentDir: string;
  readonly workspace: HostRuntimeWorkspace;
  readonly runtime: RuntimePorts;
  readonly gate: GateClient;
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  readonly ownerRef: string;
  readonly executeTask: (agent: string, task: string, name: string) => Promise<CodingTaskOutcome>;
  readonly implementer?: string;
  readonly reviewer?: string;
  readonly allowedPaths?: readonly string[];
  readonly authorizationRef?: string;
  readonly controllerGeneration?: number;
  readonly isActive?: () => boolean;
}

export type RuntimePorts = Pick<HostRuntimePorts, 'acquireWorkspaceClaim' | 'releaseWorkspaceClaim' | 'inspectWorkspace'> & Partial<Pick<HostRuntimePorts, 'openWorkspace' | 'closeWorkspace'>>;

export interface CodingLoopResult {
  readonly status: 'completed' | 'blocked' | 'failed';
  readonly reasons: readonly string[];
  readonly completed: readonly string[];
  readonly tasks: readonly EngineeringTask[];
  readonly evidenceIds: readonly string[];
  readonly snapshot?: { readonly ref: string; readonly digest: string };
  readonly report?: { readonly snapshotRef: string; readonly snapshotDigest: string };
  readonly handoff?: { readonly permitted: boolean; readonly reasons: readonly string[] };
  readonly regression?: { readonly verification: { readonly valid: boolean; readonly reasons: readonly string[] }; readonly binding: { readonly logicalDigest: string; readonly executionDigest: string }; readonly redEvidenceId?: string; readonly greenEvidenceId?: string };
  readonly review?: { readonly verdict: 'pass' | 'fail' | 'blocked'; readonly dimensions: { readonly spec: string; readonly quality: string }; readonly fresh: boolean; readonly reused: boolean; readonly attempt: { readonly runId: string; readonly attemptId: string }; readonly packageDigest: string; readonly currentPackageDigest: string; readonly packageRef?: string; readonly workspaceDigest?: string; readonly schemaValid: boolean; readonly cleanup: 'confirmed' | 'unknown' } | undefined;
}

export function codingImplementPrompt(input: {
  readonly task: EngineeringTask;
  readonly phase: 'red' | 'green';
  readonly round: number;
  readonly goal: string;
  readonly checks: readonly CheckDefinition[];
}): string {
  const checkHints = input.checks.map((check) => {
    const exitCodes = input.phase === 'red' ? (check.redExpectedExitCodes ?? [1]) : check.expectedExitCodes;
    const report = check.report === undefined ? '' : `, report ${check.report.path} expectedCase ${check.report.expectedCase}`;
    const regression = check.regression === undefined ? '' : `, test inputs ${check.regression.testInputs.join(', ')}`;
    return `Check ${check.id}: ${check.argv.join(' ')}, expected exit ${exitCodes.join('/')}${report}${regression}`;
  }).join('; ');
  const phaseInstruction = input.phase === 'red'
    ? 'Red phase only: establish or confirm the failing regression test; do NOT implement the production fix and do NOT modify production source files. If the required test already exists and fails against the current code, make no file changes.'
    : 'Green phase: implement only the production change needed to satisfy the task and checks. Do not weaken test inputs.';
  return [
    `Implement task ${input.task.id} (${input.phase}, round ${input.round}). ${phaseInstruction}`,
    `Objective: ${input.goal}.`,
    `Acceptance: ${input.task.acceptance.join('; ')}.`,
    checkHints,
    `Owned paths: ${input.task.ownedPaths.join(', ')}. Do not touch files outside owned paths.`,
  ].join(' ');
}

function sha(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function readPackageBody(dir: string): string {
  const manifestFile = path.join(dir, 'manifest.json');
  if (!existsSync(manifestFile)) return '';
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as { files?: Array<{ path?: string }> };
  const manifestText = readFileSync(manifestFile, 'utf8');
  const files = (manifest.files ?? []).map((entry) => {
    const relative = entry.path ?? '';
    const file = path.join(dir, 'files', relative);
    return existsSync(file) ? `--- ${relative} ---\n${readFileSync(file, 'utf8')}` : `--- ${relative} ---\n[missing]`;
  }).join('\n');
  return `${manifestText}\n${files}`;
}

function reviewPrompt(kind: 'code' | 'document', task: EngineeringTask | undefined, packageDigest: string, body: string): string {
  const acceptance = task?.acceptance?.join('; ') ?? 'cumulative changeset';
  const dimensions = kind === 'code' ? '"spec":"pass|fail","quality":"pass|fail"' : '"spec":"pass|fail","quality":"pass|fail|not_applicable"';
  return [
    `You are an independent fresh reviewer for a ${kind} change.`,
    `Task: ${task?.id ?? 'final'}`,
    `Review package digest: ${packageDigest}.`,
    `Acceptance: ${acceptance}`,
    `Immutable package content (authoritative):\n${body}`,
    'Inspect the current workspace files and tests if needed. Do not modify files or run mutating commands.',
    `Return ONLY JSON: {"version":1,"verdict":"pass|fail|blocked","dimensions":{${dimensions}},"summary":"...","findings":[{"severity":"critical|high|medium|low","message":"..."}]}.`,
    'Code review requires exactly spec and quality dimensions. Do not add any other dimension keys.',
  ].join('\n');
}

async function freshReview(input: {
  executeTask: CodingLoopInput['executeTask'];
  reviewer: string;
  task: EngineeringTask | undefined;
  packageRef: string;
  packageDigest: string;
  packageBody: string;
  kind: 'code' | 'document';
  name: string;
  implementationAttempts: ReadonlySet<string>;
  seenReviewAttempts: Set<string>;
}): Promise<SddReviewOutcome> {
  const schemaDigest = reviewSchemaDigest();
  const delegation = {
    async delegate(): Promise<ReviewDelegationResult> {
      const outcome = await input.executeTask(input.reviewer, reviewPrompt(input.kind, input.task, input.packageDigest, input.packageBody), input.name);
      if (outcome.ref === undefined) {
        return { status: 'failed', fresh: false, reused: false, cleanup: outcome.cleanup, attempt: { runId: '', attemptId: '' } };
      }
      const refKey = `${outcome.ref.runId}/${outcome.ref.attemptId}`;
      if (outcome.state !== 'succeeded') {
        return { status: 'failed', fresh: false, reused: outcome.state === 'reused' || outcome.state === 'resumed' || outcome.state === 'follow_up', cleanup: outcome.cleanup, attempt: outcome.ref };
      }
      if (input.implementationAttempts.has(refKey) || input.seenReviewAttempts.has(refKey)) {
        return { status: 'failed', fresh: false, reused: true, cleanup: outcome.cleanup, attempt: outcome.ref };
      }
      input.seenReviewAttempts.add(refKey);
      if (outcome.isError) return { status: 'failed', fresh: true, reused: false, cleanup: outcome.cleanup, attempt: outcome.ref };
      let structured: unknown;
      try {
        const start = outcome.text.indexOf('{');
        const end = outcome.text.lastIndexOf('}');
        if (start < 0 || end <= start) throw new Error('REVIEW_JSON_MISSING');
        structured = JSON.parse(outcome.text.slice(start, end + 1));
      } catch {
        return { status: 'failed', fresh: true, reused: false, cleanup: outcome.cleanup, attempt: outcome.ref, schemaDigest };
      }
      return { status: 'succeeded', fresh: true, reused: false, cleanup: outcome.cleanup, attempt: outcome.ref, schemaDigest, structured };
    },
  };
  const result = await runFreshReviewer({
    packageRef: input.packageRef,
    packageDigest: input.packageDigest,
    kind: input.kind,
    delegation,
    verifyPackage: async (packageRef, packageDigest) => verifyReviewPackage(packageRef, packageDigest),
  });
  if (result.status !== 'accepted' || result.report === undefined || result.attempt === undefined) {
    return {
      fresh: result.fresh === true,
      reused: result.reused === true,
      cleanup: result.cleanup ?? 'unknown',
      verdict: 'fail',
      schemaValid: false,
      attempt: result.attempt ?? { runId: '', attemptId: '' },
      reasons: result.reasons,
    };
  }
  const report = result.report;
  return {
    fresh: true,
    reused: false,
    cleanup: result.cleanup ?? 'confirmed',
    verdict: report.verdict === 'pass' ? 'pass' : 'fail',
    schemaValid: true,
    attempt: result.attempt,
  };
}

function readChecks(runDir: string): Array<Record<string, unknown>> {
  const dir = path.join(runDir, 'check-evidence');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json') && !name.startsWith('pending-')).map((name) => {
    try { return JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Record<string, unknown>; } catch { return undefined; }
  }).filter((entry): entry is Record<string, unknown> => entry !== undefined);
}

function writeCheckEvidence(dir: string, evidence: Record<string, unknown>, binding: ManagedCheckBinding, ownerRef: string, deliverableDigest?: string): void {
  mkdirSync(dir, { recursive: true });
  const accessBinding = {
    leaseRef: binding.leaseId,
    ...(binding.claimRef === undefined ? {} : { claimRef: binding.claimRef }),
    mode: binding.mode ?? (binding.claimRef === undefined ? 'inline-collaboration' : 'managed'),
    ownerRef,
    releaseConfirmed: binding.releaseConfirmed,
    ...(binding.pendingId === undefined ? {} : { pendingId: binding.pendingId }),
    ...(binding.requestId === undefined ? {} : { requestId: binding.requestId }),
    ...(binding.workspaceRef === undefined ? {} : { workspaceRef: binding.workspaceRef }),
    ...(binding.cleanupUnconfirmed === true ? { cleanupUnconfirmed: true } : {}),
    ...(binding.checkExecutionId === undefined ? {} : { checkExecutionId: binding.checkExecutionId }),
    ...(binding.operationIds === undefined ? {} : { operationIds: binding.operationIds }),
    ...(binding.authorizationRef === undefined ? {} : { authorizationRef: binding.authorizationRef }),
    ...(binding.executionIdentityDigest === undefined ? {} : { executionIdentityDigest: binding.executionIdentityDigest }),
    ...(binding.controllerGeneration === undefined ? {} : { controllerGeneration: binding.controllerGeneration }),
    ...(binding.claimReceiptRef === undefined ? {} : { claimReceiptRef: binding.claimReceiptRef }),
    ...(binding.claimReceiptDigest === undefined ? {} : { claimReceiptDigest: binding.claimReceiptDigest }),
    ...(binding.leaseGeneration === undefined ? {} : { leaseGeneration: binding.leaseGeneration }),
    ...(binding.canonicalRoot === undefined ? {} : { canonicalRoot: binding.canonicalRoot }),
    ...(binding.canonicalCwd === undefined ? {} : { canonicalCwd: binding.canonicalCwd }),
  };
  atomicWriteFile(path.join(dir, `${String(evidence.id)}.json`), `${JSON.stringify({ ...evidence, ...(binding.definition === undefined ? {} : { definition: binding.definition }), accessBinding, ...(deliverableDigest === undefined ? {} : { deliverableDigest }) })}\n`);
  if (binding.pendingId !== undefined) {
    const pending = path.join(dir, `pending-${binding.pendingId}.json`);
    if (binding.releaseConfirmed && binding.cleanupUnconfirmed !== true) {
      if (existsSync(pending)) rmSync(pending, { force: true });
    } else if (existsSync(pending)) {
      atomicWriteFile(pending, `${JSON.stringify({ id: binding.pendingId, cleanup: evidence.cleanup === 'confirmed' ? 'confirmed' : 'unknown', accessBinding: { leaseRef: binding.leaseId, claimRef: binding.claimRef, ownerRef, releaseConfirmed: binding.releaseConfirmed, pendingId: binding.pendingId, ...(binding.requestId === undefined ? {} : { requestId: binding.requestId }), ...(binding.workspaceRef === undefined ? {} : { workspaceRef: binding.workspaceRef }) } }, null, 2)}\n`);
    }
  }
}

function writePending(dir: string, ownerRef: string, pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding): void {
  mkdirSync(dir, { recursive: true });
  atomicWriteFile(path.join(dir, `pending-${pending.pendingId}.json`), `${JSON.stringify({ id: pending.pendingId, checkId: pending.checkId, pending: true, accessBinding: { leaseRef: binding.leaseId, ...(binding.claimRef === undefined ? {} : { claimRef: binding.claimRef }), mode: binding.mode ?? (binding.claimRef === undefined ? 'inline-collaboration' : 'managed'), ownerRef, releaseConfirmed: false, pendingId: pending.pendingId, ...(binding.requestId === undefined ? {} : { requestId: binding.requestId }), ...(binding.workspaceRef === undefined ? {} : { workspaceRef: binding.workspaceRef }), ...(binding.checkExecutionId === undefined ? {} : { checkExecutionId: binding.checkExecutionId }), ...(binding.operationIds === undefined ? {} : { operationIds: binding.operationIds }) } }, null, 2)}\n`);
}

function finalizePending(dir: string, pendingId: string, cleanupConfirmed: boolean, releaseConfirmed: boolean): void {
  const pendingFile = path.join(dir, `pending-${pendingId}.json`);
  if (!existsSync(pendingFile)) return;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(readFileSync(pendingFile, 'utf8')) as Record<string, unknown>; } catch { return; }
  raw.cleanup = cleanupConfirmed ? 'confirmed' : 'unknown';
  const binding = (raw.accessBinding ?? {}) as Record<string, unknown>;
  raw.accessBinding = { ...binding, releaseConfirmed: cleanupConfirmed && releaseConfirmed, ...(cleanupConfirmed ? {} : { cleanupUnconfirmed: true }) };
  if (cleanupConfirmed && releaseConfirmed) {
    const hasEvidence = readdirSync(dir).some((name) => {
      if (name.startsWith('pending-') || !name.endsWith('.json')) return false;
      try { return (JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as { accessBinding?: { pendingId?: unknown } }).accessBinding?.pendingId === pendingId; } catch { return false; }
    });
    if (hasEvidence) { rmSync(pendingFile, { force: true }); return; }
  }
  atomicWriteFile(pendingFile, `${JSON.stringify(raw, null, 2)}\n`);
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  atomicWriteFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

function buildSnapshot(input: { root: string; baseOid: string; baseline: ReturnType<typeof captureGitBaseline>; runDir: string }): { ref: string; digest: string; changedPaths: readonly string[] } {
  const current = captureGitBaseline(input.root);
  const committed = committedChangedPaths(input.root, input.baseOid);
  const changedPaths = [...new Set([...input.baseline.changedPaths, ...current.changedPaths, ...committed])].sort();
  let diff = '';
  try { diff = execFileSync('git', ['-C', input.root, 'diff', '--binary', `${input.baseOid}..HEAD`, '--'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch { diff = ''; }
  const snapshot = { version: 1, schema: 'workflow-snapshot@1', root: input.root, baseOid: input.baseOid, headOid: (() => { try { return execFileSync('git', ['-C', input.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return input.baseOid; } })(), statusZ: current.statusZ, workspaceDigest: current.digest, changedPaths, diffDigest: sha(diff) };
  const digest = sha(canonicalJson(snapshot));
  const file = path.join(input.runDir, 'snapshot.json');
  writeJson(file, { ...snapshot, ref: file, digest });
  return { ref: file, digest, changedPaths };
}

function writeFinalReview(runDir: string, outcome: SddReviewOutcome, packageDigest: string, packageRef: string, workspaceDigest: string): CodingLoopResult['review'] {
  const review = {
    verdict: outcome.verdict === 'pass' ? 'pass' as const : outcome.verdict === 'fail' ? 'fail' as const : 'fail' as const,
    dimensions: { spec: outcome.schemaValid && outcome.verdict === 'pass' ? 'pass' : 'fail', quality: outcome.schemaValid && outcome.verdict === 'pass' ? 'pass' : 'fail' },
    fresh: outcome.fresh,
    reused: outcome.reused,
    attempt: outcome.attempt,
    packageDigest,
    currentPackageDigest: packageDigest,
    packageRef,
    workspaceDigest,
    schemaValid: outcome.schemaValid,
    cleanup: outcome.cleanup,
  };
  writeJson(path.join(runDir, 'final-review.json'), review);
  return review;
}

/** 生产 coding task-loop：真实 managed checks + 回归绑定 + fresh reviewer；只由 host 阶段控制器调用。 */
export async function runCodingTaskLoop(input: CodingLoopInput): Promise<CodingLoopResult> {
  const { run, runDir, runtime, gate, checks } = input;
  const workspace = { ...input.workspace, root: (() => { try { return realpathSync(input.workspace.root); } catch { return input.workspace.root; } })() };
  const baseOid = execFileSync('git', ['-C', workspace.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const baseline = captureGitBaseline(workspace.root);
  if (run.tasks.length === 0) return { status: 'blocked', reasons: ['TASKS_MISSING'], completed: [], tasks: run.tasks, evidenceIds: [] };
  const taskChecks = new Map<string, CheckDefinition[]>();
  for (const task of run.tasks) {
    if (task.checkIds.length === 0) return { status: 'blocked', reasons: [`CHECK_MISSING:${task.id}`], completed: [], tasks: run.tasks, evidenceIds: [] };
    const definitions: CheckDefinition[] = [];
    for (const checkId of task.checkIds) {
      const check = checks[checkId];
      if (check === undefined) return { status: 'blocked', reasons: [`CHECK_NOT_FROZEN:${task.id}:${checkId}`], completed: [], tasks: run.tasks, evidenceIds: [] };
      definitions.push(check);
    }
    taskChecks.set(task.id, definitions);
  }
  const integrationChecks = Object.values(checks).filter((check) => check.phase === 'integration');
  const integrationCheck = integrationChecks[0];
  if (integrationCheck === undefined) return { status: 'blocked', reasons: ['INTEGRATION_CHECK_MISSING'], completed: [], tasks: run.tasks, evidenceIds: [] };
  const allowedPaths = input.allowedPaths ?? [...new Set(run.tasks.flatMap((task) => task.ownedPaths))];
  for (const task of run.tasks) {
    const definitions = taskChecks.get(task.id) ?? [];
    if (definitions.length === 0 || definitions.some((check) => check.phase !== 'red-green' || check.report === undefined)) {
      return { status: 'blocked', reasons: [`CHECK_REPORT_REQUIRED:${task.id}`], completed: [], tasks: run.tasks, evidenceIds: [] };
    }
  }
  if (allowedPaths.length === 0) return { status: 'blocked', reasons: ['TASK_SCOPE_EMPTY'], completed: [], tasks: run.tasks, evidenceIds: [] };
  const evidenceRoot = path.join(runDir, 'review-packages');
  mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
  const checkDir = path.join(runDir, 'check-evidence');
  const reviewer = input.reviewer ?? 'reviewer';
  const implementer = input.implementer ?? 'implementer';
  const reviewSeq = { value: 0 };
  let finalReviewOutcome: SddReviewOutcome = { fresh: false, reused: false, cleanup: 'unknown', verdict: 'fail', schemaValid: false, attempt: { runId: '', attemptId: '' } };
  let finalPackageDigest = '';
  let finalPackageRef = '';
  let finalReviewWorkspaceDigest = '';
  const implementationAttempts = new Set<string>();
  const seenReviewAttempts = new Set<string>();
  const checkSummaries: ReviewCheckSummary[] = [];
  const ensureActive = (): void => {
    if (input.isActive !== undefined && !input.isActive()) throw Object.assign(new Error('TASK_LOOP_PAUSED'), { code: 'TASK_LOOP_PAUSED' });
  };
  const packageBodies = new Map<string, string>();
  const integrationEvidenceIds: string[] = [];

  const acquireLease = async (): Promise<{ leaseId: string; token: string; requestId: string; generation?: number }> => {
    const requestId = randomUUID();
    const grant = await gate.tryAcquire({ ownerRef: input.ownerRef, requestId });
    if (!grant.granted) {
      const reason = 'reason' in grant && typeof grant.reason === 'string' ? grant.reason : 'DENIED';
      throw Object.assign(new Error(`GATE_LEASE_${reason.toUpperCase()}`), { code: 'GATE_LEASE_BUSY' });
    }
    return { leaseId: grant.leaseId, token: grant.token, requestId, ...(grant.record?.generation === undefined ? {} : { generation: grant.record.generation }) };
  };
  const releaseLease = async (lease: { leaseId: string; token: string }): Promise<void> => {
    const released = await gate.release(lease);
    if (released !== true) throw new Error('GATE_LEASE_RELEASE_UNCONFIRMED');
  };
  const withLease = async <T>(operation: () => Promise<T>): Promise<T> => {
    const lease = await acquireLease();
    try { return await operation(); } finally { await releaseLease(lease); }
  };
  const withReadClaim = async <T>(operation: () => Promise<T>): Promise<T> => {
    const operationId = `coding-read-${randomUUID()}`;
    const claim = await runtime.acquireWorkspaceClaim({ ownerRef: input.ownerRef, operationId, ref: workspace.ref, access: 'read' });
    try { return await operation(); } finally { await runtime.releaseWorkspaceClaim({ operationId, ref: workspace.ref, claimToken: claim.token }); }
  };
  const checkAuthorizationFields = {
    ...(input.authorizationRef === undefined ? {} : { authorizationRef: input.authorizationRef }),
    ...(input.controllerGeneration === undefined ? {} : { controllerGeneration: input.controllerGeneration }),
  };
  const checkExecutionIdentityDigest = createHash('sha256').update(JSON.stringify({ kind: 'coding-check', runId: input.run.id, ownerRef: input.ownerRef, root: input.workspace.root, workspaceRef: input.workspace.ref })).digest('hex');
  const managedCheck = {
    lease: {
      async acquire() { ensureActive(); return await acquireLease(); },
      async release(release: { leaseId: string; token: string }) {
        return await gate.release(release);
      },
    },
    claim: {
      async acquire(request?: { operationId?: string; subjectRef?: string }) {
        ensureActive();
        const claim = await runtime.acquireWorkspaceClaim({ ownerRef: input.ownerRef, operationId: request?.operationId ?? `coding-check-${randomUUID()}`, ref: workspace.ref, access: 'write', ...(request?.subjectRef === undefined ? {} : { subjectRef: request.subjectRef }) });
        return { ...claim, workspaceRef: workspace.ref };
      },
      async release(release: { claimRef: string; token: string; operationId?: string }) {
        await runtime.releaseWorkspaceClaim({ operationId: release.operationId ?? `coding-check-release-${randomUUID()}`, ref: workspace.ref, claimToken: release.token });
      },
    },
    async persistPending(pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding) { writePending(checkDir, input.ownerRef, pending, binding); },
    async finalizePending(pending: { pendingId: string; checkId: string; cleanupConfirmed: boolean; releaseConfirmed: boolean }) { finalizePending(checkDir, pending.pendingId, pending.cleanupConfirmed, pending.releaseConfirmed); },
    ...checkAuthorizationFields,
    executionIdentityDigest: checkExecutionIdentityDigest,
    async persist(evidence: unknown, binding: ManagedCheckBinding) {
      const record = evidence as { id: string; checkId: string; cleanup?: unknown };
      if (integrationChecks.some((check) => check.id === record.checkId) && !integrationEvidenceIds.includes(String(record.id))) integrationEvidenceIds.push(String(record.id));
      writeCheckEvidence(checkDir, evidence as Record<string, unknown>, binding, input.ownerRef, undefined);
    },
  };

  const ports: SerialSddPorts = {
    async implement({ task, phase, round }) {
      ensureActive();
      const outcome = await withLease(() => input.executeTask(implementer, codingImplementPrompt({ task, phase, round, goal: run.goal, checks: taskChecks.get(task.id) ?? [] }), `implement-${task.id}-${phase}-${round}`));
      if (outcome.ref !== undefined) implementationAttempts.add(`${outcome.ref.runId}/${outcome.ref.attemptId}`);
      return { cleanup: outcome.isError || (outcome.state !== undefined && outcome.state !== 'succeeded') ? 'unknown' : outcome.cleanup, ...(outcome.ref === undefined ? {} : { evidenceRef: `${outcome.ref.runId}/${outcome.ref.attemptId}` }) };
    },
    async packageFor({ task, round, checks: checkList }) {
      ensureActive();
      const built = await withLease(() => withReadClaim(() => buildReviewPackage({ root: workspace.root, evidenceRoot, runId: run.id, taskId: task.id, round, baseOid, briefRef: task.briefRef, briefDigest: task.briefDigest, acceptance: task.acceptance, checks: checkList ?? [], scopePaths: allowedPaths })));
      const body = readPackageBody(built.dir);
      packageBodies.set(built.digest, body);
      for (const summary of checkList ?? []) if (!checkSummaries.some((entry) => entry.id === summary.id)) checkSummaries.push(summary);
      return { ref: built.ref, digest: built.digest };
    },
    async review({ task, package: pkg, round }) {
      ensureActive();
      reviewSeq.value += 1;
      return await withLease(() => withReadClaim(() => freshReview({ executeTask: input.executeTask, reviewer, task, packageRef: pkg.ref, packageDigest: pkg.digest, packageBody: packageBodies.get(pkg.digest) ?? '', kind: 'code', name: `review-${task.id}-${reviewSeq.value}`, implementationAttempts, seenReviewAttempts })));
    },
    rebuildSuccessorRed: async (request) => {
      ensureActive();
      if (runtime.openWorkspace === undefined || runtime.closeWorkspace === undefined) {
        return { exitCode: null, cleanup: 'unknown', currentTreeUnchanged: false, stderr: 'RED_WORKSPACE_PORT_REQUIRED' };
      }
      const mainBefore = captureGitBaseline(workspace.root).digest;
      let temp: HostRuntimeWorkspace | undefined;
      let cleanup: 'confirmed' | 'unknown' = 'unknown';
      let evidence: Awaited<ReturnType<typeof runManagedCheck>> | undefined;
      let currentTreeUnchanged = false;
      try {
        temp = await runtime.openWorkspace({ ownerRef: input.ownerRef, operationId: `red-ws-${randomUUID()}`, baseOid: request.baseOid });
        const redWorkspacesFile = path.join(runDir, 'red-workspaces.json');
        let redWorkspaces: Array<{ workspaceId: string; generation: number }> = [];
        try { redWorkspaces = JSON.parse(readFileSync(redWorkspacesFile, 'utf8')) as Array<{ workspaceId: string; generation: number }>; } catch { redWorkspaces = []; }
        if (!redWorkspaces.some((ref) => ref.workspaceId === temp!.ref.workspaceId && ref.generation === temp!.ref.generation)) {
          redWorkspaces.push({ workspaceId: temp.ref.workspaceId, generation: temp.ref.generation });
          writeJson(redWorkspacesFile, redWorkspaces);
        }
        for (const file of [...request.productionFiles, ...request.testFiles]) {
          const target = path.join(temp.root, file.path);
          mkdirSync(path.dirname(target), { recursive: true });
          writeFileSync(target, file.content);
        }
        const tempRef = temp.ref;
        const tempClaim = {
          async acquire(claimRequest?: { operationId?: string; subjectRef?: string }) {
            const claim = await runtime.acquireWorkspaceClaim({ ownerRef: input.ownerRef, operationId: claimRequest?.operationId ?? `red-claim-${randomUUID()}`, ref: tempRef, access: 'write' as const, ...(claimRequest?.subjectRef === undefined ? {} : { subjectRef: claimRequest.subjectRef }) });
            return { ...claim, workspaceRef: tempRef };
          },
          async release(claimRelease: { claimRef: string; token: string; operationId?: string }) {
            await runtime.releaseWorkspaceClaim({ operationId: claimRelease.operationId ?? `red-release-${randomUUID()}`, ref: tempRef, claimToken: claimRelease.token });
          },
        };
        evidence = await runManagedCheck({
          definition: request.check, root: temp.root, lease: managedCheck.lease, claim: tempClaim,
          persist: managedCheck.persist, persistPending: managedCheck.persistPending, finalizePending: managedCheck.finalizePending, ownerRef: input.ownerRef, ...checkAuthorizationFields, executionIdentityDigest: checkExecutionIdentityDigest,
        });
        const mainAfter = captureGitBaseline(workspace.root).digest;
        currentTreeUnchanged = mainBefore === mainAfter;
        cleanup = evidence.cleanup === 'confirmed' && currentTreeUnchanged ? 'confirmed' : 'unknown';
      } catch (error) {
        cleanup = 'unknown';
        return { exitCode: null, cleanup, currentTreeUnchanged: false, stderr: error instanceof Error ? error.message : String(error) };
      } finally {
        if (temp !== undefined && runtime.closeWorkspace !== undefined && cleanup === 'confirmed') {
          try {
            const closed = await runtime.closeWorkspace({ operationId: `red-close-${randomUUID()}`, ref: temp.ref });
            if (closed.state !== 'closed' || closed.workspaceId !== temp.ref.workspaceId || closed.generation !== temp.ref.generation) cleanup = 'unknown';
          } catch { cleanup = 'unknown'; }
        }
      }
      if (evidence === undefined) return { exitCode: null, cleanup: 'unknown', currentTreeUnchanged, stderr: 'RED_EVIDENCE_MISSING' };
      return { exitCode: evidence.exitCode, cleanup, currentTreeUnchanged, stderr: evidence.stderr, evidence };
    },
    integrationCheck,
    integrationChecks,
    managedCheck: { ...managedCheck, ownerRef: input.ownerRef },
    async finalReview({ packages }) {
      ensureActive();
      return await withLease(() => withReadClaim(async () => {
        const workspaceBefore = captureGitBaseline(workspace.root).digest;
        const built = await buildReviewPackage({ root: workspace.root, evidenceRoot, runId: run.id, taskId: 'final', round: 1, baseOid, briefRef: 'final', briefDigest: 'f'.repeat(64), acceptance: run.tasks.flatMap((task) => task.acceptance), checks: checkSummaries, scopePaths: allowedPaths });
        finalPackageDigest = built.digest;
        finalPackageRef = built.ref;
        finalReviewWorkspaceDigest = workspaceBefore;
        const body = readPackageBody(built.dir);
        let outcome = await freshReview({ executeTask: input.executeTask, reviewer, task: undefined, packageRef: built.ref, packageDigest: built.digest, packageBody: body, kind: 'code', name: `review-final-${run.id}`, implementationAttempts, seenReviewAttempts });
        const workspaceAfter = captureGitBaseline(workspace.root).digest;
        const packageCheck = await verifyReviewPackage(built.ref, built.digest);
        if (!packageCheck.valid || workspaceBefore !== workspaceAfter) {
          outcome = { ...outcome, verdict: 'fail', schemaValid: false, reasons: [...(outcome.reasons ?? []), ...(packageCheck.valid ? [] : packageCheck.reasons), ...(workspaceBefore === workspaceAfter ? [] : ['WORKSPACE_CHANGED_DURING_REVIEW'])] };
        }
        finalReviewOutcome = outcome;
        return outcome;
      }));
    },
  };

  const taskInputs = run.tasks.map((task) => {
    const definitions = taskChecks.get(task.id) as CheckDefinition[];
    const redChecks = definitions.map((check) => ({ ...check, phase: 'red-green' as const, redExpectedExitCodes: check.redExpectedExitCodes ?? [1] }));
    const greenChecks = definitions.map((check) => ({ ...check, phase: 'green' as const, expectedExitCodes: [0] }));
    return { task, redCheck: redChecks[0]!, greenCheck: greenChecks[0]!, redChecks, greenChecks };
  });
  const result = await runSerialSdd({ root: workspace.root, tasks: taskInputs, allowedPaths, ports });
  const finalReview = writeFinalReview(runDir, finalReviewOutcome, finalPackageDigest, finalPackageRef, finalReviewWorkspaceDigest);
  const taskRecords = readChecks(runDir);
  const taskEvidence: Record<string, { redEvidenceIds: string[]; greenEvidenceIds: string[]; verification: { valid: boolean; reasons: string[] }; bindings: Array<{ logicalDigest: string; executionDigest: string }>; bindingDetails: RegressionBinding[] }> = {};
  for (const task of run.tasks) {
    const entry = result.evidence[task.id];
    if (entry === undefined) continue;
    const definitions = taskChecks.get(task.id) as CheckDefinition[];
    const reds = entry.reds ?? [entry.red];
    const greens = entry.greens ?? [entry.green];
    const bindings = entry.bindings ?? (entry.binding === undefined ? [] : [entry.binding]);
    const reasons: string[] = [];
    if (bindings.length !== greens.length) reasons.push('BINDING_COUNT_MISMATCH');
    for (let index = 0; index < bindings.length; index += 1) {
      const greenCheck = definitions[Math.min(index, definitions.length - 1)]!;
      const verified = verifyRegressionBinding({ binding: bindings[index]!, root: workspace.root, check: { ...greenCheck, phase: 'green' as const, expectedExitCodes: [0] }, executable: greenCheck.argv[0] ?? 'unknown', envDigest: 'sdd-managed' });
      if (!verified.valid) reasons.push(...verified.reasons);
    }
    taskEvidence[task.id] = {
      redEvidenceIds: reds.map((value) => value.id),
      greenEvidenceIds: greens.map((value) => value.id),
      verification: { valid: reasons.length === 0 && result.status === 'completed' && bindings.length > 0, reasons: [...new Set(reasons)] },
      bindings: bindings.map((binding) => ({ logicalDigest: binding.logicalRegressionDigest, executionDigest: binding.executionIdentityDigest })),
      bindingDetails: [...bindings],
    };
  }
  writeJson(path.join(runDir, 'task-evidence.json'), { version: 1, runId: run.id, tasks: taskEvidence });
  const first = result.evidence[run.tasks[0]?.id ?? ''];
  const regression: CodingLoopResult['regression'] = first?.binding === undefined ? undefined : (() => {
    const binding = first.binding;
    const firstTaskId = run.tasks[0]!.id;
    const firstGreen = (taskChecks.get(firstTaskId) as CheckDefinition[])[0]!;
    const verified = verifyRegressionBinding({ binding, root: workspace.root, check: { ...firstGreen, phase: 'green' as const, expectedExitCodes: [0] }, executable: firstGreen.argv[0] ?? 'unknown', envDigest: 'sdd-managed' });
    const redEvidence = taskRecords.find((entry) => entry.id === first.red.id);
    const greenEvidence = taskRecords.find((entry) => entry.id === first.green.id);
    return {
      verification: { valid: verified.valid && result.status === 'completed', reasons: verified.reasons },
      binding: { logicalDigest: binding.logicalRegressionDigest, executionDigest: binding.executionIdentityDigest },
      ...(redEvidence === undefined ? {} : { redEvidenceId: String(redEvidence.id) }),
      ...(greenEvidence === undefined ? {} : { greenEvidenceId: String(greenEvidence.id) }),
    };
  })();
  if (regression !== undefined) writeJson(path.join(runDir, 'regression.json'), regression);
  const completedTasks = run.tasks.map((task) => result.completed.includes(task.id) ? { ...task, status: 'done' as const } : task);
  const evidenceIds = result.completed.flatMap((id) => {
    const entry = result.evidence[id];
    if (entry === undefined) return [];
    const reds = entry.reds ?? [entry.red];
    const greens = entry.greens ?? [entry.green];
    return [...reds.map((value) => value.id), ...greens.map((value) => value.id), entry.package.digest];
  });
  if (integrationEvidenceIds.length > 0) evidenceIds.push(...integrationEvidenceIds);
  if (result.status === 'completed' && finalPackageDigest.length > 0) evidenceIds.push(finalPackageDigest);
  if (result.status !== 'completed') {
    return { status: result.status, reasons: result.reasons, completed: result.completed, tasks: completedTasks, evidenceIds, ...(regression === undefined ? {} : { regression }), review: finalReview };
  }
  const currentWorkspaceDigest = captureGitBaseline(workspace.root).digest;
  const finalPackageCheck = finalPackageRef.length === 0 ? { valid: false, reasons: ['FINAL_REVIEW_PACKAGE_MISSING'] } : await verifyReviewPackage(finalPackageRef, finalPackageDigest);
  if (!finalPackageCheck.valid || finalReviewWorkspaceDigest !== currentWorkspaceDigest) {
    return { status: 'blocked', reasons: ['FINAL_REVIEW_DRIFT', ...(finalPackageCheck.valid ? [] : finalPackageCheck.reasons), ...(finalReviewWorkspaceDigest === currentWorkspaceDigest ? [] : ['FINAL_REVIEW_WORKSPACE_DRIFT'])], completed: result.completed, tasks: completedTasks, evidenceIds, ...(regression === undefined ? {} : { regression }), review: finalReview };
  }
  const snapshot = await withLease(() => withReadClaim(async () => buildSnapshot({ root: workspace.root, baseOid, baseline, runDir })));
  const report = { snapshotRef: snapshot.ref, snapshotDigest: snapshot.digest };
  const pendingDir = checkDir;
  const pending = existsSync(pendingDir) ? readdirSync(pendingDir).filter((name) => name.startsWith('pending-') && name.endsWith('.json')) : [];
  const handoff = { permitted: pending.length === 0, reasons: pending.length === 0 ? [] : ['PENDING_CHECK_RECONCILE'] };
  writeJson(path.join(runDir, 'report.json'), { version: 1, runId: run.id, snapshot, changedPaths: snapshot.changedPaths, evidenceIds, regression, review: finalReview, completedAt: Date.now() });
  return { status: 'completed', reasons: [], completed: result.completed, tasks: completedTasks, evidenceIds, snapshot: { ref: snapshot.ref, digest: snapshot.digest }, report, handoff, ...(regression === undefined ? {} : { regression }), review: finalReview };
}
