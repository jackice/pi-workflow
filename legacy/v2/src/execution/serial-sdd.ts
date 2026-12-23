import type { CheckRunEvidence } from '../evidence/check-runner.ts';
import { greenPassed, redAssertionObserved } from '../evidence/check-report.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import { captureGitBaseline, committedChangedPaths, validateScope } from '../evidence/scope.ts';
import { createRegressionBinding, verifyRegressionBinding, type RegressionBinding } from '../evidence/regression.ts';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FileSnapshot } from './red-rebuild.ts';
import type { EngineeringTask } from '../core/reducer.ts';
import { RepairLoop } from './repair-loop.ts';
import { runManagedCheck, type ManagedCheckBinding, type ManagedCheckClaimPort, type ManagedCheckLeasePort } from './managed-check.ts';
import type { ReviewCheckSummary } from '../evidence/review-package.ts';

export interface SddTaskInput {
  readonly task: EngineeringTask;
  readonly redCheck: CheckDefinition;
  readonly greenCheck: CheckDefinition;
  readonly redChecks?: readonly CheckDefinition[];
  readonly greenChecks?: readonly CheckDefinition[];
}

export interface SddPackageRef {
  readonly ref: string;
  readonly digest: string;
}

export interface SddReviewOutcome {
  readonly fresh: boolean;
  readonly reused: boolean;
  readonly cleanup: 'confirmed' | 'unknown';
  readonly verdict: 'pass' | 'fail';
  readonly schemaValid: boolean;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly reasons?: readonly string[];
}

export interface SerialSddPorts {
  implement(input: { task: EngineeringTask; phase: 'red' | 'green'; round: number }): Promise<{ cleanup: 'confirmed' | 'unknown'; evidenceRef?: string }>;
  packageFor(input: { task: EngineeringTask; round: number; checks?: readonly ReviewCheckSummary[] }): Promise<SddPackageRef>;
  review(input: { task: EngineeringTask; package: SddPackageRef; round: number }): Promise<SddReviewOutcome>;
  /** 有前置 Task 时，在临时树重建后继 Red；缺省退回当前树直接 Red。 */
  rebuildSuccessorRed?(input: {
    repoRoot: string;
    baseOid: string;
    productionFiles: readonly FileSnapshot[];
    testFiles: readonly FileSnapshot[];
    check: CheckDefinition;
  }): Promise<{ exitCode: number | null; cleanup: 'confirmed' | 'unknown'; currentTreeUnchanged: boolean; stderr: string; evidence?: CheckRunEvidence }>;
  integrationCheck: CheckDefinition;
  integrationChecks?: readonly CheckDefinition[];
  finalReview(input: { round: number; packages: readonly SddPackageRef[] }): Promise<SddReviewOutcome>;
  /** H3-01：受管检查必须先 Gate lease，再 workspace claim，再 spawn。 */
  managedCheck?: {
    lease: ManagedCheckLeasePort;
    claim: ManagedCheckClaimPort;
    persist?: (evidence: CheckRunEvidence, binding: ManagedCheckBinding) => Promise<void>;
    persistPending?: (pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding) => Promise<void>;
    finalizePending?: (pending: { pendingId: string; checkId: string; cleanupConfirmed: boolean; releaseConfirmed: boolean }, binding: ManagedCheckBinding) => Promise<void>;
    ownerRef?: string;
    authorizationRef?: string;
    executionIdentityDigest?: string;
    controllerGeneration?: number;
  };
}

export interface SerialSddResult {
  readonly status: 'completed' | 'blocked' | 'failed';
  readonly reasons: readonly string[];
  readonly completed: readonly string[];
  readonly evidence: Readonly<Record<string, { red: CheckRunEvidence; green: CheckRunEvidence; reds?: readonly CheckRunEvidence[]; greens?: readonly CheckRunEvidence[]; bindings?: readonly RegressionBinding[]; package: SddPackageRef; binding?: RegressionBinding }>>;
}

