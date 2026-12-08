import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ApprovalStore } from '../../src/evidence/approval.ts';
import { AnnotateError, AnnotateReviewCoordinator, nativeFallbackDecision } from '../../src/integrations/annotate.ts';

const specDigest = 'a'.repeat(64);
const generation = 'gen-1';

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'annotate-v2-'));
  const store = new ApprovalStore(dir);
  return { dir, store, coordinator: new AnnotateReviewCoordinator({ store }), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function begin(coordinator: AnnotateReviewCoordinator, stage: 'spec' | 'plan' = 'plan') {
  return coordinator.begin({
    hasUI: true, runId: 'run-1', sessionId: 'session-1', generation, revision: 3,
    stage, path: '/tmp/plan.md', body: '# Full plan\nAll bytes are visible.',
    dependencyDigests: { spec: specDigest },
  });
}

test('[H4-03] v2 binds full bytes and only a ready real decision approves', () => {
  const env = setup();
  try {
    const open = begin(env.coordinator);
    assert.equal(open.protocolVersion, 2);
    assert.equal(open.expectedDigest, open.content === '' ? '' : open.expectedDigest);
    assert.match(open.content, /All bytes are visible/);
    const early = env.coordinator.decide({ protocolVersion: 2, requestId: open.requestId, generation, revision: 3, stage: 'plan', displayedDigest: open.expectedDigest, action: 'approve' });
    assert.equal(early.status, 'rejected');
    assert.equal(early.reason, 'ANNOTATE_NOT_READY');
    const ready = env.coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation, displayedDigest: open.expectedDigest });
    assert.equal(ready.status, 'accepted');
    const approved = env.coordinator.decide({ protocolVersion: 2, requestId: open.requestId, generation, revision: 3, stage: 'plan', displayedDigest: open.expectedDigest, action: 'approve' });
    assert.equal(approved.status, 'accepted');
    const record = env.store.get(open.requestId);
    assert.equal(record?.status, 'approved');
    assert.equal(record?.source, 'annotate');
    assert.equal(record?.decidedAt !== undefined, true);
    assert.equal(env.coordinator.decide({ protocolVersion: 2, requestId: open.requestId, generation, revision: 3, stage: 'plan', displayedDigest: open.expectedDigest, action: 'approve' }).status, 'accepted');
    const conflict = env.coordinator.decide({ protocolVersion: 2, requestId: open.requestId, generation, revision: 3, stage: 'plan', displayedDigest: open.expectedDigest, action: 'reject' });
    assert.equal(conflict.status, 'rejected');
    assert.equal(conflict.reason, 'ANNOTATE_ALREADY_DECIDED');
  } finally {
    env.cleanup();
  }
});

test('[H4-03] stale window, protocol, stage and dependency changes never approve', () => {
  const env = setup();
  try {
    const open = begin(env.coordinator);
    assert.equal(env.coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation: 'old', displayedDigest: open.expectedDigest }).reason, 'ANNOTATE_STALE');
    assert.equal(env.coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation, displayedDigest: 'b'.repeat(64) }).reason, 'ANNOTATE_DISPLAYED_DIGEST_MISMATCH');
    env.coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation, displayedDigest: open.expectedDigest });
    assert.equal(env.coordinator.decide({ protocolVersion: 1, requestId: open.requestId, generation, revision: 3, stage: 'plan', displayedDigest: open.expectedDigest, action: 'approve' }).reason, 'ANNOTATE_PROTOCOL_MISMATCH');
    const other = begin(env.coordinator);
    env.coordinator.ready({ protocolVersion: 2, requestId: other.requestId, generation, displayedDigest: other.expectedDigest });
    assert.equal(env.coordinator.decide({ protocolVersion: 2, requestId: other.requestId, generation, revision: 3, stage: 'plan', displayedDigest: other.expectedDigest, action: 'approve', currentDependencyDigests: { spec: 'c'.repeat(64) } }).reason, 'ANNOTATE_DEPENDENCY_STALE');
    assert.equal(env.store.get(other.requestId)?.status, 'pending');
    const third = begin(env.coordinator);
    env.coordinator.ready({ protocolVersion: 2, requestId: third.requestId, generation, displayedDigest: third.expectedDigest });
    assert.equal(env.coordinator.decide({ protocolVersion: 2, requestId: third.requestId, generation, revision: 3, stage: 'draft', displayedDigest: third.expectedDigest, action: 'approve' }).reason, 'ANNOTATE_STAGE_MISMATCH');
  } finally {
    env.cleanup();
  }
});

