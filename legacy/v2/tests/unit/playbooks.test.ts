import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaybookRegistry, validatePlaybook } from '../../src/playbooks/schema.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';

test('[H2-01] legal playbook definitions validate and unknown shapes fail closed', () => {
  assert.equal(validatePlaybook(gamePlaybook).stages.length, 4);
  assert.throws(() => validatePlaybook({ ...gamePlaybook, stages: [] }), /stages/);
  assert.throws(() => validatePlaybook({ ...gamePlaybook, stages: [{ id: 'x', kind: 'unknown' }] as never }), /kind/);
  assert.throws(() => validatePlaybook({ ...gamePlaybook, stages: [{ id: 'x', kind: 'skill' }] as never }), /skill/);
  assert.throws(() => validatePlaybook({ ...gamePlaybook, stages: [{ id: 'a', kind: 'complete' }, { id: 'a', kind: 'complete' }] }), /duplicate/);
});

test('[H2-01] adding a playbook does not change engine behavior; duplicates are rejected', () => {
  const registry = new PlaybookRegistry([gamePlaybook]);
  const custom = { ...gamePlaybook, id: 'feature-simple', risk: 'simple' as const };
  registry.add(custom);
  assert.equal(registry.select({ mode: 'coding', playbookId: 'feature-simple', risk: 'simple' }).id, 'feature-simple');
  assert.throws(() => registry.add(custom), /already registered/);
  assert.equal(registry.select({ mode: 'coding', playbookId: gamePlaybook.id, risk: 'standard' }).id, gamePlaybook.id);
});
