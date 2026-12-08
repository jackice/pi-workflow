import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { doctor } from '../../src/doctor.ts';
import { startRun, LEGAL_TRANSITIONS, type Status } from '../../src/core/reducer.ts';
import { WorkflowStore } from '../../src/storage/store.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';

const start = () => startRun({
  id: 'run-1', sessionId: 's1', goal: 'g', mode: 'coding', risk: 'standard', playbook: gamePlaybook,
}).run;

test('[H2-01] store journals transitions and restores from checkpoint', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'store-'));
  try {
    const store = new WorkflowStore(dir);
    store.start(start());
    const dispatched = store.apply({ type: 'DISPATCH', operationId: 'op-1', members: 1, requested: 1 });
    assert.equal(dispatched.run.status, 'waiting_subagent');
    assert.equal(dispatched.effects.length, 1);
    const reborn = new WorkflowStore(dir).load();
    assert.equal(reborn?.status, 'waiting_subagent');
    assert.equal(reborn?.budget.reserved, 1);
    assert.equal(JSON.parse((await readFile(path.join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').at(-1) as string).seq, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-01] doctor is read-only and reports corrupt journals', async () => {
  const agentDir = await mkdtemp(path.join(tmpdir(), 'doctor-'));
  try {
    const runDir = path.join(agentDir, 'workflows', 'v2', 'runs', 'run-1');
    const missing = doctor({ agentDir, runId: 'run-1' });
    assert.equal(missing.ok, false);
    const store = new WorkflowStore(runDir);
    store.start(start());
    const healthy = doctor({ agentDir, runId: 'run-1' });
    assert.equal(healthy.ok, true);
    assert.equal(healthy.records, 1);
    await writeFile(path.join(runDir, 'events.jsonl'), `${(await readFile(path.join(runDir, 'events.jsonl'), 'utf8')).trimEnd()}\n{"v":1,"seq":2`);
    const corrupt = doctor({ agentDir, runId: 'run-1' });
    assert.equal(corrupt.ok, false);
    assert.match(corrupt.issues.join('\n'), /JOURNAL_TAIL_CORRUPT/);
  } finally {
    await rm(agentDir, { recursive: true, force: true });
  }
});

test('[H2-01] transition matrix covers every status and terminal states are closed', () => {
  const statuses: Status[] = ['ready', 'running', 'waiting_approval', 'waiting_subagent', 'verifying', 'paused', 'blocked', 'reconcile_required', 'interrupted', 'finalizing', 'completed', 'cancelled'];
  assert.deepEqual(Object.keys(LEGAL_TRANSITIONS).sort(), [...statuses].sort());
  assert.deepEqual(LEGAL_TRANSITIONS.completed, []);
  assert.deepEqual(LEGAL_TRANSITIONS.cancelled, []);
});
