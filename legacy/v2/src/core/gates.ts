import type { EngineeringTask, WorkflowRun } from './reducer.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import { greenPassed, type CheckReportSummary } from '../evidence/check-report.ts';

export type GateId = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
export type GateStatus = 'pass' | 'fail' | 'blocked' | 'not_applicable';

export interface GateCheckEvidence {
  readonly id: string;
  readonly checkId: string;
  readonly phase: 'red' | 'green' | 'integration';
  readonly expectedExitCodes?: readonly number[] | undefined;
  readonly accessBinding?: {
    readonly leaseRef?: string;
    readonly claimRef?: string;
    readonly mode?: 'managed' | 'inline-collaboration';
    readonly ownerRef?: string;
    readonly releaseConfirmed: boolean;
    readonly requestId?: string;
    readonly workspaceRef?: { readonly workspaceId: string; readonly generation: number };
    readonly cleanupUnconfirmed?: boolean;
    readonly checkExecutionId?: string;
    readonly operationIds?: { readonly acquire: string; readonly spawn: string; readonly release: string };
    readonly authorizationRef?: string;
    readonly executionIdentityDigest?: string;
    readonly controllerGeneration?: number;
    readonly claimReceiptRef?: string;
    readonly claimReceiptDigest?: string;
    readonly leaseGeneration?: number;
    readonly canonicalRoot?: string;
    readonly canonicalCwd?: string;
  } | undefined;
  readonly endedAt?: number | undefined;
  readonly deliverableDigest?: string | undefined;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly cleanup: 'confirmed' | 'unknown';
  readonly assertionFailure?: boolean | undefined;
  readonly report?: CheckReportSummary | undefined;
  readonly definition?: CheckDefinition | undefined;
}

export interface GateReviewEvidence {
  readonly verdict: 'pass' | 'fail' | 'blocked';
  readonly kind?: 'code' | 'document' | undefined;
  readonly dimensions: { readonly spec: string; readonly quality: string };
  readonly fresh: boolean;
  readonly reused: boolean;
  readonly attempt?: { readonly runId: string; readonly attemptId: string } | undefined;
  readonly packageDigest: string;
  readonly currentPackageDigest?: string | undefined;
  readonly schemaValid: boolean;
}

export interface GateApproval {
  readonly kind: 'spec' | 'plan' | 'scope' | 'check-manifest' | 'outline' | 'draft' | 'alternative-check';
  readonly targetDigest: string;
}

export interface GateContext {
  readonly run: WorkflowRun;
  readonly stage?: { readonly kind: string; readonly target?: string } | undefined;
  readonly scope?: { readonly revision: number; readonly digest: string; readonly baseClean: boolean } | undefined;
  readonly plan?: { readonly standardPlanDigest?: string } | undefined;
  readonly checks: readonly GateCheckEvidence[];
  readonly regression?: {
    readonly verification: { readonly valid: boolean; readonly reasons: readonly string[] };
    readonly binding: { readonly logicalDigest: string; readonly executionDigest: string };
    readonly redEvidenceId?: string | undefined;
    readonly greenEvidenceId?: string | undefined;
  } | undefined;
  readonly taskEvidenceRequired?: boolean | undefined;
  readonly taskEvidence?: Readonly<Record<string, {
    readonly redEvidenceIds: readonly string[];
    readonly greenEvidenceIds: readonly string[];
    readonly verification: { readonly valid: boolean; readonly reasons: readonly string[] };
    readonly bindings: readonly { readonly logicalDigest: string; readonly executionDigest: string }[];
  }>> | undefined;
  readonly review?: GateReviewEvidence | undefined;
  readonly snapshot?: { readonly ref: string; readonly digest: string } | undefined;
  readonly report?: { readonly snapshotRef: string; readonly snapshotDigest: string } | undefined;
  readonly handoff?: { readonly permitted: boolean; readonly reasons: readonly string[] } | undefined;
  readonly approvals?: readonly GateApproval[] | undefined;
  readonly specReview?: (GateReviewEvidence & { readonly digest: string; readonly currentDigest: string }) | undefined;
  readonly planReview?: (GateReviewEvidence & { readonly digest: string; readonly currentDigest: string }) | undefined;
  readonly tasks?: readonly EngineeringTask[] | undefined;
  readonly integration?: GateCheckEvidence | undefined;
  readonly integrations?: readonly GateCheckEvidence[] | undefined;
  readonly deliverable?: { readonly digest: string; readonly state: 'draft' | 'reviewed' | 'approved' | 'blocked' } | undefined;
  readonly finalReview?: GateReviewEvidence | undefined;
  readonly pendingHandoffs?: number | undefined;
  readonly unknownExecutions?: number | undefined;
  readonly declaredChecks?: number | undefined;
  readonly checkManifestDigest?: string | undefined;
  readonly accessExpectation?: {
    readonly workspaceRef?: { readonly workspaceId: string; readonly generation: number };
    readonly additionalWorkspaceRefs?: readonly { readonly workspaceId: string; readonly generation: number }[];
    readonly ownerRef?: string;
  } | undefined;
}

