import assert from 'node:assert/strict';
import test from 'node:test';
import { RepairLoop, RepairLoopError } from '../../src/execution/repair-loop.ts';

test('[H2-04] repair loop allows three rounds and blocks after two no-progress rounds', () => {
  const loop = new RepairLoop();
  assert.deepEqual(loop.next(), { action: 'repair', round: 1 });
  loop.record({ passed: false, improved: false });
  assert.deepEqual(loop.next(), { action: 'repair', round: 2 });
  loop.record({ passed: false, improved: false });
  assert.deepEqual(loop.next(), { action: 'blocked', reasons: ['NO_PROGRESS'] });
  assert.equal(loop.snapshot().attempts.length, 2);
});

test('[H2-04] improvements reset no-progress; exhaustion blocks at three rounds', () => {
  const loop = new RepairLoop();
  for (let round = 1; round <= 3; round += 1) {
    assert.deepEqual(loop.next(), { action: 'repair', round });
    loop.record({ passed: false, improved: true, evidenceRef: `r${round}` });
  }
  assert.deepEqual(loop.next(), { action: 'blocked', reasons: ['ROUNDS_EXHAUSTED'] });
});

test('[H2-04] explicit user extension adds bounded rounds with a new hypothesis', () => {
  const loop = new RepairLoop();
  for (let round = 1; round <= 3; round += 1) loop.record({ passed: false, improved: true });
  assert.equal(loop.next().action, 'blocked');
  loop.extend({ rounds: 2, hypothesis: 'instrument the boundary', evidenceRef: 'trace-1' });
  assert.deepEqual(loop.next(), { action: 'repair', round: 4 });
  loop.record({ passed: false, improved: true });
  assert.deepEqual(loop.next(), { action: 'repair', round: 5 });
  loop.record({ passed: false, improved: true });
  assert.deepEqual(loop.next(), { action: 'blocked', reasons: ['ROUNDS_EXHAUSTED'] });
  assert.throws(() => loop.extend({ rounds: 1, hypothesis: '', evidenceRef: 'x' }), (error: unknown) => error instanceof RepairLoopError && error.code === 'INVALID_EXTENSION');
});

test('[H2-04] extension is bounded and snapshot resumes without resetting progress', () => {
  const loop = new RepairLoop();
  loop.record({ passed: false, improved: false });
  loop.record({ passed: false, improved: false });
  loop.extend({ rounds: 3, hypothesis: 'new hypothesis', evidenceRef: 'e' });
  const resumed = new RepairLoop({ snapshot: loop.snapshot() });
  assert.deepEqual(resumed.next(), { action: 'repair', round: 3 });
  resumed.record({ passed: true, improved: true });
  assert.deepEqual(resumed.next(), { action: 'complete' });
  assert.throws(() => loop.extend({ rounds: 4, hypothesis: 'x', evidenceRef: 'e' }), RepairLoopError);
});
