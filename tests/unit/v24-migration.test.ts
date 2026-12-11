import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectV24Migration } from '../../src/migration/v24.ts';

function setup() {
  const agentDir = mkdtempSync(path.join(tmpdir(), 'v24-migration-'));
  mkdirSync(path.join(agentDir, 'workflows/v2/runs/run-1'), { recursive: true });
  writeFileSync(path.join(agentDir, 'workflows/v2/runs/run-1/state.json'), JSON.stringify({ state: { status: 'ready' } }));
  mkdirSync(path.join(agentDir, 'workflows/v2/sessions'), { recursive: true });
  writeFileSync(path.join(agentDir, 'workflows/v2/sessions/s1.json'), JSON.stringify({ selection: { kind: 'pinned', workflowId: 'gone' }, executionConstraint: 'plan' }));
  mkdirSync(path.join(agentDir, 'extensions'), { recursive: true });
  writeFileSync(path.join(agentDir, 'extensions/workflow-projection.ts'), 'legacy');
  mkdirSync(path.join(agentDir, 'subagents/runtime-v2/owners'), { recursive: true });
  writeFileSync(path.join(agentDir, 'subagents/runtime-v2/owners/o.json'), JSON.stringify({ ownerRef: 'o', state: 'active' }));
  return { agentDir, cleanup: () => rmSync(agentDir, { recursive: true, force: true }) };
}

test('[H6-05] v2.4 inventory detects blockers/stale pin/listener without writing', () => {
  const env = setup();
  try {
    mkdirSync(path.join(env.agentDir, 'workflows/v2/runs/run-paused'), { recursive: true });
    writeFileSync(path.join(env.agentDir, 'workflows/v2/runs/run-paused/state.json'), JSON.stringify({ state: { status: 'paused' } }));
    const inspection = inspectV24Migration({ agentDir: env.agentDir, settings: { workflow: {}, playbook: 'old' }, catalogIds: ['feature'] });
    assert.equal(inspection.canUpgrade, false);
    assert.ok(inspection.activeRuns.includes('run-1:ready'));
    assert.ok(inspection.activeRuns.includes('run-paused:paused'));
    assert.ok(inspection.activeOwners.includes('o'));
    assert.deepEqual(inspection.legacyKeys, ['workflow', 'playbook']);
    assert.deepEqual(inspection.legacyListeners, ['workflow-projection.ts']);
    assert.equal(inspection.stalePins[0]?.workflowId, 'gone');
    assert.ok(inspection.actions.includes('DROP_STALE_PIN:s1.json:gone'));
    assert.ok(inspection.actions.includes('KEEP_PLAN_PREFERENCE:s1.json'));
  } finally {
    env.cleanup();
  }
});

test('[H6-05] clean v2.4 state is a no-op upgrade', () => {
  const env = setup();
  try {
    rmSync(path.join(env.agentDir, 'workflows/v2/runs/run-1'), { recursive: true });
    rmSync(path.join(env.agentDir, 'extensions/workflow-projection.ts'));
    writeFileSync(path.join(env.agentDir, 'subagents/runtime-v2/owners/o.json'), JSON.stringify({ ownerRef: 'o', state: 'closed' }));
    const inspection = inspectV24Migration({ agentDir: env.agentDir, settings: {}, catalogIds: ['feature'] });
    assert.equal(inspection.canUpgrade, true);
    assert.equal(inspection.noop, false, 'stale pin remains an action');
    assert.equal(inspection.actions.length, 2);
  } finally {
    env.cleanup();
  }
});
