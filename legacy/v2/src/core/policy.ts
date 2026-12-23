import type { PlaybookDefinition, Risk } from '../playbooks/schema.ts';

const ORDER: Record<Risk, number> = { simple: 0, standard: 1, complex: 2 };

export interface RiskSignals {
  readonly newModule?: boolean;
  readonly publicApi?: boolean;
  readonly auth?: boolean;
  readonly dataMigration?: boolean;
  readonly concurrency?: boolean;
  readonly performanceCritical?: boolean;
  readonly sensitivePaths?: boolean;
  readonly irreversible?: boolean;
}

/** 提议风险只能被真实信号提高，不能由实现者显式降低。 */
export function effectiveRisk(proposed: Risk, signals: RiskSignals): { risk: Risk; reasons: string[] } {
  const reasons: string[] = [];
  let risk: Risk = proposed;
  const escalate = (target: Risk, reason: string): void => {
    reasons.push(reason);
    if (ORDER[target] > ORDER[risk]) risk = target;
  };
  if (signals.sensitivePaths || signals.irreversible || signals.dataMigration || signals.auth) escalate('complex', 'risk:irreversible-or-sensitive');
  if (signals.concurrency || signals.publicApi || signals.performanceCritical || signals.newModule) escalate('standard', 'risk:cross-cutting');
  return { risk, reasons: [...new Set(reasons)] };
}

export interface PerformanceEvidence {
  readonly metric: string;
  readonly baseline: number;
  readonly target: number;
  readonly actual?: number;
  readonly direction: 'increase' | 'decrease';
}

export interface PlaybookEntryInput {
  readonly playbook: PlaybookDefinition;
  readonly goalDigest?: string;
  readonly scopeDigest?: string;
  readonly shortPlanDigest?: string;
  readonly specApprovalDigest?: string;
  readonly planApprovalDigest?: string;
  readonly bug?: { readonly reproduced: boolean; readonly reproductionDigest?: string; readonly approvedAlternativeDigest?: string };
  readonly refactor?: { readonly equivalenceDigest?: string };
  readonly performance?: PerformanceEvidence;
}

export interface PlaybookEntryResult {
  readonly ok: boolean;
  readonly reasons: string[];
}

/** H4 入口门禁：缺目标、缺短计划、缺复现/等效/性能目标都不能进入执行。 */
export function validatePlaybookEntry(input: PlaybookEntryInput): PlaybookEntryResult {
  const reasons: string[] = [];
  const { playbook } = input;
  if (playbook.mode !== 'plan' && (input.goalDigest === undefined || input.goalDigest.length === 0)) reasons.push('GOAL_MISSING');
  if ((playbook.mode === 'coding' || playbook.mode === 'writing') && (input.scopeDigest === undefined || input.scopeDigest.length === 0)) reasons.push('SCOPE_MISSING');
  if (playbook.mode === 'coding' && (playbook.risk === 'standard' || playbook.risk === 'complex') && (input.shortPlanDigest === undefined || input.shortPlanDigest.length === 0)) reasons.push('SHORT_PLAN_MISSING');
  if (playbook.mode === 'coding' && playbook.risk === 'complex') {
    if (input.specApprovalDigest === undefined || input.specApprovalDigest.length === 0) reasons.push('SPEC_APPROVAL_MISSING');
    if (input.planApprovalDigest === undefined || input.planApprovalDigest.length === 0) reasons.push('PLAN_APPROVAL_MISSING');
  }
  if (playbook.mode === 'writing' && playbook.risk === 'complex' && (input.specApprovalDigest === undefined || input.specApprovalDigest.length === 0)) reasons.push('DRAFT_APPROVAL_MISSING');
  if (playbook.id.startsWith('bug-fix') && input.bug !== undefined) {
    if (!input.bug.reproduced && input.bug.approvedAlternativeDigest === undefined) reasons.push('BUG_REPRODUCTION_MISSING');
    if (input.bug.reproduced && (input.bug.reproductionDigest === undefined || input.bug.reproductionDigest.length === 0)) reasons.push('BUG_REPRODUCTION_EVIDENCE_MISSING');
  } else if (playbook.id.startsWith('bug-fix')) {
    reasons.push('BUG_REPRODUCTION_MISSING');
  }
  if (playbook.id.startsWith('refactoring')) {
    if (input.refactor?.equivalenceDigest === undefined || input.refactor.equivalenceDigest.length === 0) reasons.push('REFACTOR_EQUIVALENCE_MISSING');
  }
  if (playbook.id.startsWith('performance')) {
    const performance = input.performance;
    if (performance === undefined || performance.metric.length === 0 || !Number.isFinite(performance.baseline) || !Number.isFinite(performance.target)) {
      reasons.push('PERFORMANCE_TARGET_MISSING');
    } else if (performance.actual === undefined || !Number.isFinite(performance.actual)) {
      reasons.push('PERFORMANCE_ACTUAL_MISSING');
    } else {
      const met = performance.direction === 'increase' ? performance.actual >= performance.target : performance.actual <= performance.target;
      if (!met) reasons.push('PERFORMANCE_TARGET_NOT_MET');
    }
  }
  return { ok: reasons.length === 0, reasons };
}
