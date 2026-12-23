import assert from 'node:assert/strict';
import test from 'node:test';
import { leftoverClaimReason } from '../../src/execution/claim-guard.ts';

test('[H7-05] active claims block SDD finalization', () => {
  assert.equal(leftoverClaimReason([{ claimRef: 'c1', state: 'released' }]), undefined);
  assert.equal(leftoverClaimReason([{ claimRef: 'c1', state: 'active' }, { claimRef: 'c2', state: 'active' }]), 'WORKSPACE_CLAIM_LEFTOVER:c1,c2');
});
