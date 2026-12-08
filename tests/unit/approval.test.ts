import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ApprovalError, ApprovalStore, requestApprovalWithUI, type ApprovalInput } from '../../src/evidence/approval.ts';

const input = (overrides: Partial<ApprovalInput> = {}): ApprovalInput => ({
  kind: 'plan', runId: 'run-1', sessionId: 's1', generation: 1, revision: 3,
  targetDigest: 'a'.repeat(64), content: 'full plan body\n', dependencyDigests: { spec: 'b'.repeat(64) }, ...overrides,
});

test('[H2-04] approval binds full content bytes, revision and generation', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'approval-'));
  try {
    const store = new ApprovalStore(dir);
    const record = store.request(input());
    assert.equal(record.status, 'pending');
    assert.equal(record.displayedDigest, (await import('node:crypto')).createHash('sha256').update('full plan body\n').digest('hex'));
    assert.equal(store.get(record.requestId)?.content, 'full plan body\n');
    assert.throws(() => store.decide({ requestId: record.requestId, decision: 'approved', expected: { ...record, revision: 2 } }), (error: unknown) => error instanceof ApprovalError && error.code === 'APPROVAL_STALE');
    const approved = store.decide({ requestId: record.requestId, decision: 'approved', expected: record });
    assert.equal(approved.status, 'approved');
    assert.equal(store.decide({ requestId: record.requestId, decision: 'approved', expected: record }).status, 'approved');
    assert.throws(() => store.decide({ requestId: record.requestId, decision: 'rejected', expected: record }), (error: unknown) => error instanceof ApprovalError && error.code === 'APPROVAL_CONFLICT');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-04] approval UI is required and receives the full content', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'approval-ui-'));
  try {
    const store = new ApprovalStore(dir);
    await assert.rejects(requestApprovalWithUI({ store, request: input(), ui: undefined }), (error: unknown) => error instanceof ApprovalError && error.code === 'APPROVAL_UI_REQUIRED');
    let seen = '';
    const result = await requestApprovalWithUI({
      store,
      request: input(),
      ui: { async show(value) { seen = value.content; assert.equal(value.displayedDigest, (await import('node:crypto')).createHash('sha256').update(value.content).digest('hex')); return { decision: 'approve' }; } },
    });
    assert.equal(seen, 'full plan body\n');
    assert.equal(result.record.status, 'approved');
    assert.equal(store.listPending().length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-04] close and feedback never approve; expired windows stay rejected', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'approval-close-'));
  try {
    const store = new ApprovalStore(dir);
    const closed = await requestApprovalWithUI({ store, request: input(), ui: { async show() { return { decision: 'close' }; } } });
    assert.equal(closed.record.status, 'closed');
    const feedback = await requestApprovalWithUI({ store, request: input(), ui: { async show() { return { decision: 'feedback', text: 'tighten scope' }; } } });
    assert.equal(feedback.record.status, 'rejected');
    assert.equal(feedback.feedback, 'tighten scope');
    const pending = store.request(input());
    assert.equal(store.expire(pending.requestId).status, 'expired');
    assert.throws(() => store.decide({ requestId: pending.requestId, decision: 'approved', expected: pending }), (error: unknown) => error instanceof ApprovalError && error.code === 'APPROVAL_CONFLICT');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