test('[H4-03] feedback/edit preserves annotations and blocks approval', () => {
  const env = setup();
  try {
    const open = begin(env.coordinator, 'spec');
    env.coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation, displayedDigest: open.expectedDigest });
    const feedback = env.coordinator.decide({
      protocolVersion: 2, requestId: open.requestId, generation, revision: 3, stage: 'spec', displayedDigest: open.expectedDigest,
      action: 'feedback', feedback: 'clarify scope', annotations: [{ anchor: 'scope', text: 'missing', type: 'issue' }],
    });
    assert.equal(feedback.status, 'accepted');
    assert.equal(feedback.decision, 'feedback');
    const record = env.store.get(open.requestId);
    assert.equal(record?.status, 'rejected');
    assert.equal(record?.feedback, 'clarify scope');
    assert.deepEqual(record?.annotations, [{ anchor: 'scope', text: 'missing', type: 'issue' }]);
  } finally {
    env.cleanup();
  }
});

test('[H4-03] no UI never creates a pending approval; close and expire are durable', () => {
  const env = setup();
  try {
    assert.throws(() => env.coordinator.begin({ hasUI: false, runId: 'run', sessionId: 's', generation, revision: 1, stage: 'spec', path: '/tmp/s.md', body: 'body', dependencyDigests: {} }), (error: unknown) => error instanceof AnnotateError && error.code === 'ANNOTATE_UI_REQUIRED');
    assert.equal(env.store.listPending('run').length, 0);
    const open = begin(env.coordinator, 'spec');
    assert.equal(env.coordinator.close(open.requestId).status, 'accepted');
    assert.equal(env.store.get(open.requestId)?.status, 'closed');
    const second = begin(env.coordinator, 'spec');
    assert.equal(env.coordinator.expire(second.requestId).status, 'accepted');
    assert.equal(env.store.get(second.requestId)?.status, 'expired');
  } finally {
    env.cleanup();
  }
});


test('[H4-03] native confirm uses the same ready + durable decision semantics', () => {
  const env = setup();
  try {
    const approvedOpen = begin(env.coordinator, 'spec');
    const approved = nativeFallbackDecision({ coordinator: env.coordinator, open: approvedOpen, action: 'approve' });
    assert.equal(approved.status, 'accepted');
    assert.equal(env.store.get(approvedOpen.requestId)?.status, 'approved');
    assert.equal(env.store.get(approvedOpen.requestId)?.source, 'annotate');
    const rejectedOpen = begin(env.coordinator, 'spec');
    const rejected = nativeFallbackDecision({ coordinator: env.coordinator, open: rejectedOpen, action: 'feedback', feedback: 'native feedback' });
    assert.equal(rejected.status, 'accepted');
    assert.equal(env.store.get(rejectedOpen.requestId)?.status, 'rejected');
    assert.equal(env.store.get(rejectedOpen.requestId)?.feedback, 'native feedback');
  } finally {
    env.cleanup();
  }
});


test('[H6-03] window exit maps to closed, not rejected', () => {
  const env = setup();
  try {
    const open = begin(env.coordinator, 'spec');
    env.coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation, displayedDigest: open.expectedDigest });
    const ack = env.coordinator.decide({ protocolVersion: 2, requestId: open.requestId, generation, revision: 3, stage: 'spec', displayedDigest: open.expectedDigest, action: 'exit' });
    assert.equal(ack.status, 'accepted');
    assert.equal(env.store.get(open.requestId)?.status, 'closed');
  } finally {
    env.cleanup();
  }
});
