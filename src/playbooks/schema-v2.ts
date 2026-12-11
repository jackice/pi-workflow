import type { PlaybookDefinition, Risk } from './schema.ts';

export type WorkflowKind = 'direct' | 'managed';
export type EvidenceKind = 'scope' | 'check' | 'review' | 'approval' | 'artifact' | 'performance' | 'equivalence';

export interface EvidenceRequirement {
  readonly id: string;
  readonly kind: EvidenceKind;
  readonly required: boolean;
  readonly description: string;
}

export interface DirectWorkflowV2 {
  readonly version: 2;
  readonly kind: 'direct';
  readonly id: string;
  readonly name: string;
  readonly instructions: string;
  readonly readOnly: true;
}

export interface ManagedWorkflowV2 {
  readonly version: 2;
  readonly kind: 'managed';
  readonly id: string;
  readonly name: string;
  readonly variants: Partial<Record<Risk, PlaybookDefinition>>;
  readonly evidence: readonly EvidenceRequirement[];
}

export type WorkflowV2 = DirectWorkflowV2 | ManagedWorkflowV2;

const ID = /^[a-z][a-z0-9-]{0,63}$/u;

export function validateWorkflowV2(input: WorkflowV2): WorkflowV2 {
  if (input.version !== 2) throw new Error('INVALID_WORKFLOW_V2: version must be 2');
  if (!ID.test(input.id)) throw new Error('INVALID_WORKFLOW_V2: id must be lowercase kebab-case');
  if (input.kind === 'direct') {
    if (input.readOnly !== true) throw new Error('INVALID_WORKFLOW_V2: direct must be read-only');
    if (input.instructions.trim().length === 0) throw new Error('INVALID_WORKFLOW_V2: direct instructions are required');
    return input;
  }
  if (input.kind !== 'managed') throw new Error('INVALID_WORKFLOW_V2: kind is invalid');
  const variants = Object.entries(input.variants);
  if (variants.length === 0) throw new Error('INVALID_WORKFLOW_V2: managed variants are required');
  for (const [risk, playbook] of variants) {
    if (!['simple', 'standard', 'complex'].includes(risk)) throw new Error(`INVALID_WORKFLOW_V2: unknown risk ${risk}`);
    if (playbook.id !== `${input.id}-${risk}` && !playbook.id.startsWith(`${input.id}-`)) throw new Error(`INVALID_WORKFLOW_V2: variant id ${playbook.id} does not belong to ${input.id}`);
    if (playbook.risk !== risk) throw new Error(`INVALID_WORKFLOW_V2: variant ${playbook.id} risk mismatch`);
  }
  if (input.evidence.length === 0) throw new Error('INVALID_WORKFLOW_V2: evidence requirements are required');
  return input;
}