export interface GateResult {
  readonly gate: GateId;
  readonly status: GateStatus;
  readonly reasons: readonly string[];
}

const pass = (gate: GateId): GateResult => ({ gate, status: 'pass', reasons: [] });
const na = (gate: GateId): GateResult => ({ gate, status: 'not_applicable', reasons: [] });
const blocked = (gate: GateId, ...reasons: string[]): GateResult => ({ gate, status: 'blocked', reasons });
const failed = (gate: GateId, ...reasons: string[]): GateResult => ({ gate, status: 'fail', reasons });

function releaseConfirmed(evidence: GateCheckEvidence | undefined, context?: GateContext): boolean {
  const binding = evidence?.accessBinding;
  if (binding === undefined || binding.releaseConfirmed !== true || binding.cleanupUnconfirmed === true) return false;
  if (binding.claimRef === 'non-coding') return false;
  if (typeof binding.leaseRef !== 'string' || binding.leaseRef.length === 0) return false;
  if (typeof binding.requestId !== 'string' || binding.requestId.length === 0) return false;
  if (typeof binding.ownerRef !== 'string' || binding.ownerRef.length === 0) return false;
  if (typeof binding.checkExecutionId !== 'string' || binding.checkExecutionId.length === 0) return false;
  if (typeof binding.authorizationRef !== 'string' || binding.authorizationRef.length === 0) return false;
  if (typeof binding.executionIdentityDigest !== 'string' || binding.executionIdentityDigest.length === 0) return false;
  if (!Number.isInteger(binding.controllerGeneration)) return false;
  if (!Number.isInteger(binding.leaseGeneration)) return false;
  if (typeof binding.canonicalRoot !== 'string' || binding.canonicalRoot.length === 0) return false;
  if (typeof binding.canonicalCwd !== 'string' || binding.canonicalCwd.length === 0) return false;
  const operations = binding.operationIds;
  if (operations === undefined || operations.acquire.length === 0 || operations.spawn.length === 0 || operations.release.length === 0) return false;
  if (binding.mode === 'inline-collaboration') {
    if (binding.claimRef !== undefined || binding.workspaceRef !== undefined || binding.claimReceiptRef !== undefined || binding.claimReceiptDigest !== undefined) return false;
  } else if (binding.mode === 'managed') {
    if (typeof binding.claimRef !== 'string' || binding.claimRef.length === 0) return false;
    if (binding.workspaceRef === undefined || binding.workspaceRef.workspaceId.length === 0 || !Number.isInteger(binding.workspaceRef.generation)) return false;
    if (typeof binding.claimReceiptRef !== 'string' || binding.claimReceiptRef.length === 0) return false;
    if (typeof binding.claimReceiptDigest !== 'string' || binding.claimReceiptDigest.length === 0) return false;
  } else {
    return false;
  }
  const expectation = context?.accessExpectation;
  if (expectation?.workspaceRef !== undefined) {
    const matched = binding.workspaceRef !== undefined && (binding.workspaceRef.workspaceId === expectation.workspaceRef.workspaceId && binding.workspaceRef.generation === expectation.workspaceRef.generation);
    const additional = expectation.additionalWorkspaceRefs?.some((ref) => binding.workspaceRef?.workspaceId === ref.workspaceId && binding.workspaceRef?.generation === ref.generation) === true;
    if (!matched && !additional) return false;
  }
  if (expectation?.ownerRef !== undefined && binding.ownerRef !== expectation.ownerRef) return false;
  return true;
}

