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

test('[H7-05] pending intent is persisted before spawn and cleared by binding pendingId', async () => {
  const calls: string[] = [];
  await runManagedCheck({
    definition, root: '.',
    lease: { async acquire() { return { leaseId: 'l', token: 'lt', requestId: 'req-1' }; }, async release() { calls.push('lease-release'); return true; } },
    claim: { async acquire() { return { claimRef: 'c', token: 'ct' }; }, async release() { calls.push('claim-release'); } },
    persistPending: async (pending) => { calls.push(`pending:${pending.checkId}`); },
    spawn: async () => { calls.push('spawn'); return evidence; },
    persist: async (_e, binding) => { calls.push(`persist:${binding.pendingId !== undefined}`); },
  });
  assert.deepEqual(calls, ['pending:unit', 'spawn', 'persist:true', 'claim-release', 'lease-release', 'persist:true']);
});

test('[H7-05] finalizePending records cleanup/release state on spawn and release failures', async () => {
  const finalized: Array<{ cleanupConfirmed: boolean; releaseConfirmed: boolean }> = [];
  const base = {
    definition, root: '.',
    persistPending: async () => {},
    finalizePending: async (pending: { cleanupConfirmed: boolean; releaseConfirmed: boolean }) => { finalized.push({ cleanupConfirmed: pending.cleanupConfirmed, releaseConfirmed: pending.releaseConfirmed }); },
  };
  await assert.rejects(runManagedCheck({
    ...base,
    lease: { async acquire() { return { leaseId: 'l', token: 'lt' }; }, async release() { return true; } },
    claim: { async acquire() { return { claimRef: 'c', token: 'ct' }; }, async release() {} },
    spawn: async () => { throw new Error('SPAWN_FAILED'); },
  }), /SPAWN_FAILED/u);
  assert.deepEqual(finalized.at(-1), { cleanupConfirmed: true, releaseConfirmed: true });
  await assert.rejects(runManagedCheck({
    ...base,
    lease: { async acquire() { return { leaseId: 'l', token: 'lt' }; }, async release() { return true; } },
    claim: { async acquire() { return { claimRef: 'c', token: 'ct' }; }, async release() { throw new Error('CLAIM_RELEASE_FAILED'); } },
    spawn: async () => evidence,
    persist: async () => {},
  }), /CLAIM_RELEASE_FAILED/u);
  assert.deepEqual(finalized.at(-1), { cleanupConfirmed: true, releaseConfirmed: false });
  await assert.rejects(runManagedCheck({
    ...base,
    lease: { async acquire() { return { leaseId: 'l', token: 'lt' }; }, async release() { return true; } },
    claim: { async acquire() { return { claimRef: 'c', token: 'ct' }; }, async release() {} },
    spawn: async () => ({ ...evidence, cleanup: 'unknown' as const }),
    persist: async () => {},
  }), /CHECK_CLEANUP_UNPROVEN/u);
  assert.deepEqual(finalized.at(-1), { cleanupConfirmed: false, releaseConfirmed: false });
});

test('[H7-05] claim release failure keeps the Gate lease held', async () => {
  const calls: string[] = [];
  const bindings: Array<{ releaseConfirmed: boolean }> = [];
  await assert.rejects(runManagedCheck({
    definition, root: '.',
    lease: { async acquire() { return { leaseId: 'l', token: 'lt' }; }, async release() { calls.push('lease-release'); return true; } },
    claim: { async acquire() { return { claimRef: 'c', token: 'ct' }; }, async release() { calls.push('claim-release'); throw new Error('CLAIM_RELEASE_FAILED'); } },
    spawn: async () => evidence,
    persist: async (_e, binding) => { bindings.push(binding); },
  }), /CLAIM_RELEASE_FAILED/u);
  assert.deepEqual(calls, ['claim-release']);
  assert.equal(bindings.at(-1)?.releaseConfirmed, false);
});
