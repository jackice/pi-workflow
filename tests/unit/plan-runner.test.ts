import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCommandPlan } from '../../src/plan/runner.ts';
import type { PlanCoverageSpec } from '../../src/plan/coverage.ts';

const digest = 'a'.repeat(64);
const spec: PlanCoverageSpec = {
  version: 1,
  scopeDigest: digest,
  scopeRevision: 1,
  questions: [{ id: 'q1', required: true, sourceIds: ['src'] }],
  sources: [{ id: 'src', required: true, rootRef: '.', selectors: ['src/**'] }],
};

async function env() {
  const root = await mkdtemp(path.join(tmpdir(), 'plan-runner-'));
  await writeFile(path.join(root, 'src.ts'), 'content').catch(async () => {
    await (await import('node:fs/promises')).mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/a.ts'), 'content');
  });
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

const gate = (overrides: { grant?: boolean; release?: boolean } = {}) => {
  const calls: string[] = [];
  return {
    calls,
    port: {
      async tryAcquire() { calls.push('tryAcquire'); return overrides.grant === false ? { granted: false as const, reason: 'busy' as const } : { granted: true as const, leaseId: 'lease-1', token: 'token-1' }; },
      async release() { calls.push('release'); return overrides.release !== false; },
    },
  };
};

test('[H2-02] command plan freezes inputs, delegates once and completes with coverage', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'plan-ok-'));
  try {
    await (await import('node:fs/promises')).mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/a.ts'), 'content');
    const g = gate();
    let delegated = 0;
    let seenInputs = 0;
    const result = await runCommandPlan({
      root, goal: 'investigate', spec, ownerRef: 'flow', requestId: 'req-1', gate: g.port,
      delegation: { async delegate(input) { delegated += 1; seenInputs = input.inputs.length; assert.deepEqual(input.questions, ['q1']); return { status: 'succeeded', cleanup: 'confirmed', answers: { q1: ['evidence'] }, summary: 'ok' }; } },
    });
    assert.equal(result.status, 'completed');
    assert.equal(delegated, 1);
    assert.equal(seenInputs, 1);
    assert.deepEqual(g.calls, ['tryAcquire', 'release']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('[H2-02] input drift forces partial and release failure remains blocked', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'plan-drift-'));
  try {
    await (await import('node:fs/promises')).mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/a.ts'), 'content');
    const drift = await runCommandPlan({
      root, goal: 'g', spec, ownerRef: 'flow', requestId: 'r1', gate: gate().port,
      delegation: { async delegate() { await writeFile(path.join(root, 'src/a.ts'), 'changed'); return { status: 'succeeded', cleanup: 'confirmed', answers: { q1: ['e'] } }; } },
    });
    assert.equal(drift.status, 'partial');
    assert.equal(drift.reasons.includes('INPUT_DRIFT'), true);

    await assert.rejects(runCommandPlan({
      root, goal: 'g', spec, ownerRef: 'flow', requestId: 'r2', gate: gate({ release: false }).port,
      delegation: { async delegate() { return { status: 'succeeded', cleanup: 'confirmed', answers: { q1: ['e'] } }; } },
    }), /LEASE_RELEASE_UNKNOWN/);

    let delegated = false;
    const blocked = await runCommandPlan({
      root, goal: 'g', spec, ownerRef: 'flow', requestId: 'r3', gate: gate({ grant: false }).port,
      delegation: { async delegate() { delegated = true; return { status: 'succeeded', cleanup: 'confirmed', answers: { q1: ['e'] } }; } },
    });
    assert.equal(blocked.status, 'blocked');
    assert.equal(delegated, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('[H2-02] missing required coverage is partial, not completed', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'plan-cover-'));
  try {
    await (await import('node:fs/promises')).mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/a.ts'), 'content');
    const result = await runCommandPlan({
      root, goal: 'g', spec, ownerRef: 'flow', requestId: 'r1', gate: gate().port,
      delegation: { async delegate() { return { status: 'succeeded', cleanup: 'confirmed', answers: {} }; } },
    });
    assert.equal(result.status, 'partial');
    assert.match(result.reasons.join('\n'), /required question q1/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
