import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateGate, evaluateGates, type GateCheckEvidence, type GateContext } from '../../src/core/gates.ts';
import { startRun, type EngineeringTask, type WorkflowRun } from '../../src/core/reducer.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';

const run = (overrides: Partial<WorkflowRun> = {}): WorkflowRun => ({
  ...startRun({ id: 'run-1', sessionId: 's1', goal: 'g', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run,
  status: 'running',
  ...overrides,
});

const task = (status: EngineeringTask['status'] = 'done'): EngineeringTask => ({
  id: 't1', title: 'task', briefRef: 'b', briefDigest: 'a'.repeat(64), acceptance: ['ok'], dependencies: [], ownedPaths: ['a.ts'], checkIds: ['unit'], status, round: 1, evidenceIds: [],
});

const accessBinding = { leaseRef: 'l', requestId: 'req', claimRef: 'c', mode: 'managed' as const, ownerRef: 'o', checkExecutionId: 'ce', operationIds: { acquire: 'a', spawn: 's', release: 'r' }, authorizationRef: 'auth', executionIdentityDigest: 'exec', controllerGeneration: 1, leaseGeneration: 1, claimReceiptRef: 'claim-receipt:c', claimReceiptDigest: 'd', canonicalRoot: '/tmp/r', canonicalCwd: '/tmp/r', workspaceRef: { workspaceId: 'ws', generation: 1 }, releaseConfirmed: true };
const green = { id: 'g', checkId: 'unit', phase: 'green' as const, exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed' as const, accessBinding };
const red = { id: 'r', checkId: 'unit', phase: 'red' as const, exitCode: 1, signal: null, timedOut: false, cleanup: 'confirmed' as const, assertionFailure: true, accessBinding };
const binding = { verification: { valid: true, reasons: [] as string[] }, binding: { logicalDigest: 'l', executionDigest: 'e' }, redEvidenceId: 'r', greenEvidenceId: 'g' };
const review = (overrides: Record<string, unknown> = {}) => ({ verdict: 'pass' as const, dimensions: { spec: 'pass' as const, quality: 'pass' as const }, fresh: true, reused: false, attempt: { runId: 'rv', attemptId: 'ra' }, packageDigest: 'p', currentPackageDigest: 'p', schemaValid: true, ...overrides });

function context(overrides: Partial<GateContext> = {}): GateContext {
  return {
    run: run(),
    scope: { revision: 1, digest: 's'.repeat(64), baseClean: true },
    plan: { standardPlanDigest: 'p'.repeat(64) },
    checks: [red, green],
    regression: binding,
    review: review(),
    snapshot: { ref: 'snap-1', digest: 'd'.repeat(64) },
    report: { snapshotRef: 'snap-1', snapshotDigest: 'd'.repeat(64) },
    handoff: { permitted: true, reasons: [] },
    ...overrides,
  };
}

test('[H2-04] G0 requires scope, acceptance and a clean coding baseline', () => {
  assert.equal(evaluateGate('G0', context()).status, 'pass');
  assert.equal(evaluateGate('G0', context({ scope: undefined })).status, 'blocked');
  const dirty = evaluateGate('G0', context({ scope: { revision: 1, digest: 's'.repeat(64), baseClean: false } }));
  assert.equal(dirty.status, 'fail');
  assert.equal(dirty.reasons.includes('BASE_NOT_CLEAN'), true);
  assert.equal(evaluateGate('G0', context({ plan: {} })).reasons.includes('PLAN_MISSING'), true);
});

test('[H2-04] G1/G2 apply to Complex only and require review plus approval', () => {
  assert.equal(evaluateGate('G1', context()).status, 'not_applicable');
  assert.equal(evaluateGate('G2', context()).status, 'not_applicable');
  const complex = run({ risk: 'complex' });
  assert.equal(evaluateGate('G1', context({ run: complex })).status, 'blocked');
  assert.equal(evaluateGate('G2', context({ run: complex })).status, 'blocked');
  const ready = context({
    run: complex,
    approvals: [
      { kind: 'spec', targetDigest: 'x'.repeat(64) },
      { kind: 'plan', targetDigest: 'y'.repeat(64) },
      { kind: 'check-manifest', targetDigest: 'm'.repeat(64) },
    ],
    checkManifestDigest: 'm'.repeat(64),
    specReview: { verdict: 'pass', dimensions: { spec: 'pass', quality: 'not_applicable' }, fresh: true, reused: false, attempt: { runId: 'rs', attemptId: 'ras' }, packageDigest: 'x'.repeat(64), currentPackageDigest: 'x'.repeat(64), schemaValid: true, digest: 'x'.repeat(64), currentDigest: 'x'.repeat(64) },
    planReview: { verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, fresh: true, reused: false, attempt: { runId: 'rp', attemptId: 'rap' }, packageDigest: 'y'.repeat(64), currentPackageDigest: 'y'.repeat(64), schemaValid: true, digest: 'y'.repeat(64), currentDigest: 'y'.repeat(64) },
    tasks: [task('pending')],
    checks: [red, green],
  });
  assert.equal(evaluateGate('G1', ready).status, 'pass');
  assert.equal(evaluateGate('G2', ready).status, 'pass');
  const withoutManifest = context({ ...ready, approvals: (ready.approvals ?? []).filter((approval) => approval.kind !== 'check-manifest') });
  const manifestMissing = evaluateGate('G2', withoutManifest);
  assert.equal(manifestMissing.status, 'fail');
  assert.equal(manifestMissing.reasons.includes('CHECK_MANIFEST_APPROVAL_MISSING'), true);
  const wrongManifest = context({ ...ready, checkManifestDigest: 'n'.repeat(64) });
  assert.equal(evaluateGate('G2', wrongManifest).reasons.includes('CHECK_MANIFEST_DIGEST_MISMATCH'), true);
  const noTasks = evaluateGate('G2', context({ ...ready, tasks: [] }));
  assert.equal(noTasks.reasons.includes('TASKS_MISSING'), true);
  const noChecks = evaluateGate('G2', context({ ...ready, checks: [] }));
  assert.equal(noChecks.reasons.includes('CHECKS_MISSING'), true);
  const staleFirst = context({ ...ready, approvals: [{ kind: 'spec', targetDigest: 'x'.repeat(64) }, { kind: 'plan', targetDigest: 'y'.repeat(64) }, { kind: 'check-manifest', targetDigest: 'old'.repeat(16) }, { kind: 'check-manifest', targetDigest: 'm'.repeat(64) }] });
  assert.equal(evaluateGate('G2', staleFirst).status, 'pass');
  const onlyStale = context({ ...ready, approvals: [{ kind: 'spec', targetDigest: 'x'.repeat(64) }, { kind: 'plan', targetDigest: 'y'.repeat(64) }, { kind: 'check-manifest', targetDigest: 'old'.repeat(16) }] });
  assert.equal(evaluateGate('G2', onlyStale).reasons.includes('CHECK_MANIFEST_DIGEST_MISMATCH'), true);
});

test('[H2-04] G3 requires real Red/Green, valid binding, cleanup, snapshot and handoff', () => {
  assert.equal(evaluateGate('G3', context({ checks: [red, { ...green, accessBinding: undefined }] })).status, 'fail');
  const olderFailed = { ...green, id: 'g-old', exitCode: 1, endedAt: 1 };
  const newerPassed = { ...green, id: 'g-new', endedAt: 2 };
  assert.equal(evaluateGate('G3', context({ checks: [{ ...red, endedAt: 0 }, olderFailed, newerPassed], regression: { ...binding, greenEvidenceId: 'g-new' } })).status, 'pass');
  assert.equal(evaluateGate('G3', context({ checks: [red, newerPassed], regression: { ...binding, greenEvidenceId: 'g-old' } })).reasons.includes('GREEN_EVIDENCE_MISMATCH'), true);
  assert.equal(evaluateGate('G3', context()).status, 'pass');
  assert.equal(evaluateGate('G3', context({ regression: { ...binding, verification: { valid: false, reasons: ['TEST_INPUT_DRIFT'] } } })).status, 'fail');
  assert.equal(evaluateGate('G3', context({ checks: [green] })).reasons.includes('RED_MISSING'), true);
  assert.equal(evaluateGate('G3', context({ checks: [{ ...green, cleanup: 'unknown' }] })).status, 'fail');
  const omit = (record: Record<string, unknown>, ...keys: string[]): GateCheckEvidence['accessBinding'] => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key))) as GateCheckEvidence['accessBinding'];
  for (const tampered of [
    omit(accessBinding, 'requestId'),
    omit(accessBinding, 'leaseRef'),
    omit(accessBinding, 'ownerRef'),
    omit(accessBinding, 'authorizationRef'),
    omit(accessBinding, 'executionIdentityDigest'),
    omit(accessBinding, 'controllerGeneration'),
    omit(accessBinding, 'checkExecutionId'),
    omit(accessBinding, 'operationIds'),
    omit(accessBinding, 'mode'),
    omit(accessBinding, 'claimRef'),
    omit(accessBinding, 'workspaceRef'),
    omit(accessBinding, 'claimReceiptRef'),
    omit(accessBinding, 'claimReceiptDigest'),
    omit(accessBinding, 'leaseGeneration'),
    omit(accessBinding, 'canonicalRoot'),
    omit(accessBinding, 'canonicalCwd'),
    { ...accessBinding, mode: 'inline-collaboration' as const },
    { ...accessBinding, claimReceiptRef: '' },
    { ...accessBinding, leaseGeneration: 0.5 },
  ]) {
    assert.equal(evaluateGate('G3', context({ checks: [red, { ...green, accessBinding: tampered }] })).status, 'fail', JSON.stringify(tampered));
  }
  assert.equal(evaluateGate('G3', context({ snapshot: undefined })).status, 'blocked');
  assert.equal(evaluateGate('G3', context({ handoff: { permitted: false, reasons: ['LEASE_ACTIVE'] } })).status, 'blocked');
});

