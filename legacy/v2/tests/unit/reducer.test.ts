import assert from 'node:assert/strict';
import test from 'node:test';
import { gamePlaybook } from '../../tests/fixtures/playbooks.ts';
import { InvalidTransitionError, reduce, startRun } from '../../src/core/reducer.ts';

const start = (overrides: { maxAgentAttempts?: number } = {}) => startRun({
  id: 'run-1',
  sessionId: 'session-1',
  goal: 'implement feature',
  mode: 'coding',
  risk: 'standard',
  playbook: gamePlaybook,
  ...overrides,
});

test('[H2-01] start freezes the playbook and enters the first stage', () => {
  const { run, effects } = start();
  assert.equal(run.status, 'ready');
  assert.equal(run.revision, 1);
  assert.equal(run.cursor.stageId, 'discover');
  assert.equal(run.playbookDigest.length, 64);
  assert.deepEqual(effects, []);
  assert.equal(run.maxAgentAttempts, 64);
});

test('[H2-01] dispatch produces one durable effect, reserves budget and is replay-safe', () => {
  const { run } = start();
  const dispatched = reduce(run, { type: 'DISPATCH', operationId: 'op-1', members: 2, requested: 2 });
  assert.equal(dispatched.run.status, 'waiting_subagent');
  assert.equal(dispatched.effects.length, 1);
  assert.equal(dispatched.effects[0]?.kind, 'delegate');
  assert.equal(dispatched.run.budget.reserved, 2);
  assert.equal(dispatched.run.intents.length, 1);

  const replay = reduce(dispatched.run, { type: 'DISPATCH', operationId: 'op-1', members: 2, requested: 2 });
  assert.deepEqual(replay.effects, [], 'same operation must not emit a second effect');
  assert.equal(replay.run.budget.reserved, 2);
});

test('[H2-01] binding a receipt moves reservation to admitted exactly once', () => {
  const { run } = start();
  const dispatched = reduce(run, { type: 'DISPATCH', operationId: 'op-1', members: 2, requested: 2 }).run;
  const bound = reduce(dispatched, {
    type: 'BIND_RECEIPT',
    operationId: 'op-1',
    requestDigest: 'a'.repeat(64),
    members: [{ index: 0, runId: 'r0', attemptId: 'a0' }, { index: 1, runId: 'r1', attemptId: 'a1' }],
  });
  assert.equal(bound.run.budget.reserved, 0);
  assert.equal(bound.run.budget.admitted, 2);
  assert.equal(bound.run.receipts.length, 1);
  const replay = reduce(bound.run, {
    type: 'BIND_RECEIPT',
    operationId: 'op-1',
    requestDigest: 'b'.repeat(64),
    members: [{ index: 0, runId: 'other', attemptId: 'other' }],
  });
  assert.equal(replay.run.budget.admitted, 2, 'receipt replay must not double-count');
  assert.deepEqual(replay.run.receipts[0], bound.run.receipts[0]);

  const settled = reduce(bound.run, { type: 'SETTLE', operationId: 'op-1' });
  assert.equal(settled.run.status, 'running');
  assert.equal(settled.run.intents[0]?.disposition, 'settled');
  assert.throws(() => reduce(bound.run, { type: 'BIND_RECEIPT', operationId: 'missing', requestDigest: 'c'.repeat(64), members: [] }), /no intent for missing/u);
});

