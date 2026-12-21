import assert from 'node:assert/strict';
import test from 'node:test';
import { effectiveRisk, validatePlaybookEntry } from '../../src/core/policy.ts';
import { builtinPlaybook, builtinPlaybooks, PLAYBOOK_FAMILIES, RISK_VARIANTS } from '../../src/playbooks/builtin.ts';
import { PlaybookRegistry } from '../../src/playbooks/schema.ts';

const entry = (playbook = builtinPlaybook('feature', 'standard')) => ({
  playbook, goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
});

test('[H4-01] seven playbooks x risk variants are unique and validated', () => {
  const playbooks = builtinPlaybooks();
  assert.equal(playbooks.length, PLAYBOOK_FAMILIES.length * RISK_VARIANTS.length);
  const registry = new PlaybookRegistry(playbooks);
  assert.equal(playbooks.length, 21);
  assert.equal(playbooks.every((playbook) => validatePlaybookEntry({ ...entry(playbook), bug: { reproduced: true, reproductionDigest: 'r'.repeat(64) }, refactor: { equivalenceDigest: 'e'.repeat(64) }, performance: { metric: 'ms', baseline: 10, target: 5, actual: 4, direction: 'decrease' }, specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64) }).ok), true);
  assert.equal(registry.selectVariant({ mode: 'coding', playbook: 'feature', risk: 'complex' }).stages.some((stage) => stage.kind === 'approval'), true);
  assert.equal(builtinPlaybook('investigation', 'standard').stages.some((stage) => stage.kind === 'task-loop'), false);
});

test('[H4-01] risk can only escalate from real signals', () => {
  assert.deepEqual(effectiveRisk('simple', {}), { risk: 'simple', reasons: [] });
  assert.equal(effectiveRisk('simple', { auth: true }).risk, 'complex');
  assert.equal(effectiveRisk('simple', { publicApi: true }).risk, 'standard');
  assert.equal(effectiveRisk('complex', {}).risk, 'complex');
});

test('[H4-01] entry gate enforces plan, approvals, bug reproduction, equivalence and performance target', () => {
  assert.deepEqual(validatePlaybookEntry(entry()), { ok: true, reasons: [] });
  const { goalDigest: _goal, ...noGoal } = entry();
  assert.equal(validatePlaybookEntry(noGoal).ok, false);
  const { shortPlanDigest: _plan, ...noShortPlan } = entry();
  assert.equal(validatePlaybookEntry(noShortPlan).ok, false);
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('feature', 'complex')) }).reasons.includes('SPEC_APPROVAL_MISSING'));
  assert.equal(validatePlaybookEntry({ ...entry(builtinPlaybook('feature', 'complex')), specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64) }).ok, true);
  assert.equal(validatePlaybookEntry({ ...entry(builtinPlaybook('writing', 'complex')), specApprovalDigest: 'a'.repeat(64) }).ok, true);
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('writing', 'complex')) }).reasons.includes('DRAFT_APPROVAL_MISSING'));
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('bug-fix', 'standard')), bug: { reproduced: false } }).reasons.includes('BUG_REPRODUCTION_MISSING'));
  assert.equal(validatePlaybookEntry({ ...entry(builtinPlaybook('bug-fix', 'standard')), bug: { reproduced: false, approvedAlternativeDigest: 'x' } }).ok, true);
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('refactoring', 'standard')) }).reasons.includes('REFACTOR_EQUIVALENCE_MISSING'));
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('performance', 'standard')) }).reasons.includes('PERFORMANCE_TARGET_MISSING'));
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('performance', 'standard')), performance: { metric: 'ms', baseline: 10, target: 5, direction: 'decrease' } }).reasons.includes('PERFORMANCE_ACTUAL_MISSING'));
  assert.ok(validatePlaybookEntry({ ...entry(builtinPlaybook('performance', 'standard')), performance: { metric: 'ms', baseline: 10, target: 5, actual: 9, direction: 'decrease' } }).reasons.includes('PERFORMANCE_TARGET_NOT_MET'));
  assert.equal(validatePlaybookEntry({ ...entry(builtinPlaybook('performance', 'standard')), performance: { metric: 'ms', baseline: 10, target: 5, actual: 4, direction: 'decrease' } }).ok, true);
});
