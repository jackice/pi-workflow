import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import type { EngineeringTask } from '../core/reducer.ts';
import { runSerialSdd, type SerialSddPorts, type SerialSddResult, type SddTaskInput } from './serial-sdd.ts';

export interface SddArtifact {
  readonly ref: string;
  readonly digest: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

export interface SddApproval {
  readonly kind: 'scope' | 'spec' | 'plan' | 'check-manifest';
  readonly targetDigest: string;
  readonly revision: number;
}

export interface SddManifests {
  readonly tasksDigest: string;
  readonly checksDigest: string;
}

export interface SddReadinessInput {
  readonly spec: SddArtifact;
  readonly plan: SddArtifact;
  readonly tasks: readonly EngineeringTask[];
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  readonly approvals: readonly SddApproval[];
  readonly scope: { readonly digest: string; readonly revision: number };
  readonly workspace: { readonly ready: boolean; readonly baseOid: string; readonly clean: boolean };
}

export interface SddReadiness {
  readonly ok: boolean;
  readonly reasons: readonly string[];
  readonly manifests: SddManifests;
  readonly budgetLowerBound: number;
}

function sha(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function freezeSddManifests(tasks: readonly EngineeringTask[], checks: Readonly<Record<string, CheckDefinition>>): SddManifests {
  return {
    tasksDigest: sha(tasks.map((task) => ({ id: task.id, dependencies: task.dependencies, ownedPaths: task.ownedPaths, checkIds: task.checkIds, acceptance: task.acceptance }))),
    checksDigest: sha(Object.fromEntries(Object.entries(checks).sort(([left], [right]) => left.localeCompare(right)).map(([id, check]) => [id, { id: check.id, argv: check.argv, cwd: check.cwd, expectedExitCodes: check.expectedExitCodes, redExpectedExitCodes: check.redExpectedExitCodes ?? null, regression: check.regression ?? null }]))),
  };
}

/** Complex SDD 预算下界：每 Task red+green+spec review+quality review，加最终 review。 */
export function sddBudgetLowerBound(taskCount: number): number {
  return taskCount * 4 + 1;
}

export function validateSddReadiness(input: SddReadinessInput): SddReadiness {
  const manifests = freezeSddManifests(input.tasks, input.checks);
  const reasons: string[] = [];
  const approval = (kind: SddApproval['kind']): SddApproval | undefined => input.approvals.find((entry) => entry.kind === kind);
  if (approval('scope')?.targetDigest !== input.scope.digest || approval('scope')?.revision !== input.scope.revision) reasons.push('SCOPE_APPROVAL_MISMATCH');
  if (approval('spec')?.targetDigest !== input.spec.digest) reasons.push('SPEC_APPROVAL_MISMATCH');
  if (approval('plan')?.targetDigest !== input.plan.digest) reasons.push('PLAN_APPROVAL_MISMATCH');
  if (approval('check-manifest')?.targetDigest !== manifests.checksDigest) reasons.push('CHECK_APPROVAL_MISMATCH');
  if (input.plan.dependencies?.spec !== input.spec.digest) reasons.push('PLAN_DEPENDS_ON_STALE_SPEC');
  if (input.plan.dependencies?.['check-manifest'] !== manifests.checksDigest) reasons.push('PLAN_DEPENDS_ON_STALE_CHECKS');
  if (!input.workspace.ready) reasons.push('WORKSPACE_NOT_READY');
  if (!input.workspace.clean) reasons.push('WORKSPACE_NOT_CLEAN');
  if (input.tasks.length === 0) reasons.push('TASKS_EMPTY');
  const ids = new Set<string>();
  for (const task of input.tasks) {
    if (ids.has(task.id)) reasons.push(`DUPLICATE_TASK:${task.id}`);
    ids.add(task.id);
    if (task.checkIds.length === 0) reasons.push(`CHECK_MISSING:${task.id}`);
    for (const checkId of task.checkIds) if (input.checks[checkId] === undefined) reasons.push(`CHECK_NOT_FROZEN:${task.id}:${checkId}`);
  }
  return { ok: reasons.length === 0, reasons, manifests, budgetLowerBound: sddBudgetLowerBound(input.tasks.length) };
}

export interface ComplexSddInput {
  readonly root: string;
  readonly spec: SddArtifact;
  readonly plan: SddArtifact;
  readonly tasks: readonly EngineeringTask[];
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  readonly approvals: readonly SddApproval[];
  readonly scope: { readonly digest: string; readonly revision: number };
  readonly workspace: { readonly ready: boolean; readonly baseOid: string; readonly clean: boolean };
  readonly allowedPaths: readonly string[];
  readonly ports: SerialSddPorts;
}

export interface ComplexSddResult extends SerialSddResult {
  readonly readiness: SddReadiness;
}

export async function runComplexSdd(input: ComplexSddInput): Promise<ComplexSddResult> {
  const readiness = validateSddReadiness(input);
  if (!readiness.ok) return { status: 'blocked', reasons: readiness.reasons, completed: [], evidence: {}, readiness };
  const taskInputs: SddTaskInput[] = input.tasks.map((task) => {
    const check = input.checks[task.checkIds[0] as string] as CheckDefinition;
    return { task, redCheck: { ...check, phase: 'red-green', redExpectedExitCodes: check.redExpectedExitCodes ?? [1] }, greenCheck: { ...check, phase: 'green', expectedExitCodes: [0] } };
  });
  const run = await runSerialSdd({ root: input.root, tasks: taskInputs, allowedPaths: input.allowedPaths, ports: input.ports });
  return { ...run, readiness };
}

export function sddPlanDigest(plan: Omit<SddArtifact, 'digest'>): string {
  return sha(plan.dependencies ?? {});
}
