import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { CheckDefinition } from '../../src/evidence/check.ts';
import type { EngineeringTask } from '../../src/core/reducer.ts';
import { freezeSddManifests, runComplexSdd, sddBudgetLowerBound, validateSddReadiness } from '../../src/execution/sdd.ts';
import type { SerialSddPorts, SddReviewOutcome } from '../../src/execution/serial-sdd.ts';

const fixtures = path.resolve('tests/fixtures/checks');
const digest = (letter: string) => letter.repeat(64);
const task = (id: string): EngineeringTask => ({ id, title: id, briefRef: `${id}.md`, briefDigest: 'b'.repeat(64), acceptance: ['passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['unit'], status: 'pending', round: 1, evidenceIds: [] });
const check: CheckDefinition = { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
const checks = { unit: check };
const pass = (): SddReviewOutcome => ({ fresh: true, reused: false, cleanup: 'confirmed', verdict: 'pass', schemaValid: true, attempt: { runId: 'r', attemptId: 'a' } });

function readiness(overrides: Partial<Parameters<typeof validateSddReadiness>[0]> = {}) {
  const tasks = [task('t1')];
  const manifests = freezeSddManifests(tasks, checks);
  return {
    spec: { ref: 'spec.md', digest: digest('a') },
    plan: { ref: 'plan.md', digest: digest('b'), dependencies: { spec: digest('a'), 'check-manifest': manifests.checksDigest } },
    tasks,
    checks,
    approvals: [
      { kind: 'scope' as const, targetDigest: digest('c'), revision: 1 },
      { kind: 'spec' as const, targetDigest: digest('a'), revision: 1 },
      { kind: 'plan' as const, targetDigest: digest('b'), revision: 1 },
      { kind: 'check-manifest' as const, targetDigest: manifests.checksDigest, revision: 1 },
    ],
    scope: { digest: digest('c'), revision: 1 },
    workspace: { ready: true, baseOid: digest('d'), clean: true },
    ...overrides,
  };
}

function repo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'sdd-complex-'));
  cpSync(path.join(fixtures, 'node'), dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'sdd@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'SDD'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  return dir;
}

function ports(dir: string): SerialSddPorts {
  return {
    async implement({ phase }) { if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js'))); return { cleanup: 'confirmed' as const }; },
    async packageFor() { return { ref: '/pkg', digest: digest('e') }; },
    async review() { return pass(); },
    integrationCheck: { ...check, phase: 'integration' } as CheckDefinition,
    async finalReview() { return pass(); },
    managedCheck: {
      lease: { async acquire() { return { leaseId: 'lease', token: 'lease-token' }; }, async release() { return true; } },
      claim: { async acquire() { return { claimRef: 'claim', token: 'claim-token' }; }, async release() {} },
    },
  };
}

test('[H3-03] Complex SDD readiness freezes approvals, manifests and budget lower bound', () => {
  const ready = validateSddReadiness(readiness());
  assert.equal(ready.ok, true, ready.reasons.join(','));
  assert.equal(ready.budgetLowerBound, sddBudgetLowerBound(1));
  assert.equal(sddBudgetLowerBound(2), 9);
  assert.equal(validateSddReadiness(readiness({ approvals: [] })).reasons.includes('SCOPE_APPROVAL_MISMATCH'), true);
  assert.equal(validateSddReadiness(readiness({ plan: { ref: 'p', digest: digest('b'), dependencies: { spec: digest('z'), 'check-manifest': digest('x') } } })).reasons.includes('PLAN_DEPENDS_ON_STALE_SPEC'), true);
  assert.equal(validateSddReadiness(readiness({ checks: {} , tasks: [task('t1')] })).reasons.some((reason) => reason.startsWith('CHECK_NOT_FROZEN')), true);
});

test('[H3-03] complete SDD runs with frozen manifests and real checks', async () => {
  const dir = repo();
  try {
    const r = readiness();
    const result = await runComplexSdd({
      root: dir,
      spec: r.spec, plan: r.plan, tasks: r.tasks, checks: r.checks, approvals: r.approvals, scope: r.scope, workspace: r.workspace,
      allowedPaths: ['calc.js', 'calc.fixed.js'], ports: ports(dir),
    });
    assert.equal(result.status, 'completed', result.reasons.join(','));
    assert.deepEqual(result.completed, ['t1']);
    assert.equal(result.readiness.ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H3-03] missing approval blocks before any implementer starts', async () => {
  const dir = repo();
  try {
    const base = readiness();
    const r = readiness({ approvals: base.approvals.filter((approval) => approval.kind !== 'plan') });
    let implemented = 0;
    const p = ports(dir);
    const result = await runComplexSdd({
      root: dir,
      spec: r.spec, plan: r.plan, tasks: r.tasks, checks: r.checks, approvals: r.approvals, scope: r.scope, workspace: r.workspace,
      allowedPaths: ['calc.js'], ports: { ...p, async implement(input) { implemented += 1; return p.implement(input); } },
    });
    assert.equal(result.status, 'blocked');
    assert.equal(implemented, 0, 'no writer before approval');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
