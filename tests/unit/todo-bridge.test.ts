import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionTodoBridge } from '../../src/integrations/todo-bridge.ts';

const event = (revision: number, owner = 's1') => ({
  protocolVersion: 1 as const,
  sessionId: owner,
  revision,
  degraded: false,
  snapshot: { version: 1, revision, mode: 'serial', phases: [{ id: 'p1', name: 'P', tasks: [{ id: 't1', content: 'task', status: 'pending' }] }] },
});

test('[H5-01/A25] manual Todo snapshot is read-only and ordered', () => {
  const bridge = new SessionTodoBridge('s1');
  assert.equal(bridge.apply(event(0)).accepted, true);
  assert.equal(bridge.apply(event(1)).accepted, true);
  assert.equal(bridge.apply(event(1)).accepted, false);
  assert.equal(bridge.apply(event(0)).accepted, false);
  assert.equal(bridge.apply(event(2, 'other')).accepted, false);
  assert.equal(bridge.apply({ ...event(2), protocolVersion: 2 }).accepted, false);
  assert.equal(bridge.state?.revision, 1);
  assert.equal(bridge.state?.snapshot.phases[0]?.tasks[0]?.content, 'task');
});
