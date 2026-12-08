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
