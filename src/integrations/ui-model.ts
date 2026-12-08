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

/** 单一 status 行；Todo 仅通过真实 pi-ui TodoView 渲染，避免重复卡片。 */
export function renderWorkflowUi(model: WorkflowUiModel, port: UiPort, width: number): { status: string; todo: readonly string[] } {
  port.setStatus(model.status.key, model.status.text);
  const todo = model.todo !== undefined && port.renderTodo !== undefined ? port.renderTodo(model.todo, width) : [];
  return { status: model.status.text, todo };
}
