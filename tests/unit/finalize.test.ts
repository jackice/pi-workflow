import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { finalizeManaged } from '../../src/execution/finalize.ts';

const digest = (letter: string) => letter.repeat(64);
const report = () => ({
  runId: 'run-1', workspace: { workspaceId: 'ws-1', generation: 1, root: '/tmp/ws', baseOid: 'a'.repeat(40), headOid: 'b'.repeat(40) },
  tasks: ['t1'], checksDigest: digest('c'), reviewDigest: digest('d'), snapshot: { ref: 'snap', digest: digest('e') }, changedPaths: ['calc.js'], retained: true,
});

test('[H3-04] finalize retains workspace, closes owner and replays without duplicate effects', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'finalize-'));
  try {
    let retained = 0; let owners = 0;
    const ports = { async retainWorkspace() { retained += 1; return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; }, async closeOwner() { owners += 1; return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; } };
    const first = await finalizeManaged({ runDir: dir, report: report(), ports });
    const second = await finalizeManaged({ runDir: dir, report: report(), ports });
    assert.equal(first.retained, true);
    assert.deepEqual(second.report, first.report);
    assert.equal(retained, 1);
    assert.equal(owners, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('[H7-07] forged or stale finalize receipt is rejected without side effects', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'finalize-forged-'));
  try {
    const forged = { version: 1, report: { version: 1, schema: 'delivery-report@1', digest: '0'.repeat(64), runId: 'run-1', tasks: ['t1'], checksDigest: digest('c'), reviewDigest: digest('d'), snapshot: { ref: 'snap', digest: digest('e') }, changedPaths: ['calc.js'], retained: true }, retained: true, ownerClosed: true };
    writeFileSync(path.join(dir, 'delivery-receipt.json'), `${JSON.stringify(forged)}\n`);
    let retained = 0; let owners = 0;
    await assert.rejects(finalizeManaged({ runDir: dir, report: report(), ports: { async retainWorkspace() { retained += 1; return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; }, async closeOwner() { owners += 1; return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; } } }), /FINALIZE_RECEIPT_MISMATCH/u);
    assert.equal(retained, 0);
    assert.equal(owners, 0);
    assert.equal(readFileSync(path.join(dir, 'delivery-receipt.json'), 'utf8'), `${JSON.stringify(forged)}\n`);
    writeFileSync(path.join(dir, 'delivery-receipt.json'), '{bad');
    await assert.rejects(finalizeManaged({ runDir: dir, report: report(), ports: { async retainWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; }, async closeOwner() { return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; } } }), /FINALIZE_RECEIPT_INVALID/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('[H3-04] unknown retain does not close owner or persist success receipt', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'finalize-unknown-'));
  try {
    let owners = 0;
    const result = await finalizeManaged({ runDir: dir, report: report(), ports: { async retainWorkspace() { return { state: 'unknown' as const }; }, async closeOwner() { owners += 1; return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; } } });
    assert.equal(result.retained, false);
    assert.equal(result.ownerClosed, false);
    assert.equal(owners, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