test('[H2-01] pause, resume, cancel and terminal immutability follow the matrix', () => {
  const { run } = start();
  const paused = reduce(run, { type: 'PAUSE' }).run;
  assert.equal(paused.status, 'paused');
  const resumed = reduce(paused, { type: 'RESUME' }).run;
  assert.equal(resumed.status, 'running');
  const cancelled = reduce(resumed, { type: 'CANCEL' }).run;
  assert.equal(cancelled.status, 'cancelled');
  assert.throws(() => reduce(cancelled, { type: 'RESUME' }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'TERMINAL');
  assert.throws(() => reduce(cancelled, { type: 'PAUSE' }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'TERMINAL');
});

test('[H2-01] unknown transitions and stale revisions are rejected', () => {
  const { run } = start();
  assert.throws(() => reduce(run, { type: 'SETTLE', operationId: 'missing' }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'UNKNOWN_OPERATION');
  assert.throws(() => reduce(run, { type: 'PAUSE', expectedRevision: run.revision - 1 }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'STALE_REVISION');
});

test('[H2-01] budget exhaustion blocks dispatch without changing state', () => {
  const { run } = start({ maxAgentAttempts: 2 });
  const first = reduce(run, { type: 'DISPATCH', operationId: 'op-1', members: 2, requested: 2 }).run;
  assert.throws(() => reduce(first, { type: 'DISPATCH', operationId: 'op-2', members: 1, requested: 1 }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'BUDGET_EXHAUSTED');
  const increased = reduce(first, { type: 'BUDGET_INCREASE', amount: 2 }).run;
  assert.equal(increased.maxAgentAttempts, 4);
  const second = reduce(increased, { type: 'DISPATCH', operationId: 'op-2', members: 1, requested: 1 });
  assert.equal(second.run.budget.reserved, 3);
});

test('[H2-02] handoff requests are durable, idempotent and consumed once', () => {
  const { run } = start();
  const requested = reduce(run, { type: 'REQUEST_HANDOFF', requestId: 'h-1', stageId: 'verify', step: 'enter' });
  assert.equal(requested.run.pendingHandoff?.requestId, 'h-1');
  assert.deepEqual(reduce(requested.run, { type: 'REQUEST_HANDOFF', requestId: 'h-1', stageId: 'verify', step: 'enter' }).effects, []);
  assert.throws(() => reduce(requested.run, { type: 'REQUEST_HANDOFF', requestId: 'h-2', stageId: 'verify', step: 'enter' }), (error: unknown) => error instanceof InvalidTransitionError);
  const consumed = reduce(requested.run, { type: 'CONSUME_HANDOFF', requestId: 'h-1', stageId: 'verify', step: 'run' });
  assert.equal(consumed.run.cursor.stageId, 'verify');
  assert.equal(consumed.run.pendingHandoff, undefined);
  assert.throws(() => reduce(consumed.run, { type: 'CONSUME_HANDOFF', requestId: 'h-1', stageId: 'verify', step: 'run' }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'UNKNOWN_OPERATION');
});


test('[H6-03] SETTLE preserves paused state and paused runs reject handoff until resumed', () => {
  const base = startRun({ id: 'r1', sessionId: 's1', goal: 'g', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
  const delegated = reduce(base, { type: 'DISPATCH', operationId: 'op', members: 1, requested: 1 }).run;
  const paused = reduce(delegated, { type: 'PAUSE' }).run;
  const settled = reduce(paused, { type: 'SETTLE', operationId: 'op' }).run;
  assert.equal(settled.status, 'paused');
  assert.equal(settled.intents.find((intent) => intent.operationId === 'op')?.disposition, 'settled');
  assert.throws(() => reduce(settled, { type: 'REQUEST_HANDOFF', requestId: 'h1', stageId: 'implement', step: 'enter' }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'INVALID_TRANSITION');
  const resumed = reduce(settled, { type: 'RESUME' }).run;
  const handoff = reduce(resumed, { type: 'REQUEST_HANDOFF', requestId: 'h1', stageId: 'implement', step: 'enter' }).run;
  const consumed = reduce(handoff, { type: 'CONSUME_HANDOFF', requestId: 'h1', stageId: 'implement', step: 'queued' }).run;
  assert.equal(consumed.status, 'running');
  assert.equal(consumed.cursor.step, 'queued');
});

test('[R-SEC-02] paused run cannot consume handoff or complete', () => {
  const { run } = start();
  const handoff = reduce(run, { type: 'REQUEST_HANDOFF', requestId: 'h1', stageId: 'discover', step: 'enter' }).run;
  const paused = reduce(handoff, { type: 'PAUSE' }).run;
  assert.throws(() => reduce(paused, { type: 'CONSUME_HANDOFF', requestId: 'h1', stageId: 'discover', step: 'enter' }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'INVALID_TRANSITION');
  assert.throws(() => reduce(paused, { type: 'COMPLETE', evidenceIds: ['proof'], completionProof: { gates: { G3: 'pass', G4: 'pass', G5: 'pass' }, packageDigest: 'a'.repeat(64), tasks: [] } }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'INVALID_TRANSITION');
});

test('[H2-06] COMPLETE advances a non-terminal run to completed', () => {
  const { run } = start();
  const completed = reduce(run, { type: 'COMPLETE', evidenceIds: ['proof'], completionProof: { gates: { G3: 'pass', G4: 'pass', G5: 'pass' }, packageDigest: 'a'.repeat(64), tasks: [{ id: 't', title: 't', briefRef: 'b', briefDigest: 'a'.repeat(64), acceptance: [], dependencies: [], ownedPaths: [], checkIds: [], status: 'done', round: 1, evidenceIds: [] }] } }).run;
  assert.equal(completed.status, 'completed');
  assert.throws(() => reduce(completed, { type: 'COMPLETE', evidenceIds: ['proof'], completionProof: { gates: { G3: 'pass', G4: 'pass', G5: 'pass' }, packageDigest: 'a'.repeat(64), tasks: [{ id: 't', title: 't', briefRef: 'b', briefDigest: 'a'.repeat(64), acceptance: [], dependencies: [], ownedPaths: [], checkIds: [], status: 'done', round: 1, evidenceIds: [] }] } }), (error: unknown) => error instanceof InvalidTransitionError && error.code === 'TERMINAL');
});