test('[H2-04] G4 rejects stale, reused, wrong-schema or contradictory reviews', () => {
  assert.equal(evaluateGate('G4', context()).status, 'pass');
  assert.equal(evaluateGate('G4', context({ review: review({ fresh: false }) })).status, 'fail');
  assert.equal(evaluateGate('G4', context({ review: review({ reused: true }) })).status, 'fail');
  assert.equal(evaluateGate('G4', context({ review: review({ schemaValid: false }) })).status, 'fail');
  assert.equal(evaluateGate('G4', context({ review: review({ dimensions: { spec: 'pass', quality: 'not_applicable' } }) })).status, 'fail');
  assert.equal(evaluateGate('G4', context({ review: review({ currentPackageDigest: 'other' }) })).status, 'fail');
  assert.equal(evaluateGate('G4', context({ review: review({ verdict: 'fail' }) })).status, 'fail');
  const missingAttempt = review({});
  (missingAttempt as { attempt?: unknown }).attempt = undefined;
  const attemptResult = evaluateGate('G4', context({ review: missingAttempt }));
  assert.equal(attemptResult.status, 'fail');
  assert.equal(attemptResult.reasons.includes('REVIEW_ATTEMPT_MISSING'), true);
});

test('[H7-06] G4 uses review kind instead of run mode', () => {
  const documentReview = review({ kind: 'document', dimensions: { spec: 'pass', quality: 'not_applicable' } });
  assert.equal(evaluateGate('G4', context({ review: documentReview })).status, 'pass');
  const codeReview = review({ kind: 'code', dimensions: { spec: 'pass', quality: 'not_applicable' } });
  assert.equal(evaluateGate('G4', context({ review: codeReview })).status, 'fail');
  assert.equal(evaluateGate('G4', context({ review: codeReview })).reasons.includes('REVIEW_DIMENSIONS_INCOMPLETE'), true);
});

