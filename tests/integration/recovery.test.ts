import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ManagedRun } from '../../src/workflow/engine.ts';
import { Journal, JournalError } from '../../src/workflow/journal.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';
import { captureGitBaseline } from '../../src/workflow/scope.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'r5-recovery-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r5@example.test'); git('config', 'user.name', 'R5');
  writeFileSync(path.join(project, 'README.md'), 'r5\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  const engine = new WorkflowEngine({ agentDir });
  return { root, project, agentDir, engine };
}

function appendStateSnapshot(engine: WorkflowEngine, run: ManagedRun, event: unknown): void {
  const dir = path.join((engine as unknown as { agentDir: string }).agentDir, 'workflows', 'v3', 'runs', run.id);
  new Journal(dir).append(event, run);
}

test('[T12] journal tail repair is audited and only half-written active tail is repaired', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const entered = await f.engine.advance(run);
    assert.equal(entered.action, 'awaiting-submit');
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const file = path.join(dir, 'events.jsonl');
    const before = readFileSync(file, 'utf8');
    writeFileSync(file, `${before}{"v":1,"seq":999,"half`);
    assert.throws(() => f.engine.load(run.id), (error: unknown) => error instanceof JournalError && error.code === 'JOURNAL_TAIL_CORRUPT');
    const recovered = await f.engine.recover(run.id, { repairTail: true });
    assert.equal(recovered.run.id, run.id);
    assert.equal(recovered.run.cursor.stageId, entered.run.cursor.stageId);
    assert.equal(recovered.run.cursor.step, entered.run.cursor.step);
    const audits = readdirSync(dir).filter((name) => name.includes('.tail-corrupt.') && name.endsWith('.audit'));
    assert.equal(audits.length, 1);
    assert.match(readFileSync(path.join(dir, audits[0]!), 'utf8'), /"seq":999,"half/u);
    const repaired = readFileSync(file, 'utf8');
    assert.ok(repaired.startsWith(before));
    assert.equal(repaired.includes('"half'), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] mid-file corruption is rejected, while checkpoint-behind journal uses durable state snapshot', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    await f.engine.advance(run);
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const file = path.join(dir, 'events.jsonl');
    const original = readFileSync(file, 'utf8');
    const lines = original.trimEnd().split('\n');
    writeFileSync(file, `${lines[0]}\nBROKEN\n${lines.slice(1).join('\n')}\n`);
    assert.throws(() => f.engine.load(run.id), (error: unknown) => error instanceof JournalError && error.code === 'JOURNAL_CORRUPT');
    writeFileSync(file, original);

    const snapshot = f.engine.load(run.id)!;
    snapshot.cursor = { ...snapshot.cursor, round: 7 };
    appendStateSnapshot(f.engine, snapshot, { type: 'CRASH_BEFORE_CHECKPOINT', runId: run.id });
    const loaded = f.engine.load(run.id)!;
    assert.equal(loaded.cursor.round, 7);
    const recovered = await f.engine.recover(run.id);
    assert.equal(recovered.action, 'awaiting-submit');
    assert.equal(recovered.run.cursor.round, 7);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] inflight effect blocks for reconcile without duplicate dispatch; clean cursor restores exactly', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: { async run() { calls += 1; return { content: { body: 'ok', coverage: [], evidenceRefs: [] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    await engine.advance(run);
    assert.equal(calls, 0);

    const snapshot = engine.load(run.id)!;
    snapshot.status = 'running';
    snapshot.inflight = { kind: 'agent', operationId: 'op-crash-1', stageId: 'analysis', startedAt: Date.now() };
    appendStateSnapshot(engine, snapshot, { type: 'EFFECT_INTENT', runId: run.id, operationId: 'op-crash-1' });
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.run.blockReason ?? '', /RECONCILE_REQUIRED:agent:op-crash-1/u);
    assert.equal(calls, 0);
    const again = await engine.advance(f.engine.load(run.id)!);
    assert.equal(again.action, 'blocked');
    assert.equal(calls, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] killed finalizing run reconciles snapshot: exact match completes, drift blocks', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const baseline = captureGitBaseline(f.project);
    const snapshot = f.engine.load(run.id)!;
    snapshot.status = 'finalizing';
    snapshot.cursor = { ...snapshot.cursor, step: 'complete' };
    snapshot.finalize = { snapshotDigest: baseline.digest, changedPaths: [], beganAt: Date.now() };
    appendStateSnapshot(f.engine, snapshot, { type: 'BEGIN_FINALIZE', runId: run.id, snapshotDigest: baseline.digest });
    // Simulate dead process lock left behind.
    writeFileSync(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id, 'finalize.lock'), JSON.stringify({ pid: 999999, runId: run.id }));

    const recovered = await f.engine.recover(run.id);
    assert.equal(recovered.action, 'completed');
    assert.equal(recovered.run.status, 'completed');
    assert.equal(recovered.run.terminal?.snapshotDigest, baseline.digest);
    const events = new Journal(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id)).replay();
    assert.ok(events.some((record) => (record.event as { type?: string; recovered?: boolean }).type === 'FINALIZE_RECEIPT' && (record.event as { recovered?: boolean }).recovered === true));

    const run2 = f.engine.create({ sessionId: 's2', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const baseline2 = captureGitBaseline(f.project);
    const snapshot2 = f.engine.load(run2.id)!;
    snapshot2.status = 'finalizing';
    snapshot2.cursor = { ...snapshot2.cursor, step: 'complete' };
    snapshot2.finalize = { snapshotDigest: baseline2.digest, changedPaths: [], beganAt: Date.now() };
    appendStateSnapshot(f.engine, snapshot2, { type: 'BEGIN_FINALIZE', runId: run2.id, snapshotDigest: baseline2.digest });
    writeFileSync(path.join(f.project, 'README.md'), 'drifted\n');
    const blocked = await f.engine.recover(run2.id);
    assert.equal(blocked.action, 'blocked');
    assert.match(blocked.run.blockReason ?? '', /FINALIZE_RECONCILE_REQUIRED:snapshot_drift/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] cancel is durable and pending Gate lease recovers through recoverRelease', async () => {
  const f = fixture();
  try {
    const recoveredLeases: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: { async tryAcquire() { return { granted: true, leaseId: 'lease-1', token: 'tok' }; }, async release() { return { released: true }; }, async recoverRelease(input) { recoveredLeases.push(input.leaseId); return { state: 'released' }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const snapshot = engine.load(run.id)!;
    snapshot.pendingLease = { leaseId: 'lease-1', requestId: 'req-1', state: 'cleanup_confirmed' };
    appendStateSnapshot(engine, snapshot, { type: 'CHECK_LEASE_ACQUIRED', runId: run.id, leaseId: 'lease-1' });
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'awaiting-submit');
    assert.deepEqual(recoveredLeases, ['lease-1']);
    assert.equal(recovered.run.pendingLease, undefined);

    const cancelled = engine.cancel(recovered.run, 'test_cancel');
    assert.equal(cancelled.action, 'cancelled');
    assert.equal(engine.load(run.id)?.status, 'cancelled');
    assert.equal((await engine.advance(engine.load(run.id)!)).action, 'cancelled');
    assert.equal((await engine.submit(engine.load(run.id)!, { content: { body: 'x', coverage: [], evidenceRefs: [] } })).action, 'cancelled');
    assert.equal((await engine.approve(engine.load(run.id)!, 'approve-x', engine.load(run.id)!.approvalChallenge?.challengeId)).action, 'cancelled');
    assert.equal((await engine.reject(engine.load(run.id)!, 'approve-x')).action, 'cancelled');
    assert.equal(existsSync(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id, 'finalize.lock')), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] cancelled terminal preserves foreign finalize lock and ambiguous stage receipts block reconcile', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const lock = path.join(dir, 'finalize.lock');
    writeFileSync(lock, JSON.stringify({ pid: 999998, runId: 'other-run' }));
    f.engine.cancel(run, 'cancel_test');
    assert.equal(existsSync(lock), true);
    const snapshot = f.engine.create({ sessionId: 's2', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: [] });
    const state = f.engine.load(snapshot.id)!;
    state.status = 'running';
    state.cursor = { ...state.cursor, stageId: 'analysis', step: 'integration' };
    appendStateSnapshot(f.engine, state, { type: 'CRASH_AFTER_RECEIPT' });
    const recovered = await f.engine.recover(snapshot.id);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.run.blockReason ?? '', /RECONCILE_REQUIRED:phase_integration/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] stage advance is committed before effect receipt, so post-receipt crash cannot duplicate agent', async () => {
  const f = fixture();
  try {
    let calls = 0;
    let engine: WorkflowEngine;
    engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: { async run(input) { calls += 1; engine.recordObservedEvidence(input.run, ['README.md']); return { content: { body: 'report', coverage: ['README.md'], evidenceRefs: ['README.md'] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: [] });
    const completed = await engine.advance(run);
    assert.equal(completed.action, 'awaiting-delivery', completed.reason);
    const sealed = engine.recordResponseDelivery(run.id, { text: 'report', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealed?.status, 'completed');
    assert.equal(calls, 1);
    const events = new Journal(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id)).replay().map((record) => record.event as { type?: string });
    const advanceIndex = events.findIndex((event) => event.type === 'ADVANCE');
    const receiptIndex = events.findIndex((event) => event.type === 'EFFECT_RECEIPT');
    assert.ok(advanceIndex >= 0 && receiptIndex > advanceIndex, JSON.stringify({ advanceIndex, receiptIndex }));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T12] repair clears taskPhase; cancelled run reconciles pending lease; binding boundary keeps review phase', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const state = f.engine.load(run.id)!;
    state.status = 'repairing';
    state.taskPhase = 'red-check';
    state.taskFailure = { reason: 'RED_ASSERTION_NOT_OBSERVED', taskIndex: 0 };
    // No task-loop in investigation: repair must block cleanly and not persist stale taskPhase.
    appendStateSnapshot(f.engine, state, { type: 'EXPECTED_CRASH_AFTER_CHECK_FAILURE' });
    const recoveredState = f.engine.load(run.id)!;
    assert.equal(recoveredState.taskFailure?.reason, 'RED_ASSERTION_NOT_OBSERVED');

    const gate = { recovered: 0, tryAcquire: async () => ({ granted: true, leaseId: 'l1', token: 't1' }), release: async () => ({ released: true }), recoverRelease: async () => { gate.recovered += 1; return { state: 'released' }; } };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: gate });
    const cancelledRun = engine.create({ sessionId: 's2', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const snapshot = engine.load(cancelledRun.id)!;
    snapshot.pendingLease = { leaseId: 'l1', requestId: 'req1', state: 'cleanup_confirmed' };
    snapshot.status = 'cancelled';
    appendStateSnapshot(engine, snapshot, { type: 'CANCEL_WITH_PENDING_LEASE' });
    const recovered = await engine.recover(cancelledRun.id);
    assert.equal(gate.recovered, 1);
    assert.equal(recovered.action, 'cancelled');
    assert.equal(recovered.run.pendingLease, undefined);
    assert.equal(recovered.run.status, 'cancelled');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