export async function runSerialSdd(input: {
  root: string;
  tasks: readonly SddTaskInput[];
  allowedPaths: readonly string[];
  ports: SerialSddPorts;
}): Promise<SerialSddResult> {
  const reasons: string[] = [];
  const ids = new Set(input.tasks.map((entry) => entry.task.id));
  if (ids.size !== input.tasks.length) reasons.push('DUPLICATE_TASK_ID');
  for (const entry of input.tasks) {
    for (const dependency of entry.task.dependencies) {
      if (!ids.has(dependency)) reasons.push(`UNKNOWN_DEPENDENCY:${dependency}`);
    }
    for (const owned of entry.task.ownedPaths) {
      if (!input.allowedPaths.some((pattern) => pattern === '**' || pattern === owned || (pattern.endsWith('/**') && (owned === pattern.slice(0, -3) || owned.startsWith(`${pattern.slice(0, -3)}/`))))) reasons.push(`TASK_PATH_OUT_OF_SCOPE:${entry.task.id}:${owned}`);
    }
  }
  if (reasons.length > 0) return { status: 'blocked', reasons, completed: [], evidence: {} };

  if (input.ports.managedCheck === undefined) return { status: 'blocked', reasons: ['MANAGED_CHECK_REQUIRED'], completed: [], evidence: {} };
  const runCheckPort = async (definition: CheckDefinition): Promise<CheckRunEvidence> => runManagedCheck({
    definition, root: input.root,
    lease: input.ports.managedCheck!.lease,
    claim: input.ports.managedCheck!.claim,
    ...(input.ports.managedCheck!.persist === undefined ? {} : { persist: input.ports.managedCheck!.persist }),
    ...(input.ports.managedCheck!.persistPending === undefined ? {} : { persistPending: input.ports.managedCheck!.persistPending }),
    ...(input.ports.managedCheck!.finalizePending === undefined ? {} : { finalizePending: input.ports.managedCheck!.finalizePending }),
    ...(input.ports.managedCheck!.ownerRef === undefined ? {} : { ownerRef: input.ports.managedCheck!.ownerRef }),
    ...(input.ports.managedCheck!.authorizationRef === undefined ? {} : { authorizationRef: input.ports.managedCheck!.authorizationRef }),
    ...(input.ports.managedCheck!.executionIdentityDigest === undefined ? {} : { executionIdentityDigest: input.ports.managedCheck!.executionIdentityDigest }),
    ...(input.ports.managedCheck!.controllerGeneration === undefined ? {} : { controllerGeneration: input.ports.managedCheck!.controllerGeneration }),
  });
  const baseline = captureGitBaseline(input.root);
  const baseOid = execFileSync('git', ['-C', input.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const completed: string[] = [];
  const evidence: Record<string, { red: CheckRunEvidence; green: CheckRunEvidence; reds?: readonly CheckRunEvidence[]; greens?: readonly CheckRunEvidence[]; bindings?: readonly RegressionBinding[]; package: SddPackageRef; binding?: RegressionBinding }> = {};

  for (const entry of input.tasks) {
    if (entry.task.dependencies.some((dependency) => !completed.includes(dependency))) {
      return { status: 'blocked', reasons: [`DEPENDENCY_NOT_DONE:${entry.task.id}`], completed, evidence };
    }
    if (entry.task.dependencies.length > 0 && input.ports.rebuildSuccessorRed === undefined) {
      return { status: 'blocked', reasons: [`REBUILD_PORT_REQUIRED:${entry.task.id}`], completed, evidence };
    }
    const redChecks = entry.redChecks ?? [entry.redCheck];
    const greenChecks = entry.greenChecks ?? [entry.greenCheck];
    const redPhase = await input.ports.implement({ task: entry.task, phase: 'red', round: 1 });
    if (redPhase.cleanup !== 'confirmed') return { status: 'blocked', reasons: [`IMPLEMENT_RED_CLEANUP_UNKNOWN:${entry.task.id}`], completed, evidence };
    const bindings: RegressionBinding[] = [];
    for (let checkIndex = 0; checkIndex < greenChecks.length; checkIndex += 1) {
      const greenCheck = greenChecks[checkIndex]!;
      const redCheck = redChecks[Math.min(checkIndex, redChecks.length - 1)]!;
      try {
        bindings.push(createRegressionBinding({
          root: input.root,
          check: greenCheck,
          expectedCase: greenCheck.report?.expectedCase ?? redCheck.regression?.id ?? redCheck.id,
          executable: greenCheck.argv[0] ?? 'unknown',
          envDigest: 'sdd-managed',
        }));
      } catch (error) {
        return { status: 'blocked', reasons: [`REGRESSION_BINDING_MISSING:${entry.task.id}:${error instanceof Error ? error.message : String(error)}`], completed, evidence };
      }
    }
    const reds: CheckRunEvidence[] = [];
    const productionFiles: FileSnapshot[] = [];
    for (const dependency of entry.task.dependencies) {
      const previous = input.tasks.find((candidate) => candidate.task.id === dependency);
      for (const owned of previous?.task.ownedPaths ?? []) {
        try { productionFiles.push({ path: owned, content: readFileSync(path.join(input.root, owned), 'utf8') }); } catch { /* missing predecessor file is caught below */ }
      }
    }
    for (const redCheck of redChecks) {
      let red: CheckRunEvidence;
      if (entry.task.dependencies.length > 0 && input.ports.rebuildSuccessorRed !== undefined) {
        const testFiles = (redCheck.regression?.testInputs ?? []).map((relative) => ({ path: relative, content: readFileSync(path.join(input.root, relative), 'utf8') }));
        const rebuilt = await input.ports.rebuildSuccessorRed({ repoRoot: input.root, baseOid, productionFiles, testFiles, check: redCheck });
        if (rebuilt.cleanup !== 'confirmed' || !rebuilt.currentTreeUnchanged) return { status: 'failed', reasons: [`RED_REBUILD_UNSAFE:${entry.task.id}`], completed, evidence };
        const rebuiltEvidence: CheckRunEvidence = rebuilt.evidence ?? { id: `${entry.task.id}-rebuilt`, checkId: redCheck.id, argv: redCheck.argv, cwd: input.root, startedAt: 0, endedAt: 0, exitCode: rebuilt.exitCode, signal: null, timedOut: false, cleanup: 'confirmed', stdout: '', stderr: rebuilt.stderr, stdoutHash: createHash('sha256').update('').digest('hex'), stderrHash: createHash('sha256').update(rebuilt.stderr).digest('hex') };
        if (!redAssertionObserved(rebuiltEvidence, redCheck)) return { status: 'failed', reasons: [`RED_REBUILD_NOT_ASSERTION:${entry.task.id}`], completed, evidence };
        red = rebuiltEvidence;
      } else {
        red = await runCheckPort(redCheck);
        if (!redAssertionObserved(red, redCheck)) {
          return { status: 'failed', reasons: [`RED_NOT_ASSERTION:${entry.task.id}`], completed, evidence };
        }
      }
      reds.push(red);
    }
    const repair = new RepairLoop({ maxRounds: 3 });
    for (;;) {
      const greenPhase = await input.ports.implement({ task: entry.task, phase: 'green', round: repair.snapshot().attempts.length + 1 });
      if (greenPhase.cleanup !== 'confirmed') return { status: 'blocked', reasons: [`IMPLEMENT_GREEN_CLEANUP_UNKNOWN:${entry.task.id}`], completed, evidence };
      for (let checkIndex = 0; checkIndex < bindings.length; checkIndex += 1) {
        const greenCheck = greenChecks[checkIndex]!;
        const verified = verifyRegressionBinding({
          binding: bindings[checkIndex]!,
          root: input.root,
          check: greenCheck,
          executable: greenCheck.argv[0] ?? 'unknown',
          envDigest: 'sdd-managed',
        });
        if (!verified.valid) return { status: 'failed', reasons: [`REGRESSION_BINDING_INVALID:${entry.task.id}:${verified.reasons.join(',')}`], completed, evidence };
      }
      const greens: CheckRunEvidence[] = [];
      let greenFailed = false;
      for (const greenCheck of greenChecks) {
        const green = await runCheckPort(greenCheck);
        if (!greenPassed(green, greenCheck)) { greenFailed = true; break; }
        greens.push(green);
      }
      if (greenFailed) {
        repair.record({ passed: false, improved: false, failureReason: 'GREEN_NOT_PASSED' });
        const decision = repair.next();
        if (decision.action === 'blocked') return { status: 'blocked', reasons: [`TASK_REPAIR_BLOCKED:${entry.task.id}:${decision.reasons.join(',')}`], completed, evidence };
        continue;
      }
      const summary = (value: CheckRunEvidence): ReviewCheckSummary => ({ id: value.id, checkId: value.checkId, exitCode: value.exitCode, stdoutHash: value.stdoutHash, stderrHash: value.stderrHash, cleanup: value.cleanup });
      const pkg = await input.ports.packageFor({ task: entry.task, round: repair.snapshot().attempts.length + 1, checks: [...reds.map(summary), ...greens.map(summary)] });
      const review = await input.ports.review({ task: entry.task, package: pkg, round: repair.snapshot().attempts.length + 1 });
      if (review.fresh !== true || review.reused || !review.schemaValid || review.cleanup !== 'confirmed') {
        return { status: 'failed', reasons: [`REVIEW_NOT_ELIGIBLE:${entry.task.id}${review.reasons && review.reasons.length > 0 ? `:${review.reasons.join(',')}` : ''}`], completed, evidence };
      }
      if (review.verdict === 'pass') {
        evidence[entry.task.id] = { red: reds[0]!, green: greens[0]!, reds, greens, bindings, package: pkg, binding: bindings[0]! };
        completed.push(entry.task.id);
        break;
      }
      repair.record({ passed: false, improved: true, evidenceRef: pkg.digest });
      const decision = repair.next();
      if (decision.action === 'blocked') return { status: 'blocked', reasons: [`TASK_REPAIR_BLOCKED:${entry.task.id}:${decision.reasons.join(',')}`], completed, evidence };
    }
  }

  for (const integrationCheck of input.ports.integrationChecks ?? [input.ports.integrationCheck]) {
    const integration = await runCheckPort(integrationCheck);
    if (!greenPassed(integration, integrationCheck)) {
      return { status: 'failed', reasons: ['INTEGRATION_NOT_PASSED'], completed, evidence };
    }
  }
  const packages = Object.values(evidence).map((entry) => entry.package);
  const final = await input.ports.finalReview({ round: 1, packages });
  if (final.fresh !== true || final.reused || !final.schemaValid || final.cleanup !== 'confirmed' || final.verdict !== 'pass') {
    return { status: 'blocked', reasons: ['FINAL_REVIEW_NOT_PASS'], completed, evidence };
  }
  const after = captureGitBaseline(input.root);
  const committed = committedChangedPaths(input.root, baseOid);
  const changed = [...new Set([...baseline.changedPaths, ...after.changedPaths, ...committed])];
  const scope = validateScope({ allowedPaths: input.allowedPaths, changedPaths: changed });
  if (!scope.ok) return { status: 'failed', reasons: ['SCOPE_VIOLATION', ...scope.outOfScope.map((file) => `out:${file}`)], completed, evidence };
  return { status: 'completed', reasons: [], completed, evidence };
}
