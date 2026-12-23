import type { PlaybookDefinition, PlaybookMode, Risk } from '../playbooks/schema.ts';
import { digestPlaybook, validatePlaybook } from '../playbooks/schema.ts';

export type Status =
  | 'ready'
  | 'running'
  | 'waiting_approval'
  | 'waiting_subagent'
  | 'verifying'
  | 'paused'
  | 'blocked'
  | 'reconcile_required'
  | 'interrupted'
  | 'finalizing'
  | 'completed'
  | 'cancelled';

export type TaskStatus = 'pending' | 'implementing' | 'verifying' | 'reviewing' | 'repairing' | 'done' | 'blocked' | 'cancelled';

export interface EngineeringTask {
  readonly id: string;
  readonly title: string;
  readonly briefRef: string;
  readonly briefDigest: string;
  readonly acceptance: readonly string[];
  readonly dependencies: readonly string[];
  readonly ownedPaths: readonly string[];
  readonly checkIds: readonly string[];
  status: TaskStatus;
  round: number;
  readonly evidenceIds: string[];
}

export interface EffectIntent {
  readonly operationId: string;
  readonly kind: 'delegate';
  readonly requested: number;
  readonly members: number;
  disposition: 'intent' | 'bound' | 'settled' | 'unknown';
}

export interface ReceiptRecord {
  readonly operationId: string;
  readonly requestDigest: string;
  readonly members: readonly { readonly index: number; readonly runId: string; readonly attemptId: string }[];
}

export interface WorkflowRun {
  readonly version: 1;
  readonly id: string;
  readonly sessionId: string;
  revision: number;
  status: Status;
  readonly mode: PlaybookMode;
  readonly risk: Risk;
  readonly playbookId: string;
  readonly playbookDigest: string;
  readonly goal: string;
  cursor: { stageId: string; step: string; taskId?: string; round: number };
  tasks: EngineeringTask[];
  approvals: readonly unknown[];
  evidenceIds: readonly string[];
  intents: EffectIntent[];
  receipts: ReceiptRecord[];
  maxAgentAttempts: number;
  budget: { admitted: number; reserved: number };
  pendingHandoff?: { requestId: string; stageId: string; step: string; originRevision: number };
  blockReason?: string;
  pendingCompletion?: { readonly evidenceIds: readonly string[]; readonly completionProof: CompletionProof };
  finalizeReceiptDigest?: string;
}

export interface CompletionProof {
  readonly gates: { readonly G3: 'pass' | 'fail' | 'blocked' | 'not_applicable'; readonly G4: 'pass' | 'fail' | 'blocked' | 'not_applicable'; readonly G5: 'pass' | 'fail' | 'blocked' | 'not_applicable' };
  readonly packageDigest: string;
  readonly tasks: readonly EngineeringTask[];
}

export type WorkflowEvent =
  | { type: 'DISPATCH'; operationId: string; members: number; requested: number; expectedRevision?: number }
  | { type: 'BIND_RECEIPT'; operationId: string; requestDigest: string; members: ReceiptRecord['members']; expectedRevision?: number }
  | { type: 'SETTLE'; operationId: string; expectedRevision?: number }
  | { type: 'PAUSE'; expectedRevision?: number }
  | { type: 'RESUME'; expectedRevision?: number }
  | { type: 'CANCEL'; expectedRevision?: number }
  | { type: 'BUDGET_INCREASE'; amount: number; expectedRevision?: number }
  | { type: 'REQUEST_HANDOFF'; requestId: string; stageId: string; step: string; expectedRevision?: number }
  | { type: 'CONSUME_HANDOFF'; requestId: string; stageId: string; step: string; expectedRevision?: number }
  | { type: 'ABANDON_HANDOFF'; requestId: string; expectedRevision?: number }
  | { type: 'BLOCK'; reason: string; expectedRevision?: number }
  | { type: 'SET_TASKS'; tasks: readonly EngineeringTask[]; expectedRevision?: number }
  | { type: 'COMPLETE'; evidenceIds: readonly string[]; completionProof: CompletionProof; expectedRevision?: number }
  | { type: 'BEGIN_FINALIZE'; evidenceIds: readonly string[]; completionProof: CompletionProof; expectedRevision?: number }
  | { type: 'FINALIZE_COMPLETE'; receiptDigest: string; expectedRevision?: number };

export interface Effect {
  readonly kind: 'delegate';
  readonly operationId: string;
  readonly members: number;
}

export type TransitionErrorCode = 'INVALID_TRANSITION' | 'TERMINAL' | 'STALE_REVISION' | 'UNKNOWN_OPERATION' | 'BUDGET_EXHAUSTED';

export class InvalidTransitionError extends Error {
  readonly code: TransitionErrorCode;

  constructor(code: TransitionErrorCode, message: string) {
    super(message);
    this.name = 'InvalidTransitionError';
    this.code = code;
  }
}