test('[H7-06] G4/G5 require explicit draft approval for complex writing', () => {
  const writing = run({ mode: 'writing', risk: 'complex' });
  const approvalStage = context({ run: writing, stage: { kind: 'approval', target: 'draft' }, approvals: [{ kind: 'draft', targetDigest: 'p' }] });
  assert.equal(evaluateGate('G4', approvalStage).status, 'pass');
  const missingApproval = context({ run: writing, stage: { kind: 'approval', target: 'draft' } });
  assert.equal(evaluateGate('G4', missingApproval).status, 'blocked');
  assert.equal(evaluateGate('G4', missingApproval).reasons.includes('DRAFT_APPROVAL_MISSING'), true);
  const reviewed = context({
    run: writing,
    deliverable: { digest: 'p', state: 'reviewed' },
    integrations: [{ ...green, phase: 'integration', accessBinding, deliverableDigest: 'p' }],
    approvals: [{ kind: 'draft', targetDigest: 'p' }],
  });
  assert.equal(evaluateGate('G5', reviewed).status, 'blocked');
  assert.equal(evaluateGate('G5', reviewed).reasons.includes('DELIVERABLE_NOT_APPROVED'), true);
  const approved = context({
    run: writing,
    deliverable: { digest: 'p', state: 'approved' },
    integrations: [{ ...green, phase: 'integration', accessBinding, deliverableDigest: 'p' }],
    approvals: [{ kind: 'draft', targetDigest: 'old' }, { kind: 'draft', targetDigest: 'p' }],
  });
  assert.equal(evaluateGate('G5', approved).status, 'pass');
  const multipleApprovals = context({ run: writing, stage: { kind: 'approval', target: 'draft' }, approvals: [{ kind: 'draft', targetDigest: 'old' }, { kind: 'draft', targetDigest: 'p' }] });
  assert.equal(evaluateGate('G4', multipleApprovals).status, 'pass');
});

