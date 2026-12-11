import assert from 'node:assert/strict';
import test from 'node:test';
import { TodoProjectionConsumer } from '../../src/integrations/todo-projection.ts';

const projection = (revision = 1, generation = 1, ownerRef = 'owner-1') => ({
  protocolVersion: 1 as const, ownerRef, generation, revision,
  phases: [{ id: 'p1', name: 'Phase 1', tasks: [{ id: 't1', content: 'task', status: 'in_progress' as const }] }],
  currentTaskId: 't1',
});

test('[H5-01] projection is strictly read-only and revision-bound', () => {
  const consumer = new TodoProjectionConsumer({ ownerRef: 'owner-1' });
  const first = consumer.apply(projection());
  assert.equal(first.accepted, true);
  assert.match(first.state?.digest ?? '', /^[0-9a-f]{64}$/u);
  assert.equal(first.state?.projection.phases[0]?.tasks[0]?.id, 't1');
  assert.equal(consumer.apply(projection(1)).accepted, false);
  assert.equal(consumer.apply(projection(3)).accepted, false);
  assert.equal(consumer.apply(projection(2)).accepted, true);
  assert.equal(consumer.apply(projection(2, 0)).accepted, false);
  assert.equal(consumer.apply(projection(5, 2)).accepted, true);
});

test('[H5-01] owner mismatch and invalid schema never mutate displayed state', () => {
  const consumer = new TodoProjectionConsumer({ ownerRef: 'owner-1' });
  consumer.apply(projection());
  assert.equal(consumer.apply(projection(2, 1, 'other')).accepted, false);
  assert.equal(consumer.state?.projection.revision, 1);
  const invalid = consumer.apply({ ...projection(2), phases: [{ id: 'p', name: 'P', tasks: [{ id: 'x', content: 'x', status: 'unknown' }] }] });
  assert.equal(invalid.accepted, false);
  assert.match(invalid.reasons[0] ?? '', /INVALID_TODO_PROJECTION/);
  assert.equal(consumer.state?.projection.revision, 1);
});

test('[H5-01] duplicate ids and missing current task fail closed', () => {
  const consumer = new TodoProjectionConsumer({ ownerRef: 'owner-1' });
  assert.equal(consumer.apply({ ...projection(), currentTaskId: 'missing' }).accepted, false);
  const duplicate = projection();
  assert.equal(consumer.apply({ ...duplicate, phases: [duplicate.phases[0], duplicate.phases[0]] }).accepted, false);
  assert.equal(consumer.apply({ ...projection(), protocolVersion: 2 }).accepted, false);
});

test('[H5-01] live workflow projection consumer rejects stale owner/generation/revision', async () => {
  const { buildWorkflowProjection, WorkflowProjectionConsumer } = await import('../../src/integrations/projection-v2.ts');
  const { startRun } = await import('../../src/core/reducer.ts');
  const { gamePlaybook } = await import('../fixtures/playbooks.ts');
  const run = startRun({ id: 'r-proj', sessionId: 's-proj', goal: 'goal', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
  const base = buildWorkflowProjection({ run, playbook: gamePlaybook, generation: 1, selection: 'auto', executionConstraint: 'default', definitionSource: 'package', gateRequired: true });
  const consumer = new WorkflowProjectionConsumer('s-proj');
  assert.equal(consumer.apply(base).accepted, true);
  assert.equal(consumer.apply({ ...base, generation: 0 }).accepted, false);
  assert.equal(consumer.apply({ ...base, revision: run.revision - 1 }).accepted, false);
  assert.equal(consumer.apply({ ...base, sessionId: 'other' }).accepted, false);
  assert.equal(consumer.apply({ ...base, generation: 1, revision: run.revision + 1 }).accepted, true);
  assert.equal(consumer.state?.runId, 'r-proj');
});
