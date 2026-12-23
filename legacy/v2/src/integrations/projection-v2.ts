import type { PlaybookDefinition, Risk } from '../playbooks/schema.ts';
import type { WorkflowRun } from '../core/reducer.ts';

export interface WorkflowProjectionPhaseV2 {
  readonly id: string;
  readonly label: string;
  readonly status: 'pending' | 'active' | 'completed' | 'blocked';
  readonly tasks: readonly { readonly id: string; readonly label: string; readonly status: 'pending' | 'active' | 'completed' | 'blocked' }[];
}

export interface WorkflowProjectionV2 {
  readonly protocolVersion: 2;
  readonly sessionId: string;
  readonly runId: string;
  readonly workflowId: string;
  readonly generation: number;
  readonly revision: number;
  readonly selection: 'auto' | 'explicit' | 'pinned';
  readonly executionConstraint: 'default' | 'plan';
  readonly definitionSource: 'package' | 'global' | 'project';
  readonly risk: Risk;
  readonly stage: string;
  readonly goal: string;
  readonly gate: { readonly required: boolean; readonly state: 'none' | 'pending' | 'approved' | 'blocked' };
  readonly phases: readonly WorkflowProjectionPhaseV2[];
  readonly terminal: boolean;
}

export function buildWorkflowProjection(input: {
  run: WorkflowRun;
  playbook: PlaybookDefinition;
  generation: number;
  selection: 'auto' | 'explicit' | 'pinned';
  executionConstraint: 'default' | 'plan';
  definitionSource: 'package' | 'global' | 'project';
  gateRequired: boolean;
}): WorkflowProjectionV2 {
  const { run, playbook } = input;
  const terminal = run.status === 'completed' || run.status === 'cancelled';
  const currentIndex = playbook.stages.findIndex((stage) => stage.id === run.cursor.stageId);
  const phases = playbook.stages.map((stage, index): WorkflowProjectionPhaseV2 => {
    const status = terminal || index < currentIndex ? 'completed' : index === currentIndex ? (run.status === 'waiting_approval' || run.status === 'blocked' ? 'blocked' : 'active') : 'pending';
    return {
      id: stage.id,
      label: stage.id,
      status,
      tasks: index === currentIndex ? run.tasks.map((task) => ({
        id: task.id,
        label: task.title,
        status: task.status === 'done' ? 'completed' : task.status === 'blocked' || task.status === 'cancelled' ? 'blocked' : task.status === 'pending' ? 'pending' : 'active',
      })) : [],
    };
  });
  const gateState = run.status === 'waiting_approval' ? 'pending' : run.status === 'blocked' ? 'blocked' : input.gateRequired ? 'approved' : 'none';
  return {
    protocolVersion: 2,
    sessionId: run.sessionId,
    runId: run.id,
    workflowId: run.playbookId,
    generation: input.generation,
    revision: run.revision,
    selection: input.selection,
    executionConstraint: input.executionConstraint,
    definitionSource: input.definitionSource,
    risk: run.risk,
    stage: run.cursor.stageId,
    goal: run.goal,
    gate: { required: input.gateRequired, state: gateState },
    phases,
    terminal,
  };
}

/** 只读消费；拒绝旧 generation、乱序 revision 与不同 owner，且不反写 Todo。 */
export class WorkflowProjectionConsumer {
  private current: WorkflowProjectionV2 | undefined;
  private generation = -1;
  private revision = -1;
  private readonly ownerRef: string;
  constructor(ownerRef: string) { this.ownerRef = ownerRef; }
  apply(projection: WorkflowProjectionV2): { accepted: boolean; reasons: readonly string[]; state?: WorkflowProjectionV2 } {
    if (projection.protocolVersion !== 2) return { accepted: false, reasons: ['INVALID_PROJECTION_VERSION'] };
    if (projection.sessionId !== this.ownerRef) return { accepted: false, reasons: ['OWNER_MISMATCH'] };
    if (!Array.isArray(projection.phases) || new Set(projection.phases.map((phase) => phase.id)).size !== projection.phases.length) return { accepted: false, reasons: ['INVALID_PROJECTION_PHASES'] };
    if (projection.generation < this.generation || (projection.generation === this.generation && projection.revision <= this.revision)) return { accepted: false, reasons: ['STALE_PROJECTION'] };
    this.current = projection;
    this.generation = projection.generation;
    this.revision = projection.revision;
    return { accepted: true, reasons: [], state: projection };
  }
  get state(): WorkflowProjectionV2 | undefined { return this.current; }
}
