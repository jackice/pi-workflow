import { createHash } from 'node:crypto';
import type { GateId } from '../core/gates.ts';
import { canonicalJson } from '../core/digest.ts';
import type { PlaybookDefinition } from '../playbooks/schema.ts';

export type CapabilityName = 'lsp' | 'dap' | 'gate' | 'annotate' | 'todo' | 'ui' | 'runtime';

export interface CapabilityResult<T> {
  readonly usable: boolean;
  readonly reasons: string[];
  readonly ownsToolLifecycle: false;
  readonly evidence?: T;
}

export function evaluateLspEvidence(input: {
  status: 'fresh' | 'stale' | 'unavailable';
  diagnostics?: readonly unknown[];
  revision?: number;
  expectedRevision?: number;
}): CapabilityResult<{ readonly digest: string; readonly diagnostics: number }> {
  if (input.status === 'unavailable') return { usable: false, reasons: ['LSP_UNAVAILABLE'], ownsToolLifecycle: false };
  if (input.status === 'stale') return { usable: false, reasons: ['LSP_STALE'], ownsToolLifecycle: false };
  if (input.revision === undefined || input.expectedRevision === undefined || input.revision !== input.expectedRevision) {
    return { usable: false, reasons: ['LSP_REVISION_MISMATCH'], ownsToolLifecycle: false };
  }
  const diagnostics = input.diagnostics ?? [];
  return {
    usable: true, reasons: [], ownsToolLifecycle: false,
    evidence: { digest: createHash('sha256').update(canonicalJson(diagnostics)).digest('hex'), diagnostics: diagnostics.length },
  };
}

export function evaluateDapEvidence(input: {
  available: boolean;
  authorized: boolean;
  playbookId: string;
  cleanup: 'confirmed' | 'pending' | 'unknown';
}): CapabilityResult<{ readonly cleanup: 'confirmed' }> {
  if (!input.available) return { usable: false, reasons: ['DAP_UNAVAILABLE', 'FALLBACK_LOGS_TESTS_STATIC'], ownsToolLifecycle: false };
  const bugOrPerf = input.playbookId.startsWith('bug-fix') || input.playbookId.startsWith('performance');
  if (!input.authorized || !bugOrPerf) return { usable: false, reasons: ['DAP_NOT_AUTHORIZED', 'FALLBACK_LOGS_TESTS_STATIC'], ownsToolLifecycle: false };
  if (input.cleanup !== 'confirmed') return { usable: false, reasons: [`DAP_CLEANUP_${input.cleanup.toUpperCase()}`], ownsToolLifecycle: false };
  return { usable: true, reasons: [], ownsToolLifecycle: false, evidence: { cleanup: 'confirmed' } };
}

export type GateOperation = 'bash' | 'edit' | 'check-entry' | 'publish';

export interface GateAuthorization {
  readonly operation: GateOperation;
  readonly authorized: boolean;
  readonly engineeringApproval: boolean;
  readonly reasons: string[];
}

/** Workflow 批准不等于 Gate 授权；Gate yolo 也不是工程批准。 */
export function evaluateGateAuthorization(input: {
  operation: GateOperation;
  gateAvailable: boolean;
  gateDecision?: 'allow' | 'deny' | 'yolo';
  workflowApproved: boolean;
  strict?: boolean;
}): GateAuthorization {
  const reasons: string[] = [];
  if (input.workflowApproved) reasons.push('WORKFLOW_APPROVAL_NOT_GATE');
  if (!input.gateAvailable) return { operation: input.operation, authorized: false, engineeringApproval: false, reasons: [...reasons, 'GATE_UNAVAILABLE'] };
  let authorized = false;
  if (input.gateDecision === 'allow') authorized = true;
  else if (input.gateDecision === 'yolo') {
    if (input.strict === true) reasons.push('GATE_YOLO_DENIED_IN_STRICT');
    else authorized = true;
    reasons.push('GATE_YOLO_NOT_ENGINEERING_APPROVAL');
  } else if (input.gateDecision === 'deny') reasons.push('GATE_DENIED');
  else reasons.push('GATE_DECISION_MISSING');
  return { operation: input.operation, authorized, engineeringApproval: false, reasons: [...new Set(reasons)] };
}

export interface CapabilityComposition {
  readonly enabled: readonly CapabilityName[];
  readonly disabled: readonly { readonly capability: CapabilityName; readonly reasons: string[] }[];
  readonly managedBash: boolean;
  readonly reasons: string[];
}

/** 可选能力缺失不阻断 Core；但受管 Bash 需要 Gate，不能假装可用。 */
export function composeCapabilities(input: {
  available: Readonly<Partial<Record<CapabilityName, boolean>>>;
  gateDecision?: 'allow' | 'deny' | 'yolo';
  strict?: boolean;
}): CapabilityComposition {
  const enabled: CapabilityName[] = [];
  const disabled: Array<{ capability: CapabilityName; reasons: string[] }> = [];
  for (const capability of ['lsp', 'annotate', 'todo', 'ui', 'runtime', 'dap', 'gate'] as const) {
    if (input.available[capability] === true) enabled.push(capability);
    else disabled.push({ capability, reasons: [`${capability.toUpperCase()}_UNAVAILABLE`] });
  }
  const gate = evaluateGateAuthorization({ operation: 'bash', gateAvailable: input.available.gate === true, ...(input.gateDecision === undefined ? {} : { gateDecision: input.gateDecision }), workflowApproved: false, ...(input.strict === undefined ? {} : { strict: input.strict }) });
  const reasons = disabled.filter((item) => ['runtime', 'ui'].includes(item.capability)).map((item) => item.reasons[0] as string);
  return {
    enabled, disabled,
    managedBash: input.available.gate === true && gate.authorized,
    reasons: gate.authorized ? reasons : [...reasons, ...gate.reasons],
  };
}

const GATE_ORDER: readonly GateId[] = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'];

/** Playbook Gate 适用性：仅由实际阶段决定，不强制无关 TDD/委派。 */
export function requiredGates(playbook: PlaybookDefinition): GateId[] {
  const required = new Set<GateId>(['G0']);
  if (playbook.risk === 'complex') { required.add('G1'); required.add('G2'); }
  if (playbook.stages.some((stage) => stage.kind === 'task-loop')) required.add('G3');
  if (playbook.stages.some((stage) => stage.kind === 'review')) required.add('G4');
  required.add('G5');
  if (playbook.mode === 'writing' || playbook.mode === 'plan') required.delete('G3');
  return GATE_ORDER.filter((gate) => required.has(gate));
}
