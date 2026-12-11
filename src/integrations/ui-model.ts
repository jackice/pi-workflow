import type { WorkflowRun } from '../core/reducer.ts';
import type { TodoPhaseProjection } from './todo-projection.ts';

export interface TodoViewModelV1 {
  readonly mode: 'serial';
  readonly phases: readonly { readonly id: string; readonly name: string; readonly tasks: readonly { readonly id: string; readonly content: string; readonly status: 'pending' | 'in_progress' | 'completed' | 'abandoned'; readonly assignee?: string }[] }[];
  readonly currentTaskId?: string;
}

export interface WorkflowUiModel {
  readonly status: { readonly key: 'workflow'; readonly text: string };
  readonly todo?: TodoViewModelV1;
  /** Workflow 不自建 Task 卡片；Task/HUD 由真实工具提供。 */
  readonly cards: readonly never[];
}

export interface UiPort {
  setStatus(key: string, text: string | undefined): void;
  renderTodo?(model: TodoViewModelV1, width: number): readonly string[];
}

export function createWorkflowUiModel(input: { run: WorkflowRun; todo?: { phases: readonly TodoPhaseProjection[]; currentTaskId?: string } | undefined }): WorkflowUiModel {
  const { run, todo } = input;
  const text = `${run.mode}/${run.risk} ${run.status} @ ${run.cursor.stageId}${run.blockReason === undefined ? '' : ` · ${run.blockReason}`}`;
  const model: WorkflowUiModel = {
    status: { key: 'workflow', text },
    cards: [],
    ...(todo === undefined ? {} : { todo: { mode: 'serial', phases: todo.phases, ...(todo.currentTaskId === undefined ? {} : { currentTaskId: todo.currentTaskId }) } }),
  };
  return model;
}

/** 有界详情页：只切展示，不改变投影或状态。 */
export function paginateTodoModel(model: TodoViewModelV1, options: { page?: number; pageSize?: number } = {}): { page: number; totalPages: number; totalTasks: number; phases: TodoViewModelV1['phases']; currentTaskId?: string } {
  const size = Math.max(1, Math.floor(options.pageSize ?? 50));
  const tasks = model.phases.flatMap((phase) => phase.tasks.map((task) => ({ phase, task })));
  const totalPages = Math.max(1, Math.ceil(tasks.length / size));
  const page = Math.min(Math.max(0, Math.floor(options.page ?? 0)), totalPages - 1);
  const slice = tasks.slice(page * size, page * size + size);
  const phases = model.phases.map((phase) => ({ ...phase, tasks: slice.filter((entry) => entry.phase.id === phase.id).map((entry) => entry.task) })).filter((phase) => phase.tasks.length > 0);
  const visible = new Set(slice.map((entry) => entry.task.id));
  return { page, totalPages, totalTasks: tasks.length, phases, ...(model.currentTaskId !== undefined && visible.has(model.currentTaskId) ? { currentTaskId: model.currentTaskId } : {}) };
}

/** 单一 status 行;Todo 仅通过真实 pi-ui TodoView 渲染,避免重复卡片。 */
export function renderWorkflowUi(model: WorkflowUiModel, port: UiPort, width: number): { status: string; todo: readonly string[]; errors: readonly string[] } {
  const errors: string[] = [];
  try { port.setStatus(model.status.key, model.status.text); } catch (error) { errors.push(`status: ${error instanceof Error ? error.message : String(error)}`); }
  let todo: readonly string[] = [];
  if (model.todo !== undefined && port.renderTodo !== undefined) {
    try { todo = port.renderTodo(model.todo, width); } catch (error) { errors.push(`todo: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return { status: model.status.text, todo, errors };
}
