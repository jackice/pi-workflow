import assert from 'node:assert/strict';
import test from 'node:test';
import {
  composeCapabilities, evaluateDapEvidence, evaluateGateAuthorization, evaluateLspEvidence, requiredGates,
} from '../../src/integrations/capabilities.ts';
import { builtinPlaybooks } from '../../src/playbooks/builtin.ts';

test('[H4-04] LSP stale diagnostics are not evidence; fresh revision-bound diagnostics are', () => {
  assert.equal(evaluateLspEvidence({ status: 'stale' }).usable, false);
  assert.equal(evaluateLspEvidence({ status: 'unavailable' }).usable, false);
  assert.equal(evaluateLspEvidence({ status: 'fresh', revision: 2, expectedRevision: 1 }).usable, false);
  const fresh = evaluateLspEvidence({ status: 'fresh', revision: 1, expectedRevision: 1, diagnostics: [{ code: 'TS1' }] });
  assert.equal(fresh.usable, true);
  assert.equal(fresh.evidence?.diagnostics, 1);
  assert.equal(fresh.ownsToolLifecycle, false);
});

test('[H4-04] DAP requires bug/perf authorization and confirmed cleanup; missing DAP falls back', () => {
  assert.deepEqual(evaluateDapEvidence({ available: false, authorized: true, playbookId: 'bug-fix-standard', cleanup: 'confirmed' }).reasons, ['DAP_UNAVAILABLE', 'FALLBACK_LOGS_TESTS_STATIC']);
  assert.ok(evaluateDapEvidence({ available: true, authorized: false, playbookId: 'bug-fix-standard', cleanup: 'confirmed' }).reasons.includes('DAP_NOT_AUTHORIZED'));
  assert.ok(evaluateDapEvidence({ available: true, authorized: true, playbookId: 'feature-standard', cleanup: 'confirmed' }).reasons.includes('DAP_NOT_AUTHORIZED'));
  assert.ok(evaluateDapEvidence({ available: true, authorized: true, playbookId: 'bug-fix-standard', cleanup: 'unknown' }).reasons.includes('DAP_CLEANUP_UNKNOWN'));
  assert.equal(evaluateDapEvidence({ available: true, authorized: true, playbookId: 'performance-standard', cleanup: 'confirmed' }).usable, true);
});

test('[H4-04] Gate stays independent: workflow approval is not authorization and yolo is not approval', () => {
  const denied = evaluateGateAuthorization({ operation: 'bash', gateAvailable: true, workflowApproved: true });
  assert.equal(denied.authorized, false);
  assert.ok(denied.reasons.includes('WORKFLOW_APPROVAL_NOT_GATE'));
  const allowed = evaluateGateAuthorization({ operation: 'bash', gateAvailable: true, gateDecision: 'allow', workflowApproved: true });
  assert.equal(allowed.authorized, true);
  assert.equal(allowed.engineeringApproval, false);
  const yolo = evaluateGateAuthorization({ operation: 'bash', gateAvailable: true, gateDecision: 'yolo', workflowApproved: false, strict: true });
  assert.equal(yolo.authorized, false);
  assert.ok(yolo.reasons.includes('GATE_YOLO_NOT_ENGINEERING_APPROVAL'));
  const unavailable = evaluateGateAuthorization({ operation: 'bash', gateAvailable: false, workflowApproved: true });
  assert.equal(unavailable.authorized, false);
  assert.ok(unavailable.reasons.includes('GATE_UNAVAILABLE'));
});

test('[H4-04] optional capabilities do not block Core; managed Bash requires Gate', () => {
  const missing = composeCapabilities({ available: { runtime: true, ui: true, annotate: false, lsp: false, todo: false } });
  assert.equal(missing.enabled.includes('runtime'), true);
  assert.equal(missing.managedBash, false);
  assert.ok(missing.disabled.some((item) => item.capability === 'annotate'));
  const gated = composeCapabilities({ available: { runtime: true, ui: true, gate: true }, gateDecision: 'allow' });
  assert.equal(gated.managedBash, true);
});

test('[H4-04] all Playbooks have stage-derived Gate applicability without forced task-loop', () => {
  for (const playbook of builtinPlaybooks()) {
    const gates = requiredGates(playbook);
    assert.deepEqual(gates, [...gates].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
    const hasTaskLoop = playbook.stages.some((stage) => stage.kind === 'task-loop');
    assert.equal(gates.includes('G3'), hasTaskLoop, playbook.id);
    if (playbook.risk === 'complex') {
      assert.equal(gates.includes('G1'), true);
      assert.equal(gates.includes('G2'), true);
    }
    if (playbook.stages.some((stage) => stage.kind === 'review')) assert.equal(gates.includes('G4'), true);
    assert.equal(gates.includes('G5'), true);
  }
});
