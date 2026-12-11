import assert from 'node:assert/strict';
import test from 'node:test';
import { startRun } from '../../src/core/reducer.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';
import { createWorkflowUiModel, renderWorkflowUi } from '../../src/integrations/ui-model.ts';
import { TodoProjectionConsumer } from '../../src/integrations/todo-projection.ts';

function run() {
  return startRun({ id: 'r1', sessionId: 's1', goal: 'goal', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
}

test('[H5-01] workflow status is one line and Todo is optional', () => {
  const model = createWorkflowUiModel({ run: run() });
  assert.equal(model.status.key, 'workflow');
  assert.match(model.status.text, /coding\/standard/);
  assert.equal(model.todo, undefined);
  assert.deepEqual(model.cards, []);
});

test('[H5-01] Todo projection becomes a read-only HUD model without duplicate cards', () => {
  const consumer = new TodoProjectionConsumer({ ownerRef: 's1' });
  const applied = consumer.apply({
    protocolVersion: 1, ownerRef: 's1', generation: 1, revision: 1,
    phases: [{ id: 'p1', name: 'Phase', tasks: [{ id: 't1', content: 'task', status: 'completed' }] }],
    currentTaskId: 't1',
  });
  const model = createWorkflowUiModel({ run: run(), todo: applied.state?.projection });
  assert.equal(model.todo?.mode, 'serial');
  assert.equal(model.todo?.phases[0]?.tasks[0]?.status, 'completed');
  assert.deepEqual(model.cards, []);
  const statuses: Array<[string, string | undefined]> = [];
  const rendered = renderWorkflowUi(model, { setStatus: (key, text) => statuses.push([key, text]), renderTodo: (todo, width) => [`w=${width}:${todo.phases.length}`] }, 80);
  assert.deepEqual(statuses, [['workflow', model.status.text]]);
  assert.deepEqual(rendered.todo, ['w=80:1']);
});

test('[H5-01/A35] detail pagination is bounded and UI failure never mutates state', async () => {
  const { paginateTodoModel } = await import('../../src/integrations/ui-model.ts');
  const model = {
    mode: 'serial' as const,
    phases: [{ id: 'p1', name: 'P', tasks: Array.from({ length: 100 }, (_, index) => ({ id: `t${index}`, content: `task ${index}`, status: 'pending' as const })) }],
    currentTaskId: 't75',
  };
  const page = paginateTodoModel(model, { page: 3, pageSize: 25 });
  assert.equal(page.page, 3);
  assert.equal(page.totalPages, 4);
  assert.equal(page.totalTasks, 100);
  assert.deepEqual(page.phases[0]?.tasks.map((task) => task.id), Array.from({ length: 25 }, (_, index) => `t${75 + index}`));
  assert.equal(page.currentTaskId, 't75');
  assert.equal(model.phases[0]?.tasks.length, 100);

  const failures: string[] = [];
  const rendered = renderWorkflowUi(createWorkflowUiModel({ run: run(), todo: { phases: [{ id: 'p1', name: 'P', tasks: [{ id: 't1', content: 'x', status: 'pending' }] }] } }), {
    setStatus: () => { throw new Error('status down'); },
    renderTodo: () => { throw new Error('todo down'); },
  }, 80);
  failures.push(...rendered.errors);
  assert.equal(rendered.status.includes('coding/standard'), true);
  assert.deepEqual(rendered.todo, []);
  assert.deepEqual(failures, ['status: status down', 'todo: todo down']);
});