function checkPassed(evidence: GateCheckEvidence | undefined, context?: GateContext): boolean {
  if (evidence === undefined) return false;
  if (!releaseConfirmed(evidence, context)) return false;
  if (evidence.definition?.report !== undefined) {
    return greenPassed({ cleanup: evidence.cleanup, timedOut: evidence.timedOut, signal: evidence.signal, exitCode: evidence.exitCode, stderr: '', report: evidence.report }, evidence.definition);
  }
  if (evidence.cleanup !== 'confirmed' || evidence.timedOut || evidence.signal !== null || evidence.exitCode === null) return false;
  return (evidence.expectedExitCodes ?? [0]).includes(evidence.exitCode);
}

function reviewValid(review: GateReviewEvidence | undefined, kind: 'code' | 'document'): string[] {
  const reasons: string[] = [];
  if (review === undefined) return ['REVIEW_MISSING'];
  if (!review.fresh || review.reused) reasons.push('REVIEW_NOT_FRESH');
  if (!review.schemaValid) reasons.push('REVIEW_SCHEMA_INVALID');
  const attempt = review.attempt;
  if (attempt === undefined || attempt.runId.length === 0 || attempt.attemptId.length === 0) reasons.push('REVIEW_ATTEMPT_MISSING');
  if (kind === 'code' && (review.dimensions.spec !== 'pass' || review.dimensions.quality !== 'pass')) reasons.push('REVIEW_DIMENSIONS_INCOMPLETE');
  if (kind === 'document' && review.dimensions.spec !== 'pass') reasons.push('REVIEW_SPEC_DIMENSION_MISSING');
  if (review.currentPackageDigest === undefined || review.packageDigest !== review.currentPackageDigest) reasons.push('REVIEW_PACKAGE_DRIFT');
  if (review.verdict !== 'pass') reasons.push(`REVIEW_${review.verdict.toUpperCase()}`);
  return reasons;
}

function approvalDigest(approvals: readonly GateApproval[] | undefined, kind: GateApproval['kind']): string | undefined {
  return approvals?.find((approval) => approval.kind === kind)?.targetDigest;
}

function latestCheck(checks: readonly GateCheckEvidence[], phase: GateCheckEvidence['phase']): GateCheckEvidence | undefined {
  const matched = checks.filter((check) => check.phase === phase);
  return matched.reduce<GateCheckEvidence | undefined>((best, current) => best === undefined || (current.endedAt ?? 0) >= (best.endedAt ?? 0) ? current : best, undefined);
}

