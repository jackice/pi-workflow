import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDeliveryReport, finalizeDelivery } from '../../src/execution/delivery.ts';

const digest = (letter: string) => letter.repeat(64);
const input = () => ({
  runId: 'run-1',
  workspace: { workspaceId: 'ws-1', generation: 1, root: '/tmp/ws', baseOid: 'a'.repeat(40), headOid: 'b'.repeat(40) },
  tasks: ['t1'], checksDigest: digest('c'), reviewDigest: digest('d'),
  snapshot: { ref: 'snap-1', digest: digest('e') }, changedPaths: ['calc.js'], retained: true,
});

test('[H3-04] delivery report binds tasks, checks, review, workspace and snapshot', () => {
  const report = buildDeliveryReport(input());
  assert.equal(report.schema, 'delivery-report@1');
  assert.match(report.digest, /^[0-9a-f]{64}$/u);
  assert.throws(() => buildDeliveryReport({ ...input(), tasks: [] }), /TASKS_MISSING/);
  assert.throws(() => buildDeliveryReport({ ...input(), snapshot: { ref: '', digest: 'x' } }), /SNAPSHOT_INVALID/);
});

test('[H3-04] finalize retains only after report freeze and fails closed on unknown close', async () => {
  let calls = 0;
  const ok = await finalizeDelivery({ report: input(), retain: { async retain() { calls += 1; return { state: 'closed' as const }; } } });
  assert.equal(ok.retained, true);
  assert.equal(calls, 1);
  const unknown = await finalizeDelivery({ report: input(), retain: { async retain() { return { state: 'unknown' as const }; } } });
  assert.equal(unknown.retained, false);
});
