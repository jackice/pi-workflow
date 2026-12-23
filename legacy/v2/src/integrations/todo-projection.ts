import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'abandoned';

export interface TodoTaskProjection {
  readonly id: string;
  readonly content: string;
  readonly status: TodoStatus;
  readonly assignee?: string;
}

export interface TodoPhaseProjection {
  readonly id: string;
  readonly name: string;
  readonly tasks: readonly TodoTaskProjection[];
}

export interface TodoProjectionV1 {
  readonly protocolVersion: 1;
  readonly ownerRef: string;
  readonly generation: number;
  readonly revision: number;
  readonly phases: readonly TodoPhaseProjection[];
  readonly currentTaskId?: string;
}

export interface TodoProjectionState {
  readonly projection: TodoProjectionV1;
  readonly digest: string;
}

const STATUS: readonly string[] = ['pending', 'in_progress', 'completed', 'abandoned'];

function invalid(message: string): never {
  throw new Error(`INVALID_TODO_PROJECTION: ${message}`);
}

/** 严格只读投影校验：Todo 是显示事实源，不能反向驱动 workflow。 */
export function validateTodoProjection(input: unknown): TodoProjectionV1 {
  const value = input as Partial<TodoProjectionV1> | null;
  if (value === null || typeof value !== 'object') invalid('payload must be an object');
  if (value.protocolVersion !== 1) invalid('protocolVersion must be 1');
  if (typeof value.ownerRef !== 'string' || value.ownerRef.length === 0) invalid('ownerRef is required');
  if (!Number.isInteger(value.generation) || (value.generation as number) < 0) invalid('generation must be a non-negative integer');
  if (!Number.isInteger(value.revision) || (value.revision as number) < 0) invalid('revision must be a non-negative integer');
  if (!Array.isArray(value.phases)) invalid('phases must be an array');
  const phaseIds = new Set<string>();
  const taskIds = new Set<string>();
  for (const phase of value.phases) {
    if (typeof phase?.id !== 'string' || phase.id.length === 0 || typeof phase.name !== 'string') invalid('phase id/name is required');
    if (phaseIds.has(phase.id)) invalid(`duplicate phase: ${phase.id}`);
    phaseIds.add(phase.id);
    if (!Array.isArray(phase.tasks)) invalid(`phase tasks must be an array: ${phase.id}`);
    for (const task of phase.tasks) {
      if (typeof task?.id !== 'string' || task.id.length === 0 || typeof task.content !== 'string' || !STATUS.includes(task.status)) invalid(`invalid task in ${phase.id}`);
      if (taskIds.has(task.id)) invalid(`duplicate task: ${task.id}`);
      taskIds.add(task.id);
      if (task.assignee !== undefined && typeof task.assignee !== 'string') invalid('assignee must be a string');
    }
  }
  if (value.currentTaskId !== undefined && !taskIds.has(value.currentTaskId)) invalid('currentTaskId must exist');
  return value as TodoProjectionV1;
}

/** 单消费者：owner fence + generation/revision 单调，只暴露当前显示状态。 */
export class TodoProjectionConsumer {
  readonly #ownerRef: string;
  #state: TodoProjectionState | undefined;

  constructor(input: { ownerRef: string }) {
    this.#ownerRef = input.ownerRef;
  }

  apply(input: unknown): { accepted: boolean; reasons: string[]; state?: TodoProjectionState } {
    let projection: TodoProjectionV1;
    try {
      projection = validateTodoProjection(input);
    } catch (error) {
      return { accepted: false, reasons: [error instanceof Error ? error.message : String(error)] };
    }
    if (projection.ownerRef !== this.#ownerRef) return { accepted: false, reasons: ['TODO_OWNER_MISMATCH'] };
    const current = this.#state?.projection;
    if (current !== undefined) {
      if (projection.generation < current.generation) return { accepted: false, reasons: ['TODO_GENERATION_STALE'] };
      if (projection.generation === current.generation) {
        if (projection.revision <= current.revision) return { accepted: false, reasons: ['TODO_REVISION_STALE'] };
        if (projection.revision > current.revision + 1) return { accepted: false, reasons: ['TODO_REVISION_GAP'] };
      }
    }
    const state: TodoProjectionState = { projection, digest: createHash('sha256').update(canonicalJson(projection)).digest('hex') };
    this.#state = state;
    return { accepted: true, reasons: [], state };
  }

  get state(): TodoProjectionState | undefined {
    return this.#state;
  }
}