export const LEGAL_TRANSITIONS: Readonly<Record<Status, readonly Status[]>> = Object.freeze({
  ready: ['running', 'waiting_approval', 'waiting_subagent', 'verifying', 'paused', 'blocked', 'cancelled'],
  running: ['waiting_approval', 'waiting_subagent', 'verifying', 'finalizing', 'paused', 'blocked', 'reconcile_required', 'cancelled'],
  waiting_approval: ['running', 'waiting_subagent', 'paused', 'blocked', 'reconcile_required', 'cancelled'],
  waiting_subagent: ['running', 'verifying', 'paused', 'blocked', 'reconcile_required', 'interrupted', 'cancelled'],
  verifying: ['running', 'finalizing', 'paused', 'blocked', 'reconcile_required', 'cancelled'],
  paused: ['running', 'blocked', 'interrupted', 'cancelled'],
  blocked: ['running', 'paused', 'interrupted', 'cancelled'],
  reconcile_required: ['running', 'paused', 'blocked', 'interrupted', 'cancelled'],
  interrupted: ['running', 'paused', 'cancelled'],
  finalizing: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
});

const TERMINAL: readonly Status[] = ['completed', 'cancelled'];

function assertRevision(run: WorkflowRun, expected: number | undefined): void {
  if (expected !== undefined && expected !== run.revision) {
    throw new InvalidTransitionError('STALE_REVISION', `expected revision ${expected}, current ${run.revision}`);
  }
}

function transition(run: WorkflowRun, next: Status): void {
  if (TERMINAL.includes(run.status)) throw new InvalidTransitionError('TERMINAL', `run is terminal: ${run.status}`);
  if (!LEGAL_TRANSITIONS[run.status].includes(next)) {
    throw new InvalidTransitionError('INVALID_TRANSITION', `illegal transition ${run.status} -> ${next}`);
  }
}

function nextRevision(run: WorkflowRun): WorkflowRun {
  return { ...run, revision: run.revision + 1 };
}

export function startRun(input: {
  id: string;
  sessionId: string;
  goal: string;
  mode: PlaybookMode;
  risk: Risk;
  playbook: PlaybookDefinition;
  maxAgentAttempts?: number;
}): { run: WorkflowRun; effects: Effect[] } {
  const playbook = validatePlaybook(input.playbook);
  if (input.goal.trim().length === 0) throw new InvalidTransitionError('INVALID_TRANSITION', 'goal must not be empty');
  const first = playbook.stages[0];
  if (first === undefined) throw new InvalidTransitionError('INVALID_TRANSITION', 'playbook has no stages');
  return {
    run: {
      version: 1,
      id: input.id,
      sessionId: input.sessionId,
      revision: 1,
      status: 'ready',
      mode: input.mode,
      risk: input.risk,
      playbookId: playbook.id,
      playbookDigest: digestPlaybook(playbook),
      goal: input.goal,
      cursor: { stageId: first.id, step: 'enter', round: 0 },
      tasks: [],
      approvals: [],
      evidenceIds: [],
      intents: [],
      receipts: [],
      maxAgentAttempts: input.maxAgentAttempts ?? 64,
      budget: { admitted: 0, reserved: 0 },
    },
    effects: [],
  };
}

