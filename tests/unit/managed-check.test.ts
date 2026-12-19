import assert from 'node:assert/strict';
import test from 'node:test';
import { recoverManagedCheckLease, runManagedCheck } from '../../src/execution/managed-check.ts';

const definition = { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 1000, expectedExitCodes: [0], purpose: 'local-test' as const, phase: 'red-green' as const, dispatchInputs: [] };
const evidence = { id: 'e', checkId: 'unit', argv: ['node', 'test.mjs'], cwd: '.', startedAt: 1, endedAt: 2, exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed' as const, stdout: '', stderr: '', stdoutHash: 'a'.repeat(64), stderrHash: 'b'.repeat(64) };

test('[H3-01] managed check orders Gate lease -> claim -> spawn -> release claim -> release lease', async () => {
  const calls: string[] = [];
  const result = await runManagedCheck({
    definition, root: '.',
    lease: { async acquire() { calls.push('lease-acquire'); return { leaseId: 'l', token: 'lt' }; }, async release() { calls.push('lease-release'); return true; } },
    claim: { async acquire() { calls.push('claim-acquire'); return { claimRef: 'c', token: 'ct' }; }, async release() { calls.push('claim-release'); } },
    spawn: async () => { calls.push('spawn'); return evidence; },
  });
  assert.equal(result, evidence);
  assert.deepEqual(calls, ['lease-acquire', 'claim-acquire', 'spawn', 'claim-release', 'lease-release']);
});

test('[H3-01] claim acquisition failure releases the Gate lease without spawning', async () => {
  const calls: string[] = [];
  await assert.rejects(runManagedCheck({
    definition, root: '.',
    lease: { async acquire() { calls.push('lease-acquire'); return { leaseId: 'l', token: 'lt' }; }, async release() { calls.push('lease-release'); return true; } },
    claim: { async acquire() { calls.push('claim-acquire'); throw new Error('CLAIM_BUSY'); }, async release() { calls.push('claim-release'); } },
    spawn: async () => { calls.push('spawn'); return evidence; },
  }), /CLAIM_BUSY/u);
  assert.deepEqual(calls, ['lease-acquire', 'claim-acquire', 'lease-release']);
});

test('[H3-01] spawn failure releases claim and lease in reverse order', async () => {
  const calls: string[] = [];
  await assert.rejects(runManagedCheck({
    definition, root: '.',
    lease: { async acquire() { calls.push('lease-acquire'); return { leaseId: 'l', token: 'lt' }; }, async release() { calls.push('lease-release'); return true; } },
    claim: { async acquire() { calls.push('claim-acquire'); return { claimRef: 'c', token: 'ct' }; }, async release() { calls.push('claim-release'); } },
    spawn: async () => { calls.push('spawn'); throw new Error('SPAWN_FAILED'); },
  }), /SPAWN_FAILED/u);
  assert.deepEqual(calls, ['lease-acquire', 'claim-acquire', 'spawn', 'claim-release', 'lease-release']);
});

test('[H3-01] recoverRelease only runs with confirmed cleanup and matching owner/request', async () => {
  const calls: string[] = [];
  const gate = {
    async query() { return { leases: [{ leaseId: 'lease-1', ownerRef: 'owner', requestId: 'req', state: 'active' as const }] }; },
    async recoverRelease(input: { leaseId: string; requestId: string }) { calls.push(`recover:${input.leaseId}:${input.requestId}`); },
  };
  await assert.rejects(recoverManagedCheckLease({ gate, ownerRef: 'owner', requestId: 'req', cleanupConfirmed: false }), /RECOVERY_UNPROVEN/u);
  assert.deepEqual(calls, []);
  assert.deepEqual(await recoverManagedCheckLease({ gate, ownerRef: 'owner', requestId: 'req', cleanupConfirmed: true }), { recovered: true, leaseId: 'lease-1' });
  assert.deepEqual(calls, ['recover:lease-1:req']);
  assert.deepEqual(await recoverManagedCheckLease({ gate, ownerRef: 'other', requestId: 'req', cleanupConfirmed: true }), { recovered: false });
});

test('[H7-05] cleanup unknown retains lease/claim and persists reconciliation metadata', async () => {
  const calls: string[] = [];
  const bindings: Array<{ leaseId: string; claimRef: string; releaseConfirmed: boolean; requestId?: string; workspaceRef?: { workspaceId: string; generation: number }; cleanupUnconfirmed?: boolean }> = [];
  const unknown = { ...evidence, cleanup: 'unknown' as const };
  await assert.rejects(runManagedCheck({
    definition, root: '.',
    lease: { async acquire() { return { leaseId: 'l', token: 'lt', requestId: 'req-1' }; }, async release() { calls.push('lease-release'); return true; } },
    claim: { async acquire() { return { claimRef: 'c', token: 'ct', workspaceRef: { workspaceId: 'ws', generation: 1 } }; }, async release() { calls.push('claim-release'); } },
    spawn: async () => unknown,
    persist: async (_e, binding) => { bindings.push(binding); },
  }), /CHECK_CLEANUP_UNPROVEN/u);
  assert.deepEqual(calls, []);
  assert.equal(bindings.at(-1)?.releaseConfirmed, false);
  assert.equal(bindings.at(-1)?.cleanupUnconfirmed, true);
  assert.equal(bindings.at(-1)?.requestId, 'req-1');
  assert.deepEqual(bindings.at(-1)?.workspaceRef, { workspaceId: 'ws', generation: 1 });
});