function taskEvidenceReasons(context: GateContext): string[] | undefined {
  const taskEvidence = context.taskEvidence;
  if (taskEvidence === undefined) return undefined;
  const tasks = context.tasks ?? context.run.tasks;
  const reasons: string[] = [];
  if (tasks.length === 0) return ['TASKS_MISSING'];
  for (const task of tasks) {
    const entry = taskEvidence[task.id];
    if (entry === undefined) { reasons.push(`TASK_EVIDENCE_MISSING:${task.id}`); continue; }
    if (!entry.verification.valid) reasons.push(`TASK_REGRESSION_INVALID:${task.id}`, ...entry.verification.reasons);
    if (entry.redEvidenceIds.length === 0) reasons.push(`TASK_RED_MISSING:${task.id}`);
    if (entry.greenEvidenceIds.length === 0) reasons.push(`TASK_GREEN_MISSING:${task.id}`);
    if (entry.bindings.length !== entry.redEvidenceIds.length || entry.bindings.length !== entry.greenEvidenceIds.length) reasons.push(`TASK_BINDING_COUNT_MISMATCH:${task.id}`);
    if (entry.bindings.some((binding) => binding.logicalDigest.length === 0 || binding.executionDigest.length === 0)) reasons.push(`TASK_BINDING_MISSING:${task.id}`);
    for (const id of entry.redEvidenceIds) {
      const red = context.checks.find((check) => check.id === id && check.phase === 'red');
      if (red === undefined) { reasons.push(`TASK_RED_MISSING:${task.id}`); continue; }
      if (!task.checkIds.includes(red.checkId)) reasons.push(`TASK_RED_CHECK_NOT_IN_TASK:${task.id}:${red.checkId}`);
      if (red.exitCode === 0) reasons.push(`TASK_RED_EXIT_ZERO:${task.id}`);
      if (red.assertionFailure !== true) reasons.push(`TASK_RED_NOT_ASSERTION:${task.id}`);
      if (red.cleanup !== 'confirmed') reasons.push(`TASK_RED_CLEANUP_UNKNOWN:${task.id}`);
      if (!releaseConfirmed(red, context)) reasons.push(`TASK_RED_RELEASE_UNCONFIRMED:${task.id}`);
    }
    for (const id of entry.greenEvidenceIds) {
      const green = context.checks.find((check) => check.id === id && check.phase === 'green');
      if (green === undefined) { reasons.push(`TASK_GREEN_MISSING:${task.id}`); continue; }
      if (!task.checkIds.includes(green.checkId)) reasons.push(`TASK_GREEN_CHECK_NOT_IN_TASK:${task.id}:${green.checkId}`);
      if (!releaseConfirmed(green, context)) reasons.push(`TASK_GREEN_RELEASE_UNCONFIRMED:${task.id}`);
      if (!checkPassed(green, context)) reasons.push(`TASK_GREEN_NOT_PASSED:${task.id}`);
    }
  }
  return [...new Set(reasons)];
}

function regressionReasons(context: GateContext): string[] {
  if (context.taskEvidenceRequired === true && context.taskEvidence === undefined) return ['TASK_EVIDENCE_MISSING'];
  const taskReasons = taskEvidenceReasons(context);
  if (taskReasons !== undefined) return taskReasons;
  const redGreen = context.checks.some((check) => check.phase === 'red');
  if (!redGreen) {
    return context.checks.some((check) => check.phase === 'green') ? ['RED_MISSING'] : [];
  }
  const reasons: string[] = [];
  const red = latestCheck(context.checks, 'red');
  const green = latestCheck(context.checks, 'green');
  if (red === undefined) reasons.push('RED_MISSING');
  else {
    if (red.exitCode === 0) reasons.push('RED_EXIT_ZERO');
    if (red.assertionFailure !== true) reasons.push('RED_NOT_ASSERTION');
    if (red.cleanup !== 'confirmed') reasons.push('RED_CLEANUP_UNKNOWN');
    if (!releaseConfirmed(red, context)) reasons.push('RED_RELEASE_UNCONFIRMED');
  }
  if (green === undefined) reasons.push('GREEN_MISSING');
  else {
    if (!releaseConfirmed(green, context)) reasons.push('GREEN_RELEASE_UNCONFIRMED');
    if (!checkPassed(green, context)) reasons.push('GREEN_NOT_PASSED');
  }
  if (context.regression === undefined) reasons.push('REGRESSION_BINDING_MISSING');
  else {
    if (!context.regression.verification.valid) reasons.push('REGRESSION_BINDING_INVALID', ...context.regression.verification.reasons);
    if (context.regression.redEvidenceId !== undefined && context.regression.redEvidenceId !== red?.id) reasons.push('RED_EVIDENCE_MISMATCH');
    if (context.regression.greenEvidenceId !== undefined && context.regression.greenEvidenceId !== green?.id) reasons.push('GREEN_EVIDENCE_MISMATCH');
  }
  return reasons;
}