export function reduce(run: WorkflowRun, event: WorkflowEvent): { run: WorkflowRun; effects: Effect[] } {
  assertRevision(run, event.expectedRevision);
  if (TERMINAL.includes(run.status)) throw new InvalidTransitionError('TERMINAL', `run is terminal: ${run.status}`);

  switch (event.type) {
    case 'DISPATCH': {
      if (event.members < 1 || event.members > 4) throw new InvalidTransitionError('INVALID_TRANSITION', 'members must be 1..4');
      if (event.requested < event.members) throw new InvalidTransitionError('INVALID_TRANSITION', 'requested must be at least the member count');
      const existing = run.intents.find((intent) => intent.operationId === event.operationId);
      if (existing !== undefined) {
        if (existing.members !== event.members || existing.requested !== event.requested) {
          throw new InvalidTransitionError('INVALID_TRANSITION', `operation ${event.operationId} conflicts with its recorded intent`);
        }
        return { run, effects: [] };
      }
      if (run.budget.admitted + run.budget.reserved + event.requested > run.maxAgentAttempts) {
        throw new InvalidTransitionError('BUDGET_EXHAUSTED', `budget ${run.maxAgentAttempts} exhausted`);
      }
      if (run.status !== 'waiting_subagent') transition(run, 'waiting_subagent');
      const updated = nextRevision(run);
      return {
        run: {
          ...updated,
          status: 'waiting_subagent',
          intents: [...updated.intents, { operationId: event.operationId, kind: 'delegate', requested: event.requested, members: event.members, disposition: 'intent' }],
          budget: { ...updated.budget, reserved: updated.budget.reserved + event.requested },
        },
        effects: [{ kind: 'delegate', operationId: event.operationId, members: event.members }],
      };
    }
    case 'BIND_RECEIPT': {
      const intent = run.intents.find((entry) => entry.operationId === event.operationId);
      if (intent === undefined) throw new InvalidTransitionError('UNKNOWN_OPERATION', `no intent for ${event.operationId}`);
      const existing = run.receipts.find((receipt) => receipt.operationId === event.operationId);
      if (existing !== undefined) return { run, effects: [] };
      if (event.members.length !== intent.members) throw new InvalidTransitionError('INVALID_TRANSITION', 'receipt member count differs from the intent');
      const updated = nextRevision(run);
      return {
        run: {
          ...updated,
          receipts: [...updated.receipts, { operationId: event.operationId, requestDigest: event.requestDigest, members: [...event.members] }],
          intents: updated.intents.map((entry) => entry.operationId === event.operationId ? { ...entry, disposition: 'bound' } : entry),
          budget: { admitted: updated.budget.admitted + intent.requested, reserved: Math.max(0, updated.budget.reserved - intent.requested) },
        },
        effects: [],
      };
    }
    case 'SETTLE': {
      const intent = run.intents.find((entry) => entry.operationId === event.operationId);
      if (intent === undefined) throw new InvalidTransitionError('UNKNOWN_OPERATION', `no intent for ${event.operationId}`);
      const preserve = run.status === 'paused' || run.status === 'blocked' || run.status === 'reconcile_required' || run.status === 'interrupted';
      if (!preserve) transition(run, 'running');
      const updated = nextRevision(run);
      return {
        run: {
          ...updated,
          status: preserve ? run.status : 'running',
          intents: updated.intents.map((entry) => entry.operationId === event.operationId ? { ...entry, disposition: 'settled' } : entry),
        },
        effects: [],
      };
    }
    case 'PAUSE': {
      transition(run, 'paused');
      return { run: { ...nextRevision(run), status: 'paused' }, effects: [] };
    }
    case 'RESUME': {
      transition(run, 'running');
      return { run: { ...nextRevision(run), status: 'running' }, effects: [] };
    }
    case 'CANCEL': {
      if (run.status === 'finalizing') throw new InvalidTransitionError('INVALID_TRANSITION', 'finalizing run cannot be cancelled; recover finalize or reconcile');
      if (!LEGAL_TRANSITIONS[run.status].includes('cancelled')) {
        throw new InvalidTransitionError('INVALID_TRANSITION', `cannot cancel from ${run.status}`);
      }
      return { run: { ...nextRevision(run), status: 'cancelled' }, effects: [] };
    }
    case 'REQUEST_HANDOFF': {
      if (run.status === 'paused' || run.status === 'blocked' || run.status === 'reconcile_required' || run.status === 'interrupted' || run.status === 'finalizing') {
        throw new InvalidTransitionError('INVALID_TRANSITION', `handoff is not allowed in ${run.status}; resume or reconcile first`);
      }
      if (run.pendingHandoff !== undefined) {
        if (run.pendingHandoff.requestId === event.requestId) return { run, effects: [] };
        throw new InvalidTransitionError('INVALID_TRANSITION', `handoff ${run.pendingHandoff.requestId} is already pending`);
      }
      return {
        run: { ...nextRevision(run), pendingHandoff: { requestId: event.requestId, stageId: event.stageId, step: event.step, originRevision: run.revision } },
        effects: [],
      };
    }
    case 'CONSUME_HANDOFF': {
      if (run.pendingHandoff?.requestId !== event.requestId) {
        throw new InvalidTransitionError('UNKNOWN_OPERATION', `no pending handoff ${event.requestId}`);
      }
      if (['paused', 'blocked', 'reconcile_required', 'interrupted', 'finalizing'].includes(run.status)) {
        throw new InvalidTransitionError('INVALID_TRANSITION', `handoff cannot be consumed in ${run.status}; resume or reconcile first`);
      }
      if (run.status !== 'running' && run.status !== 'waiting_subagent' && run.status !== 'ready') transition(run, 'running');
      const updated = nextRevision(run);
      const { pendingHandoff: _pending, ...rest } = updated;
      return {
        run: { ...rest, status: 'running', cursor: { ...updated.cursor, stageId: event.stageId, step: event.step } },
        effects: [],
      };
    }
    case 'ABANDON_HANDOFF': {
      if (run.pendingHandoff?.requestId !== event.requestId) return { run, effects: [] };
      const updated = nextRevision(run);
      const { pendingHandoff: _pending, ...rest } = updated;
      return { run: rest, effects: [] };
    }
    case 'BLOCK': {
      transition(run, 'blocked');
      if (event.reason.trim().length === 0) throw new InvalidTransitionError('INVALID_TRANSITION', 'block reason is required');
      return { run: { ...nextRevision(run), status: 'blocked', blockReason: event.reason }, effects: [] };
    }
    case 'SET_TASKS': {
      if (!Array.isArray(event.tasks) || event.tasks.length === 0) throw new InvalidTransitionError('INVALID_TRANSITION', 'tasks must be non-empty');
      const ids = new Set(event.tasks.map((task) => task.id));
      if (ids.size !== event.tasks.length) throw new InvalidTransitionError('INVALID_TRANSITION', 'task ids must be unique');
      return { run: { ...nextRevision(run), tasks: [...event.tasks] }, effects: [] };
    }
    case 'BEGIN_FINALIZE': {
      if (event.evidenceIds.length === 0) throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization requires evidence');
      if (run.mode === 'coding') {
        if (event.completionProof.gates.G3 !== 'pass' || event.completionProof.gates.G4 !== 'pass' || event.completionProof.gates.G5 !== 'pass') throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization requires passing G3/G4/G5');
        if (event.completionProof.tasks.length === 0 || event.completionProof.tasks.some((task) => task.status !== 'done')) throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization requires all proof tasks done');
      } else if (event.completionProof.gates.G5 !== 'pass') {
        throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization requires passing G5');
      }
      if (!/^[0-9a-f]{64}$/u.test(event.completionProof.packageDigest)) throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization requires package digest');
      transition(run, 'finalizing');
      const updated: WorkflowRun = { ...nextRevision(run), status: 'finalizing', pendingCompletion: { evidenceIds: [...new Set(event.evidenceIds)], completionProof: event.completionProof } };
      return { run: updated, effects: [] };
    }
    case 'FINALIZE_COMPLETE': {
      if (run.status !== 'finalizing' || run.pendingCompletion === undefined) throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization receipt requires finalizing state');
      if (!/^[0-9a-f]{64}$/u.test(event.receiptDigest)) throw new InvalidTransitionError('INVALID_TRANSITION', 'finalization requires receipt digest');
      const proof = run.pendingCompletion;
      transition(run, 'completed');
      const { pendingCompletion: _pending, ...rest } = run;
      return { run: { ...nextRevision(rest), status: 'completed', evidenceIds: [...new Set([...run.evidenceIds, ...proof.evidenceIds])], tasks: [...proof.completionProof.tasks], finalizeReceiptDigest: event.receiptDigest }, effects: [] };
    }
    case 'COMPLETE': {
      if (event.evidenceIds.length === 0) throw new InvalidTransitionError('INVALID_TRANSITION', 'completion requires evidence');
      if (['paused', 'blocked', 'reconcile_required', 'interrupted', 'finalizing'].includes(run.status)) {
        throw new InvalidTransitionError('INVALID_TRANSITION', `cannot complete from ${run.status}; resume or recover first`);
      }
      if (run.mode === 'coding') {
        if (event.completionProof.gates.G3 !== 'pass' || event.completionProof.gates.G4 !== 'pass' || event.completionProof.gates.G5 !== 'pass') throw new InvalidTransitionError('INVALID_TRANSITION', 'completion requires passing G3/G4/G5');
        if (event.completionProof.tasks.length === 0 || event.completionProof.tasks.some((task) => task.status !== 'done')) throw new InvalidTransitionError('INVALID_TRANSITION', 'completion requires all proof tasks done');
      } else if (event.completionProof.gates.G5 !== 'pass') {
        throw new InvalidTransitionError('INVALID_TRANSITION', 'completion requires passing G5');
      }
      if (!/^[0-9a-f]{64}$/u.test(event.completionProof.packageDigest)) throw new InvalidTransitionError('INVALID_TRANSITION', 'completion requires package digest');
      let current = run;
      for (const target of ['running', 'finalizing', 'completed'] as const) {
        if (current.status === target) continue;
        transition(current, target);
        current = { ...current, status: target };
      }
      return { run: { ...nextRevision(current), status: 'completed', evidenceIds: [...new Set([...run.evidenceIds, ...event.evidenceIds])], tasks: [...event.completionProof.tasks] }, effects: [] };
    }
    case 'BUDGET_INCREASE': {
      if (!Number.isInteger(event.amount) || event.amount < 1) throw new InvalidTransitionError('INVALID_TRANSITION', 'budget increase must be a positive integer');
      const total = run.maxAgentAttempts + event.amount;
      if (total > 10000) throw new InvalidTransitionError('INVALID_TRANSITION', 'budget exceeds the configured maximum');
      return { run: { ...nextRevision(run), maxAgentAttempts: total }, effects: [] };
    }
    default:
      throw new InvalidTransitionError('INVALID_TRANSITION', 'unknown event');
  }
}
