import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProgressiveContext } from '../../src/performance/context.ts';

const events = Array.from({ length: 1000 }, (_, index) => ({
  seq: index + 1, kind: 'event', summary: `summary ${index + 1}`, detail: `detail ${index + 1} `.repeat(20),
}));

test('[H5-03] progressive context keeps recent summary within byte budget', () => {
  const context = buildProgressiveContext({ events, maxBytes: 4096 });
  assert.ok(context.bytes <= 4096);
  assert.equal(context.omitted, 980);
  assert.deepEqual(context.includedSeqs, Array.from({ length: 20 }, (_, index) => 981 + index));
  assert.equal(context.expandedSeqs.length, 0);
  assert.equal(context.lines[0]?.includes('earlier events omitted'), true);
  assert.equal(context.lines.some((line) => line.includes('detail ')), false);
});

test('[H5-03] detail expansion is explicit and budget-bound', () => {
  const context = buildProgressiveContext({ events, maxBytes: 400, recentCount: 3, expandSeqs: [1000, 999, 1] });
  assert.ok(context.bytes <= 400);
  assert.deepEqual(context.expandedSeqs, [1000, 999].filter((seq) => context.expandedSeqs.includes(seq)));
  assert.equal(context.lines.some((line) => line.includes('#1000')), true);
  assert.equal(context.lines.some((line) => line.includes('#1 ')), false);
  assert.ok(context.truncatedDetails.length > 0);
  assert.match(context.digest, /^[0-9a-f]{64}$/u);
  assert.deepEqual(buildProgressiveContext({ events, maxBytes: 400, recentCount: 3, expandSeqs: [1000, 999] }).digest, context.digest);
});

test('[H5-03] invalid budget fails closed', () => {
  assert.throws(() => buildProgressiveContext({ events, maxBytes: 0 }), /CONTEXT_BUDGET_INVALID/);
});