export function evaluateGate(gate: GateId, context: GateContext): GateResult {
  switch (gate) {
    case 'G0': {
      if (context.scope === undefined) return blocked('G0', 'SCOPE_MISSING');
      if (context.run.mode === 'coding' && !context.scope.baseClean) return failed('G0', 'BASE_NOT_CLEAN');
      if (context.run.risk !== 'simple' && (context.plan?.standardPlanDigest === undefined || context.plan.standardPlanDigest.length === 0)) {
        return failed('G0', 'PLAN_MISSING');
      }
      if (context.run.goal.trim().length === 0) return failed('G0', 'GOAL_MISSING');
      return pass('G0');
    }
    case 'G1': {
      if (context.run.risk !== 'complex') return na('G1');
      const approval = approvalDigest(context.approvals, 'spec');
      if (approval === undefined) return blocked('G1', 'SPEC_APPROVAL_MISSING');
      const review = context.specReview;
      if (review === undefined) return blocked('G1', 'SPEC_REVIEW_MISSING');
      const reasons = reviewValid(review, 'document');
      if (review.digest !== approval || review.currentDigest !== approval) reasons.push('SPEC_DIGEST_MISMATCH');
      return reasons.length === 0 ? pass('G1') : failed('G1', ...reasons);
    }
    case 'G2': {
      if (context.run.risk !== 'complex') return na('G2');
      const approval = approvalDigest(context.approvals, 'plan');
      if (approval === undefined) return blocked('G2', 'PLAN_APPROVAL_MISSING');
      const review = context.planReview;
      if (review === undefined) return blocked('G2', 'PLAN_REVIEW_MISSING');
      const reasons = reviewValid(review, 'code');
      if (review.digest !== approval || review.currentDigest !== approval) reasons.push('PLAN_DIGEST_MISMATCH');
      if ((context.tasks ?? []).length === 0) reasons.push('TASKS_MISSING');
      if (context.checks.length === 0 && (context.declaredChecks ?? 0) === 0) reasons.push('CHECKS_MISSING');
      if (context.scope === undefined) reasons.push('SCOPE_MISSING');
      const currentManifestApproved = context.checkManifestDigest !== undefined
        && (context.approvals ?? []).some((approval) => approval.kind === 'check-manifest' && approval.targetDigest === context.checkManifestDigest);
      if (!currentManifestApproved) {
        const anyManifest = approvalDigest(context.approvals, 'check-manifest');
        reasons.push(anyManifest === undefined ? 'CHECK_MANIFEST_APPROVAL_MISSING' : 'CHECK_MANIFEST_DIGEST_MISMATCH');
      }
      return reasons.length === 0 ? pass('G2') : failed('G2', ...reasons);
    }
    case 'G3': {
      if (context.run.mode !== 'coding') return na('G3');
      const reasons = regressionReasons(context);
      if (context.scope === undefined) reasons.push('SCOPE_MISSING');
      if (context.snapshot === undefined) return blocked('G3', 'SNAPSHOT_MISSING', ...reasons);
      if (context.handoff === undefined) reasons.push('HANDOFF_UNKNOWN');
      else if (!context.handoff.permitted) reasons.push('HANDOFF_NOT_PERMITTED', ...context.handoff.reasons);
      if (reasons.includes('SCOPE_MISSING') || reasons.includes('HANDOFF_UNKNOWN') || reasons.includes('HANDOFF_NOT_PERMITTED')) return blocked('G3', ...reasons);
      return reasons.length === 0 ? pass('G3') : failed('G3', ...reasons);
    }
    case 'G4': {
      const kind = context.review?.kind ?? (context.run.mode === 'coding' ? 'code' : 'document');
      const reasons = reviewValid(context.review, kind);
      if (reasons.includes('REVIEW_MISSING')) return blocked('G4', 'REVIEW_MISSING');
      if (context.stage?.kind === 'approval' && context.stage.target === 'draft') {
        const approvals = context.approvals ?? [];
        if (!approvals.some((approval) => approval.kind === 'draft')) return blocked('G4', 'DRAFT_APPROVAL_MISSING');
        if (!approvals.some((approval) => approval.kind === 'draft' && approval.targetDigest === context.review?.packageDigest && approval.targetDigest === context.review?.currentPackageDigest)) reasons.push('DRAFT_APPROVAL_DIGEST_MISMATCH');
      }
      return reasons.length === 0 ? pass('G4') : failed('G4', ...reasons);
    }
    case 'G5': {
      if (context.run.mode === 'writing') {
        const integrations = context.integrations ?? (context.integration === undefined ? [] : [context.integration]);
        if (integrations.length === 0) return blocked('G5', 'INTEGRATION_MISSING');
        if (!integrations.every((check) => checkPassed(check, context) && releaseConfirmed(check, context))) return blocked('G5', 'INTEGRATION_NOT_PASSED');
        if (context.deliverable === undefined) return blocked('G5', 'DELIVERABLE_MISSING');
        if (!integrations.every((check) => check.deliverableDigest === context.deliverable?.digest)) return blocked('G5', 'INTEGRATION_DELIVERABLE_MISMATCH');
        if (context.deliverable.state !== 'reviewed' && context.deliverable.state !== 'approved') return blocked('G5', 'DELIVERABLE_NOT_REVIEWED');
        if (context.run.risk === 'complex') {
          if (context.deliverable.state !== 'approved') return blocked('G5', 'DELIVERABLE_NOT_APPROVED');
          if (!(context.approvals ?? []).some((approval) => approval.kind === 'draft' && approval.targetDigest === context.deliverable?.digest)) return blocked('G5', 'DRAFT_APPROVAL_MISSING');
        }
        if ((context.pendingHandoffs ?? 0) > 0) return blocked('G5', 'HANDOFF_PENDING');
        if ((context.unknownExecutions ?? 0) > 0) return blocked('G5', 'EXECUTION_UNKNOWN');
        return pass('G5');
      }
      if (context.run.mode === 'plan') {
        if (context.deliverable === undefined) return blocked('G5', 'DELIVERABLE_MISSING');
        if (context.deliverable.state !== 'reviewed' && context.deliverable.state !== 'approved') return blocked('G5', 'DELIVERABLE_NOT_REVIEWED');
        if ((context.pendingHandoffs ?? 0) > 0) return blocked('G5', 'HANDOFF_PENDING');
        return pass('G5');
      }
      const tasks = context.tasks ?? context.run.tasks;
      const reasons: string[] = [];
      if (tasks.length === 0) reasons.push('TASKS_MISSING');
      if (tasks.some((task) => task.status !== 'done')) reasons.push('TASKS_NOT_DONE');
      const integrations = context.integrations ?? (context.integration === undefined ? [] : [context.integration]);
      if (integrations.length === 0 || integrations.some((check) => !checkPassed(check, context))) reasons.push('INTEGRATION_NOT_PASSED');
      const reviewReasons = reviewValid(context.review, 'code');
      reasons.push(...reviewReasons);
      if (context.run.risk === 'complex') {
        const finalReasons = reviewValid(context.finalReview, 'code');
        if (finalReasons.includes('REVIEW_MISSING')) reasons.push('FINAL_REVIEW_MISSING');
        else reasons.push(...finalReasons.map((reason) => `FINAL_${reason}`));
      }
      if ((context.pendingHandoffs ?? 0) > 0) reasons.push('HANDOFF_PENDING');
      if ((context.unknownExecutions ?? 0) > 0) reasons.push('EXECUTION_UNKNOWN');
      if (context.snapshot === undefined) reasons.push('SNAPSHOT_MISSING');
      if (context.report === undefined) reasons.push('REPORT_MISSING');
      else if (context.snapshot !== undefined && (context.report.snapshotRef !== context.snapshot.ref || context.report.snapshotDigest !== context.snapshot.digest)) {
        reasons.push('SNAPSHOT_MISMATCH');
      }
      reasons.push(...regressionReasons(context));
      if (reasons.includes('SNAPSHOT_MISMATCH')) return failed('G5', ...reasons);
      if (reasons.some((reason) => reason.endsWith('_MISSING') || reason === 'TASKS_NOT_DONE' || reason === 'INTEGRATION_NOT_PASSED' || reason === 'HANDOFF_PENDING' || reason === 'EXECUTION_UNKNOWN')) {
        return blocked('G5', ...reasons);
      }
      return reasons.length === 0 ? pass('G5') : failed('G5', ...reasons);
    }
    default:
      return blocked(gate, 'UNKNOWN_GATE');
  }
}

export function evaluateGates(context: GateContext): Record<GateId, GateResult> {
  return {
    G0: evaluateGate('G0', context),
    G1: evaluateGate('G1', context),
    G2: evaluateGate('G2', context),
    G3: evaluateGate('G3', context),
    G4: evaluateGate('G4', context),
    G5: evaluateGate('G5', context),
  };
}
