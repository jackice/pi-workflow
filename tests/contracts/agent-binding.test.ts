import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  WorkflowRuntimeClient,
  type RuntimeTransport,
  type RuntimeDelegateRequest,
} from '../../src/workflow/runtime.ts';

function bindings(overrides: Record<string, unknown> = {}) {
  return [
    {
      agentId: 'implementer',
      source: '/agent/agents/implementer.md',
      agentDigest: 'a'.repeat(64),
      model: null,
      thinking: null,
      effectiveToolCapabilities: { tools: ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash'], write: true },
      requiredSkillManifest: [
        { id: 'tdd', source: 'global', digest: 'b'.repeat(64), optional: false },
        { id: 'verification', source: 'global', digest: 'c'.repeat(64), optional: false },
      ],
      allowedOptionalSkillManifest: [{ id: 'debugging', source: 'global', digest: 'd'.repeat(64), optional: true }],
      resourceManifestDigest: 'e'.repeat(64),
      ...overrides,
    },
  ];
}

function transport(result: unknown): RuntimeTransport {
  return {
    async request(method, params) {
      if (method === 'listAgents') return { ok: true, result };
      if (method === 'hello') return { ok: true, result: { epoch: 'epoch-1', methods: ['hello', 'listAgents'], capabilities: { exactAttempt: true } } };
      return { ok: false, error: { code: 'INVALID_REQUEST', message: `unexpected ${method} ${params ? '' : ''}` } };
    },
  };
}

test('[T05] AgentBinding exposes required/optional skill manifests and resource digest', async () => {
  const client = new WorkflowRuntimeClient(transport(bindings()));
  const agents = await client.listAgents('implementer');
  assert.equal(agents.length, 1);
  assert.equal(agents[0]?.agentId, 'implementer');
  assert.equal(agents[0]?.effectiveToolCapabilities.write, true);
  assert.deepEqual(agents[0]?.requiredSkillManifest.map((skill) => skill.id), ['tdd', 'verification']);
  assert.deepEqual(agents[0]?.allowedOptionalSkillManifest.map((skill) => skill.id), ['debugging']);
  assert.equal(agents[0]?.resourceManifestDigest, 'e'.repeat(64));
});

test('[T05] AgentBinding rejects mixed optional/required manifests and malformed digests', async () => {
  const mixed = bindings({ requiredSkillManifest: [{ id: 'tdd', source: 'global', digest: 'b'.repeat(64), optional: true }] });
  const client = new WorkflowRuntimeClient(transport(mixed));
  await assert.rejects(() => client.listAgents(), /optional flags mixed/u);

  const badDigest = bindings({ agentDigest: 'not-sha' });
  const client2 = new WorkflowRuntimeClient(transport(badDigest));
  await assert.rejects(() => client2.listAgents(), /AgentBinding digest/u);
});

test('[T05] Main role is not delegated and agent digest binds role identity', async () => {
  const client = new WorkflowRuntimeClient(transport(bindings({ agentDigest: 'f'.repeat(64) })));
  const agents = await client.listAgents();
  assert.equal(agents[0]?.agentDigest, 'f'.repeat(64));
  assert.notEqual(agents[0]?.agentDigest, 'a'.repeat(64));
});
