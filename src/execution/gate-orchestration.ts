import { evaluateGate, type GateContext, type GateId, type GateResult } from '../core/gates.ts';
import type { PlaybookDefinition, PlaybookStage } from '../playbooks/schema.ts';

/** 进入/离开某个 stage 前必须通过的 gate；unknown stage 返回空（由调用方 fail closed）。 */
export function requiredGatesForTransition(playbook: PlaybookDefinition, nextStageId: string, currentStageId: string): GateId[] {
  const next = playbook.stages.find((stage) => stage.id === nextStageId);
  const current = playbook.stages.find((stage) => stage.id === currentStageId);
  const required: GateId[] = [];
  if (current?.kind === 'task-loop') required.push('G3');
  if (current?.kind === 'review') required.push('G4');
  if (current?.kind === 'approval') required.push(current.target === 'spec' ? 'G1' : current.target === 'draft' ? 'G4' : 'G2');
  if (next?.kind === 'verify') required.push('G3');
  if (next?.kind === 'complete') required.push('G5');
  return [...new Set(required)];
}

export interface GateOrchestrationResult {
  readonly required: readonly GateId[];
  readonly results: readonly GateResult[];
  readonly blocking: readonly GateResult[];
  readonly ok: boolean;
}

export function evaluateTransitionGates(input: {
  playbook: PlaybookDefinition;
  nextStageId: string;
  currentStageId: string;
  context: GateContext;
}): GateOrchestrationResult {
  const required = requiredGatesForTransition(input.playbook, input.nextStageId, input.currentStageId);
  const results = required.map((gate) => evaluateGate(gate, input.context));
  const blocking = results.filter((result) => result.status !== 'pass' && result.status !== 'not_applicable');
  return { required, results, blocking, ok: blocking.length === 0 };
}

export function stageById(playbook: PlaybookDefinition, id: string): PlaybookStage | undefined {
  return playbook.stages.find((stage) => stage.id === id);
}
