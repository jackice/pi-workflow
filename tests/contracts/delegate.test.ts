import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WorkflowRuntimeClient,
  RuntimeContractError,
  type RuntimeTransport,
  type RuntimeDelegateRequest,
  type RuntimeReceipt,
} from '../../src/workflow/runtime.ts';

const opId = '11111111-1111-4111-8111-111111111111';

function receipt(): RuntimeReceipt {
  return {
    operationId: opId,
    delegationId: 'del-1',
    requestDigest: 'a'.repeat(64),
    members: [{ index: 0, ref: { runId: 'run-1', attemptId: 'attempt-1' } }],
  };
}

function harness(overrides: { delegate?: (request: RuntimeDelegateRequest) => unknown; status?: unknown } = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const stored = new Map<string, RuntimeReceipt>();
  const transport: RuntimeTransport = {
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'delegate') {
        const request = params as unknown as RuntimeDelegateRequest;
        if (overrides.delegate !== undefined) return { ok: true, result: overrides.delegate(request) };
        const prior = stored.get(request.operationId);
        const next = prior ?? receipt();
        stored.set(request.operationId, next);
        return { ok: true, result: { receipt: next } };
      }
      if (method === 'getByOperation') {
        const id = String(params.operationId);
        if (overrides.status !== undefined) return { ok: true, result: overrides.status };
        const found = stored.get(id);
        return { ok: true, result: found === undefined ? { state: 'proven_absent' } : { state: 'found', receipt: found } };
      }
      if (method === 'hello') return { ok: true, result: { epoch: 'epoch-1', methods: ['hello', 'delegate', 'getByOperation'], capabilities: {} } };
      return { ok: false, error: { code: 'INVALID_REQUEST', message: method } };
    },
  };
  return { client: new WorkflowRuntimeClient(transport), calls };
}

test('[T06] delegate returns exact receipt and replay returns original refs', async () => {
  const { client, calls } = harness();
  const request: RuntimeDelegateRequest = {
    operationId: opId,
    goal: 'check change',
    mode: 'foreground',
    tasks: [{ agent: 'reviewer', task: 'review', access: 'read', expectedAgentDigest: 'b'.repeat(64) }],
  };
  const first = await client.delegate(request);
  const second = await client.delegate(request);
  assert.deepEqual(first, second);
  assert.equal(calls.filter((call) => call.method === 'delegate').length, 2);
  assert.equal(first.members[0]?.ref.runId, 'run-1');
});

test('[T06] delegate enforces writer exclusivity and workspace requirement before transport', async () => {
  const { client, calls } = harness();
  await assert.rejects(() => client.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [
    { agent: 'a', task: 'x', access: 'write' },
    { agent: 'b', task: 'y', access: 'write' },
  ] }), (error: unknown) => error instanceof RuntimeContractError && error.code === 'CONFLICT');
  await assert.rejects(() => client.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [
    { agent: 'a', task: 'x', access: 'write' },
  ] }), (error: unknown) => error instanceof RuntimeContractError && error.code === 'INVALID_REQUEST');
  assert.equal(calls.length, 0);
});

test('[T06] getByOperation distinguishes found, proven_absent and unknown', async () => {
  const { client } = harness();
  await client.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'review', access: 'read' }] });
  const found = await client.getByOperation(opId);
  assert.equal(found.state, 'found');
  const absent = await client.getByOperation('22222222-2222-4222-8222-222222222222');
  assert.equal(absent.state, 'proven_absent');
  const unknown = new WorkflowRuntimeClient({
    async request() { return { ok: true, result: { state: 'unknown', reason: 'PREPARED' } }; },
  });
  const result = await client.getByOperation(opId);
  assert.equal(result.state, 'found');
  assert.equal((await unknown.getByOperation(opId)).state, 'unknown');
});

test('[T06] duplicate operation conflict and malformed receipt are rejected', async () => {
  const conflict = harness({ delegate: () => ({ receipt: { ...receipt(), members: [] } }) });
  await assert.rejects(() => conflict.client.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'review', access: 'read' }] }), /Receipt.members is required/u);
  const errorClient = new WorkflowRuntimeClient({
    async request() { return { ok: false, error: { code: 'CONFLICT', message: 'agent digest mismatch' } }; },
  });
  await assert.rejects(() => errorClient.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'r', access: 'read', expectedAgentDigest: 'c'.repeat(64) }] }), (error: unknown) => error instanceof RuntimeContractError && error.code === 'CONFLICT');
});

test('[T06] delegate rejects receipt with mismatched operationId or member count', async () => {
  const wrongOp = harness({ delegate: () => ({ receipt: { ...receipt(), operationId: '99999999-9999-4999-8999-999999999999' } }) });
  await assert.rejects(() => wrongOp.client.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'r', access: 'read' }] }), (error: unknown) => error instanceof RuntimeContractError && error.code === 'CONFLICT');
  const wrongCount = harness({ delegate: () => ({ receipt: { ...receipt(), members: [{ index: 0, ref: { runId: 'run-1', attemptId: 'attempt-1' } }, { index: 1, ref: { runId: 'run-2', attemptId: 'attempt-2' } }] } }) });
  await assert.rejects(() => wrongCount.client.delegate({ operationId: opId, goal: 'g', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'r', access: 'read' }] }), (error: unknown) => error instanceof RuntimeContractError && error.code === 'CONFLICT');
  const wrongLookup = new WorkflowRuntimeClient({
    async request() { return { ok: true, result: { state: 'found', receipt: { ...receipt(), operationId: '99999999-9999-4999-8999-999999999999' } } }; },
  });
  await assert.rejects(() => wrongLookup.getByOperation(opId), (error: unknown) => error instanceof RuntimeContractError && error.code === 'CONFLICT');
});
