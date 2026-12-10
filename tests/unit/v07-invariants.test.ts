import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateGate } from '../../src/core/gates.ts';
import { startRun } from '../../src/core/reducer.ts';
import { PlaybookRegistry, validatePlaybook, type PlaybookDefinition } from '../../src/playbooks/schema.ts';
import { CHAT_DIRECT, validateDirect } from '../../src/registry/v2.ts';

const coding = (id: string, risk: PlaybookDefinition['risk']): PlaybookDefinition => ({
  version: 1, id, mode: 'coding', risk,
  stages: [
    { id: 'implement', kind: 'task-loop', strategy: 'inline' },
    { id: 'verify', kind: 'verify', scope: 'integration' },
    { id: 'review', kind: 'review', target: 'review-input' },
    { id: 'complete', kind: 'complete' },
  ],
});

test('[V07] Direct definitions cannot opt into writes', () => {
  assert.throws(() => validateDirect({ ...CHAT_DIRECT, readOnly: false } as never), /direct definitions must be read-only/u);
});

test('[V07] missing Complex variant and downgraded risk are rejected', () => {
  const missing = new PlaybookRegistry([coding('feature-simple', 'simple')]);
  assert.throws(() => missing.selectVariant({ mode: 'coding', playbook: 'feature', risk: 'complex' }), /playbook not found/u);
  const downgrade = new PlaybookRegistry([coding('feature-complex', 'complex')]);
  assert.throws(() => downgrade.select({ mode: 'coding', playbookId: 'feature-complex', risk: 'simple' }), /requires risk complex/u);
});

test('[V07] deleting review or substituting a report cannot satisfy code Gates', () => {
  const run = { ...startRun({ id: 'v07', sessionId: 's', goal: 'g', mode: 'coding', risk: 'standard', playbook: coding('feature-standard', 'standard') }).run, status: 'running' as const };
  const context = {
    run,
    scope: { revision: 1, digest: 's'.repeat(64), baseClean: true },
    plan: { standardPlanDigest: 'p'.repeat(64) },
    checks: [],
    snapshot: { ref: 'snap', digest: 'd'.repeat(64) },
    report: { snapshotRef: 'snap', snapshotDigest: 'd'.repeat(64) },
  };
  assert.equal(evaluateGate('G4', context).status, 'blocked');
  assert.equal(evaluateGate('G4', context).reasons.includes('REVIEW_MISSING'), true);
  const complexRun = { ...run, risk: 'complex' as const };
  assert.equal(evaluateGate('G5', { ...context, run: complexRun, review: { verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, fresh: true, reused: false, attempt: { runId: 'r', attemptId: 'a' }, packageDigest: 'x', schemaValid: true }, tasks: [], integration: undefined }).reasons.includes('FINAL_REVIEW_MISSING'), true);
});

test('[V07] Main cannot act as the fresh reviewer', () => {
  const run = { ...startRun({ id: 'v07-main', sessionId: 's', goal: 'g', mode: 'coding', risk: 'standard', playbook: coding('feature-standard', 'standard') }).run, status: 'running' as const };
  const mainReview = {
    verdict: 'pass' as const,
    dimensions: { spec: 'pass' as const, quality: 'pass' as const },
    fresh: false,
    reused: true,
    attempt: { runId: 'main', attemptId: 'main' },
    packageDigest: 'p',
    currentPackageDigest: 'p',
    schemaValid: true,
  };
  assert.equal(evaluateGate('G4', { run, checks: [], review: mainReview }).reasons.includes('REVIEW_NOT_FRESH'), true);
  assert.equal(evaluateGate('G4', { run, checks: [], review: { ...mainReview, schemaValid: false } }).reasons.includes('REVIEW_SCHEMA_INVALID'), true);
});
