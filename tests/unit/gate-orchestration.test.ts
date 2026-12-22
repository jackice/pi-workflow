import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateTransitionGates, requiredGatesForTransition } from '../../src/execution/gate-orchestration.ts';
import { GateResultsError, GateResultsStore } from '../../src/storage/gate-results.ts';
import { evaluateGate, type GateContext } from '../../src/core/gates.ts';
import { startRun, type EngineeringTask, type WorkflowRun } from '../../src/core/reducer.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';

const run = (): WorkflowRun => ({ ...startRun({ id: 'r', sessionId: 's', goal: 'g', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run, status: 'waiting_subagent' });
const task = (): EngineeringTask => ({ id: 't', title: 't', briefRef: 'b', briefDigest: 'a'.repeat(64), acceptance: ['ok'], dependencies: [], ownedPaths: [], checkIds: [], status: 'done', round: 1, evidenceIds: [] });
const accessBinding = { leaseRef: 'l', requestId: 'req', claimRef: 'c', mode: 'managed' as const, ownerRef: 'o', checkExecutionId: 'ce', operationIds: { acquire: 'a', spawn: 's', release: 'r' }, authorizationRef: 'auth', executionIdentityDigest: 'exec', controllerGeneration: 1, leaseGeneration: 1, claimReceiptRef: 'claim-receipt:c', claimReceiptDigest: 'd', canonicalRoot: '/tmp/r', canonicalCwd: '/tmp/r', workspaceRef: { workspaceId: 'ws', generation: 1 }, releaseConfirmed: true };
const green = { id: 'g', checkId: 'unit', phase: 'green' as const, exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed' as const, accessBinding };
const red = { ...green, id: 'r', phase: 'red' as const, exitCode: 1, assertionFailure: true };
const binding = { verification: { valid: true, reasons: [] }, binding: { logicalDigest: 'l', executionDigest: 'e' }, redEvidenceId: 'r', greenEvidenceId: 'g' };
const review = { verdict: 'pass' as const, dimensions: { spec: 'pass', quality: 'pass' }, fresh: true, reused: false, attempt: { runId: 'rv', attemptId: 'ra' }, packageDigest: 'p', currentPackageDigest: 'p', schemaValid: true };

function context(overrides: Partial<GateContext> = {}): GateContext {
  return {
    run: run(), scope: { revision: 1, digest: 's'.repeat(64), baseClean: true }, plan: { standardPlanDigest: 'p'.repeat(64) },
    checks: [red, green], regression: binding, review, snapshot: { ref: 'snap', digest: 'd'.repeat(64) },
    report: { snapshotRef: 'snap', snapshotDigest: 'd'.repeat(64) }, handoff: { permitted: true, reasons: [] }, integration: green,
    ...overrides,
  };
}

test('[H2-04] transition gate mapping follows playbook stages', () => {
  assert.deepEqual(requiredGatesForTransition(gamePlaybook, 'verify', 'implement'), ['G3']);
  assert.deepEqual(requiredGatesForTransition(gamePlaybook, 'done', 'verify'), ['G5']);
  assert.deepEqual(requiredGatesForTransition(gamePlaybook, 'implement', 'discover'), []);
});

test('[H2-04] orchestration blocks when a required gate is not passing', () => {
  const ok = evaluateTransitionGates({ playbook: gamePlaybook, currentStageId: 'implement', nextStageId: 'verify', context: context() });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.results.map((result) => result.gate), ['G3']);
  const blocked = evaluateTransitionGates({
    playbook: gamePlaybook, currentStageId: 'implement', nextStageId: 'verify',
    context: context({ regression: { ...binding, verification: { valid: false, reasons: ['TEST_INPUT_DRIFT'] } } }),
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocking[0]?.status, 'fail');
});

test('[H2-04] gate results persist atomically and reject corruption', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gate-results-'));
  try {
    const store = new GateResultsStore(dir);
    assert.equal(store.load(), undefined);
    const result = evaluateGate('G3', context());
    store.save({ runRevision: 4, results: [result] });
    const loaded = store.load();
    assert.equal(loaded?.runRevision, 4);
    assert.deepEqual(loaded?.results[0], result);
    writeFileSync(path.join(dir, 'gates.json'), '{bad');
    assert.throws(() => store.load(), (error: unknown) => error instanceof GateResultsError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
