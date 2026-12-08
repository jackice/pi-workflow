import assert from 'node:assert/strict';
import test from 'node:test';
import { createGateClient, GATE_ACTIVITY_REQUEST, gateActivityReplyTopic, GateClientError } from '../../src/integrations/gate.ts';

function bus() {
  const listeners = new Map<string, (payload: unknown) => void>();
  return {
    events: {
      on(topic: string, handler: (payload: unknown) => void) { listeners.set(topic, handler); return () => listeners.delete(topic); },
      emit(topic: string, payload: unknown) {
        if (topic !== GATE_ACTIVITY_REQUEST) return;
        const request = payload as { id: string; method: string };
        const reply = (result: unknown) => listeners.get(gateActivityReplyTopic(request.id))?.({ ok: true, result });
        if (request.method === 'hello') reply({ version: 1, methods: ['hello'] });
        else if (request.method === 'query') reply({ busy: false, executions: [], leases: [] });
        else if (request.method === 'tryAcquire') reply({ granted: true, leaseId: 'lease-1', token: 'token-1', record: { leaseId: 'lease-1', state: 'active' } });
        else if (request.method === 'release') reply({ released: true });
      },
    },
  };
}

test('[H2-02] gate client speaks the public activity protocol', async () => {
  const client = createGateClient(bus());
  assert.equal((await client.hello()).version, 1);
  assert.equal((await client.query()).busy, false);
  const granted = await client.tryAcquire({ ownerRef: 'flow', requestId: 'req-1' });
  assert.equal(granted.granted, true);
  assert.equal(await client.release({ leaseId: 'lease-1', token: 'token-1' }), true);
});

test('[H2-02] gate client fails explicitly when the gate is absent or times out', async () => {
  assert.throws(() => createGateClient({}), (error: unknown) => error instanceof GateClientError && error.code === 'GATE_UNAVAILABLE');
  const silent = { events: { on: () => () => undefined, emit: () => undefined } };
  const client = createGateClient(silent, { timeoutMs: 20 });
  await assert.rejects(client.query(), (error: unknown) => error instanceof GateClientError && error.code === 'GATE_TIMEOUT');
});
