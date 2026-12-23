import assert from 'node:assert/strict';
import test from 'node:test';
import { ReadOnlyDrafts } from '../../src/execution/readonly-artifacts.ts';

const sourceDigest = 'a'.repeat(64);

test('[H4-02] simple drafts are read-only artifacts without Git writes', () => {
  const drafts = new ReadOnlyDrafts();
  const { artifact } = drafts.submit({ id: 'd1', kind: 'writing', risk: 'simple', author: 'main', content: 'draft', sourceDigest });
  assert.equal(drafts.status(artifact.id).state, 'draft');
  assert.equal(drafts.submit({ id: 'd1', kind: 'writing', risk: 'simple', author: 'main', content: 'draft', sourceDigest }).replay, true);
  assert.throws(() => drafts.submit({ id: 'd1', kind: 'writing', risk: 'simple', author: 'main', content: 'changed', sourceDigest }), /CONFLICT/);
});

test('[H4-02] complex drafts require independent review before approval', () => {
  const drafts = new ReadOnlyDrafts();
  const { artifact } = drafts.submit({ id: 'spec', kind: 'spec', risk: 'complex', author: 'main', content: 'spec', sourceDigest });
  assert.throws(() => drafts.review({ artifactId: 'spec', artifactDigest: artifact.digest, reviewer: 'main', verdict: 'pass' }), /NOT_INDEPENDENT/);
  assert.throws(() => drafts.approve({ artifactId: 'spec', artifactDigest: artifact.digest, approver: 'user' }), /REQUIRES_REVIEW/);
  assert.throws(() => drafts.review({ artifactId: 'spec', artifactDigest: 'b'.repeat(64), reviewer: 'reviewer', verdict: 'pass' }), /DIGEST_MISMATCH/);
  const primary = drafts.review({ artifactId: 'spec', artifactDigest: artifact.digest, reviewer: 'primary', verdict: 'pass' });
  assert.equal(primary.status.state, 'draft');
  assert.ok(primary.status.reasons.includes('DUAL_PASS_REVIEW_REQUIRED'));
  const reviewed = drafts.review({ artifactId: 'spec', artifactDigest: artifact.digest, reviewer: 'reviewer', verdict: 'pass' });
  assert.equal(reviewed.status.state, 'reviewed');
  const approved = drafts.approve({ artifactId: 'spec', artifactDigest: artifact.digest, approver: 'user' });
  assert.equal(approved.status.state, 'approved');
  assert.equal(drafts.approve({ artifactId: 'spec', artifactDigest: artifact.digest, approver: 'user' }).replay, true);
});

test('[H4-02] failed review blocks and orphan/failed draft states are explicit', () => {
  const drafts = new ReadOnlyDrafts();
  const { artifact } = drafts.submit({ id: 'plan', kind: 'plan', risk: 'complex', author: 'main', content: 'plan', sourceDigest });
  const failed = drafts.review({ artifactId: 'plan', artifactDigest: artifact.digest, reviewer: 'reviewer', verdict: 'fail' });
  assert.equal(failed.status.state, 'blocked');
  assert.ok(failed.status.reasons.includes('DRAFT_REVIEW_FAILED'));
  assert.throws(() => drafts.status('missing'), /NOT_FOUND/);
});
