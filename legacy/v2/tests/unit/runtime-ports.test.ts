import assert from 'node:assert/strict';
import test from 'node:test';
import { createSubagentsRuntimePorts } from '../../src/integrations/runtime-ports.ts';

function fakeBus() {
  const listeners = new Map<string, Set<(payload: any) => void>>();
  const calls: any[] = [];
  const events = {
    on(topic: string, fn: (payload: any) => void) {
      if (!listeners.has(topic)) listeners.set(topic, new Set());
      listeners.get(topic)!.add(fn);
      return () => listeners.get(topic)!.delete(fn);
    },
    emit(topic: string, payload: any) {
      calls.push({ topic, payload });
      if (!topic.endsWith(':request')) return;
      const replyTopic = `jackice:subagents:v2:reply:${payload.callId}`;
      const reply = (result: unknown) => { for (const fn of listeners.get(replyTopic) ?? []) fn({ v: 2, callId: payload.callId, epoch: 'e1', ok: true, result }); };
      if (payload.method === 'hello') reply({ epoch: 'e1', methods: ['owner.open', 'workspace.open'] });
      else if (payload.method === 'owner.open') reply({ token: 'token-1', generation: 1 });
      else if (payload.method === 'owner.release') reply({ released: true });
      else if (payload.method === 'owner.close') reply({ state: 'closed' });
      else if (payload.method === 'workspace.open') reply({ workspaceRef: { workspaceId: 'ws-1', generation: 1 }, root: '/tmp/ws' });
      else if (payload.method === 'workspace.close') reply({ state: 'closed' });
    },
  };
  return { events, calls };
}

test('[H6-03] runtime ports speak v2 envelope and callId', async () => {
  const fake = fakeBus();
  const ports = createSubagentsRuntimePorts(fake, { timeoutMs: 100 });
  const owner = await ports.openOwner({ ownerRef: 'o', operationId: 'op', nonce: 'n' });
  assert.deepEqual(owner, { token: 'token-1', generation: 1 });
  const workspace = await ports.openWorkspace({ ownerRef: 'o', operationId: 'op', baseOid: 'a'.repeat(40) });
  assert.equal(workspace.ref.workspaceId, 'ws-1');
  await ports.closeWorkspace({ operationId: 'close', ref: workspace.ref });
  await ports.closeOwner({ ownerRef: 'o', token: owner.token });
  for (const call of fake.calls.filter((entry) => entry.topic.endsWith(':request'))) {
    assert.equal(call.payload.v, 2);
    assert.equal(typeof call.payload.callId, 'string');
    assert.equal(call.payload.id, undefined);
  }
});
