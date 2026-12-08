import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPackedPlanPorts, loadPlanSpec } from '../../src/integrations/packed-plan.ts';

const spec = { version: 1, scopeDigest: 'a'.repeat(64), scopeRevision: 1, questions: [], sources: [] };

function bus(handler?: (topic: string, payload: any) => void) {
  const listeners = new Map<string, Set<(payload: any) => void>>();
  return {
    events: {
      on(topic: string, fn: (payload: any) => void) {
        if (!listeners.has(topic)) listeners.set(topic, new Set());
        listeners.get(topic)!.add(fn);
        return () => listeners.get(topic)!.delete(fn);
      },
      emit(topic: string, payload: any) {
        handler?.(topic, payload);
        for (const fn of listeners.get(topic) ?? []) fn(payload);
      },
    },
    reply: (topic: string, payload: unknown) => { for (const fn of listeners.get(topic) ?? []) fn(payload); },
  };
}

test('[H6-03] packed plan is absent without an explicit spec', () => {
  assert.equal(createPackedPlanPorts(bus(), {}), undefined);
  assert.equal(createPackedPlanPorts(bus(), { specPath: '/missing/spec.json' }), undefined);
});

test('[H6-03] invalid plan spec fails closed', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'packed-plan-'));
  try {
    const file = path.join(dir, 'spec.json');
    writeFileSync(file, JSON.stringify({ version: 1 }));
    assert.throws(() => loadPlanSpec(file), /INVALID_PLAN_SPEC/);
    writeFileSync(file, JSON.stringify(spec));
    assert.deepEqual(loadPlanSpec(file), spec);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H6-03] plan delegation rejects missing or writable agents', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'packed-plan-agent-'));
  try {
    const file = path.join(dir, 'spec.json');
    writeFileSync(file, JSON.stringify(spec));
    const fake = bus((topic, payload) => {
      if (!topic.startsWith('jackice:subagents:v2:request')) return;
      const id = payload.callId as string;
      if (payload.method === 'hello') fake.reply(`jackice:subagents:v2:reply:${id}`, { ok: true, result: { epoch: 'e1', methods: ['hello', 'spawn', 'wait', 'listAgents'] } });
      if (payload.method === 'listAgents') fake.reply(`jackice:subagents:v2:reply:${id}`, { ok: true, result: [{ id: 'writer', tools: ['read', 'write'] }] });
    });
    const ports = createPackedPlanPorts(fake, { specPath: file, agentId: 'writer', timeoutMs: 50 });
    assert.ok(ports);
    const result = await ports.delegation.delegate({ operationId: 'op', goal: 'g', root: dir, inputs: [], questions: [] });
    assert.equal(result.status, 'failed');
    assert.match(result.summary ?? '', /NOT_READ_ONLY/);
    assert.equal((await ports.gate.tryAcquire({ ownerRef: 'o', requestId: 'r' })).granted, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