test('[H2-04] task evidence validates every Task and rejects tampering or missing binding', () => {
  const tasks = [task(), { ...task(), id: 't2', checkIds: ['unit'] }];
  const firstEntry = { redEvidenceIds: ['r'], greenEvidenceIds: ['g'], verification: { valid: true, reasons: [] }, bindings: [{ logicalDigest: 'l', executionDigest: 'e' }] };
  const secondEntry = { redEvidenceIds: ['r2'], greenEvidenceIds: ['g2'], verification: { valid: true, reasons: [] }, bindings: [{ logicalDigest: 'l2', executionDigest: 'e2' }] };
  const checks = [red, green, { ...red, id: 'r2' }, { ...green, id: 'g2' }];
  const base = context({ run: run({ tasks }), tasks, checks, regression: undefined, taskEvidence: { t1: firstEntry, t2: secondEntry } });
  assert.equal(evaluateGate('G3', base).status, 'pass');
  const missingTask = evaluateGate('G3', context({ ...base, taskEvidence: { t1: firstEntry } }));
  assert.equal(missingTask.reasons.includes('TASK_EVIDENCE_MISSING:t2'), true);
  const unconfirmed = evaluateGate('G3', context({ ...base, checks: [red, green, { ...red, id: 'r2' }, { ...green, id: 'g2', accessBinding: { ...accessBinding, releaseConfirmed: false } }] }));
  assert.equal(unconfirmed.reasons.includes('TASK_GREEN_RELEASE_UNCONFIRMED:t2'), true);
  const invalidBinding = evaluateGate('G3', context({ ...base, taskEvidence: { t1: firstEntry, t2: { ...secondEntry, verification: { valid: false, reasons: ['TEST_INPUT_DRIFT'] } } } }));
  assert.equal(invalidBinding.reasons.includes('TASK_REGRESSION_INVALID:t2'), true);
  const missingRed = evaluateGate('G3', context({ ...base, checks: [red, green, { ...green, id: 'g2' }] }));
  assert.equal(missingRed.reasons.includes('TASK_RED_MISSING:t2'), true);
  const borrowed = evaluateGate('G3', context({ ...base, checks: [red, { ...green, checkId: 'other' }, { ...red, id: 'r2' }, { ...green, id: 'g2' }] }));
  assert.equal(borrowed.reasons.includes('TASK_GREEN_CHECK_NOT_IN_TASK:t1:other'), true);
});

test('[H7-07] coding G5 requires every integration check evidence', () => {
  const delivered = context({ run: run({ tasks: [task()] }), integration: green, integrations: [green, { ...green, id: 'g2', accessBinding: { ...accessBinding, releaseConfirmed: false } }], finalReview: review() });
  const oneBad = evaluateGate('G5', delivered);
  assert.equal(oneBad.status, 'blocked');
  assert.equal(oneBad.reasons.includes('INTEGRATION_NOT_PASSED'), true);
  const allGood = context({ run: run({ tasks: [task()] }), integration: green, integrations: [green, { ...green, id: 'g2' }], finalReview: review() });
  assert.equal(evaluateGate('G5', allGood).status, 'pass');
});

test('[H2-04] G5 requires done tasks, integration, final review, final snapshot and no pending work', () => {
  const delivered = context({ run: run({ tasks: [task()] }), integration: green, finalReview: review() });
  assert.equal(evaluateGate('G5', delivered).status, 'pass');
  assert.equal(evaluateGate('G5', context({ run: run({ tasks: [task('pending')] }) })).status, 'blocked');
  assert.equal(evaluateGate('G5', context({ pendingHandoffs: 1 })).status, 'blocked');
  assert.equal(evaluateGate('G5', context({ unknownExecutions: 1 })).status, 'blocked');
  assert.equal(evaluateGate('G5', context({ report: { snapshotRef: 'old', snapshotDigest: 'd'.repeat(64) } })).status, 'fail');
  const complex = run({ risk: 'complex', tasks: [task()] });
  assert.equal(evaluateGate('G5', context({ run: complex, finalReview: review() })).status, 'blocked');
});

test('[H2-04] evaluateGates returns every gate result', () => {
  const results = evaluateGates(context());
  assert.deepEqual(Object.keys(results), ['G0', 'G1', 'G2', 'G3', 'G4', 'G5']);
});
