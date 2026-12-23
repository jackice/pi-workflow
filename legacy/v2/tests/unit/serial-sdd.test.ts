import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { CheckDefinition } from '../../src/evidence/check.ts';
import { runSerialSdd, type SddReviewOutcome, type SerialSddPorts } from '../../src/execution/serial-sdd.ts';
import type { EngineeringTask } from '../../src/core/reducer.ts';

const fixtures = path.resolve('tests/fixtures/checks');

function repo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'sdd-'));
  cpSync(path.join(fixtures, 'node'), dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'sdd@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'SDD'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  return dir;
}

const task = (id: string, dependencies: string[] = []): EngineeringTask => ({
  id, title: id, briefRef: `${id}.md`, briefDigest: 'b'.repeat(64), acceptance: ['calc passes'], dependencies, ownedPaths: ['calc.js'], checkIds: ['unit'], status: 'pending', round: 1, evidenceIds: [],
});
const check = (id: string): CheckDefinition => ({
  id, argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1],
  purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'],
  report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' },
  regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] },
});
const pass = (): SddReviewOutcome => ({ fresh: true, reused: false, cleanup: 'confirmed', verdict: 'pass', schemaValid: true, attempt: { runId: 'r', attemptId: 'a' } });

function ports(overrides: Partial<SerialSddPorts> = {}) {
  let reviewCalls = 0;
  const base: SerialSddPorts = {
    async implement() { return { cleanup: 'confirmed' as const }; },
    async packageFor() { return { ref: '/pkg', digest: 'd'.repeat(64) }; },
    async review() { reviewCalls += 1; return pass(); },
    integrationCheck: { ...check('integration'), phase: 'integration', redExpectedExitCodes: undefined } as unknown as CheckDefinition,
    async finalReview() { return pass(); },
    managedCheck: {
      lease: { async acquire() { return { leaseId: 'lease', token: 'lease-token' }; }, async release() { return true; } },
      claim: { async acquire() { return { claimRef: 'claim', token: 'claim-token' }; }, async release() {} },
    },
    ...overrides,
  };
  return { base, reviewCalls: () => reviewCalls };
}

test('[H7-05] serial SDD fails closed without managed check ports', async () => {
  const dir = repo();
  try {
    const p = ports();
    const { managedCheck: _managedCheck, ...base } = p.base;
    const result = await runSerialSdd({
      root: dir,
      tasks: [{ task: task('t1'), redCheck: check('red'), greenCheck: check('green') }],
      allowedPaths: ['calc.js', 'calc.fixed.js'],
      ports: base,
    });
    assert.equal(result.status, 'blocked');
    assert.match(result.reasons.join(','), /MANAGED_CHECK_REQUIRED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H3-03] serial SDD runs task loop in dependency order with real checks', async () => {
  const dir = repo();
  try {
    const p = ports({
      async implement({ phase }) {
        if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
        return { cleanup: 'confirmed' as const };
      },
    });
    const result = await runSerialSdd({
      root: dir,
      tasks: [{ task: task('t1'), redCheck: check('red'), greenCheck: check('green') }],
      allowedPaths: ['calc.js', 'calc.fixed.js'],
      ports: p.base,
    });
    assert.equal(result.status, 'completed', result.reasons.join(','));
    assert.deepEqual(result.completed, ['t1']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H7-05] serial SDD rejects green that weakens frozen test inputs', async () => {
  const dir = repo();
  try {
    const p = ports({
      async implement({ phase }) {
        if (phase === 'green') {
          writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
          writeFileSync(path.join(dir, 'test.mjs'), 'export {};\n');
        }
        return { cleanup: 'confirmed' as const };
      },
    });
    const result = await runSerialSdd({
      root: dir,
      tasks: [{ task: task('t1'), redCheck: check('red'), greenCheck: check('green') }],
      allowedPaths: ['calc.js', 'calc.fixed.js', 'test.mjs'],
      ports: p.base,
    });
    assert.equal(result.status, 'failed');
    assert.match(result.reasons.join(','), /REGRESSION_BINDING_INVALID/);
    assert.match(result.reasons.join(','), /TEST_INPUT_DRIFT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H7-05] serial SDD forwards pending persistence and finalization to managed checks', async () => {
  const dir = repo();
  try {
    const events: string[] = [];
    const p = ports({
      async implement({ phase }) {
        if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
        return { cleanup: 'confirmed' as const };
      },
    });
    p.base.managedCheck = {
      ...p.base.managedCheck!,
      persistPending: async (pending) => { events.push(`pending:${pending.checkId}`); },
      finalizePending: async (pending) => { events.push(`final:${pending.cleanupConfirmed}:${pending.releaseConfirmed}`); },
    };
    const result = await runSerialSdd({
      root: dir,
      tasks: [{ task: task('t1'), redCheck: check('red'), greenCheck: check('green') }],
      allowedPaths: ['calc.js', 'calc.fixed.js'],
      ports: p.base,
    });
    assert.equal(result.status, 'completed', result.reasons.join(','));
    assert.ok(events.includes('pending:red'));
    assert.ok(events.includes('pending:green'));
    assert.ok(events.every((entry) => entry === 'final:true:true' || entry.startsWith('pending:')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H3-03] multiple checkIds and integration checks are all executed and bound', async () => {
  const dir = repo();
  try {
    const persisted: string[] = [];
    const p = ports({
      async implement({ phase }) {
        if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
        return { cleanup: 'confirmed' as const };
      },
    });
    p.base.integrationChecks = [check('integration-a'), check('integration-b')];
    p.base.managedCheck = {
      ...p.base.managedCheck!,
      persist: async (evidence) => { persisted.push(evidence.checkId); },
    };
    const result = await runSerialSdd({
      root: dir,
      tasks: [{ task: task('t1'), redCheck: check('r1'), greenCheck: check('g1'), redChecks: [check('r1'), check('r2')], greenChecks: [check('g1'), check('g2')] }],
      allowedPaths: ['calc.js', 'calc.fixed.js'],
      ports: p.base,
    });
    assert.equal(result.status, 'completed', result.reasons.join(','));
    assert.equal(result.evidence.t1?.reds?.length, 2);
    assert.equal(result.evidence.t1?.greens?.length, 2);
    assert.equal(result.evidence.t1?.bindings?.length, 2);
    assert.ok(persisted.includes('integration-a'));
    assert.ok(persisted.includes('integration-b'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H3-03] dependency violations and red non-assertions block the run', async () => {
  const dir = repo();
  try {
    const p = ports({ async implement() { return { cleanup: 'confirmed' as const }; } });
    const blocked = await runSerialSdd({ root: dir, tasks: [{ task: task('t1'), redCheck: check('r'), greenCheck: check('g') }, { task: task('t2', ['missing']), redCheck: check('r2'), greenCheck: check('g2') }], allowedPaths: ['calc.js'], ports: p.base });
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.reasons.join(','), /UNKNOWN_DEPENDENCY/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H3-03] review fail enters bounded repair then passes or blocks', async () => {
  const dir = repo();
  try {
    let reviews = 0;
    const p = ports({
      async implement({ phase }) {
        if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
        return { cleanup: 'confirmed' as const };
      },
      async review() { reviews += 1; return reviews === 1 ? { ...pass(), verdict: 'fail' as const } : pass(); },
    });
    const result = await runSerialSdd({ root: dir, tasks: [{ task: task('t1'), redCheck: check('r'), greenCheck: check('g') }], allowedPaths: ['calc.js', 'calc.fixed.js'], ports: p.base });
    assert.equal(result.status, 'completed');
    assert.equal(reviews, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('[H3-04] dependent task rebuilds Red from predecessor artifacts and frozen test inputs', async () => {
  const dir = repo();
  try {
    let rebuilt = 0;
    let captured: { baseOid?: string; production?: string[]; tests?: string[] } = {};
    const p = ports({
      async implement({ phase }) { if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js'))); return { cleanup: 'confirmed' as const }; },
      async rebuildSuccessorRed(request) {
        rebuilt += 1;
        captured = { baseOid: request.baseOid, production: request.productionFiles.map((file) => file.path), tests: request.testFiles.map((file) => file.path) };
        assert.match(request.productionFiles.find((file) => file.path === 'calc.js')?.content ?? '', /a \+ b/);
        return { exitCode: 1, cleanup: 'confirmed' as const, currentTreeUnchanged: true, stderr: 'Expected values to be strictly equal: regression', evidence: { id: 'rebuilt', checkId: request.check.id, argv: request.check.argv, cwd: request.repoRoot, startedAt: 1, endedAt: 2, exitCode: 1, signal: null, timedOut: false, cleanup: 'confirmed' as const, stdout: '', stderr: '', stdoutHash: 'a'.repeat(64), stderrHash: 'b'.repeat(64), report: { format: 'json' as const, path: '.test-output/add.json', digest: 'c'.repeat(64), stale: false, cases: [{ name: 'add-positive', status: 'failed' as const, message: 'Expected values to be strictly equal: regression' }] } } };
      },
    });
    const result = await runSerialSdd({
      root: dir,
      tasks: [
        { task: task('t1'), redCheck: check('r1'), greenCheck: check('g1') },
        { task: task('t2', ['t1']), redCheck: check('r2'), greenCheck: check('g2') },
      ],
      allowedPaths: ['calc.js', 'calc.fixed.js'],
      ports: p.base,
    });
    assert.equal(result.status, 'completed', result.reasons.join(','));
    assert.equal(rebuilt, 1);
    assert.equal(captured.baseOid?.length, 40);
    assert.deepEqual(captured.tests, ['test.mjs']);
    assert.deepEqual(result.completed, ['t1', 't2']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('[H6-03] rebuilt successor Red with wrong failure reason is rejected', async () => {
  const dir = repo();
  try {
    const p = ports({
      async implement({ phase }) { if (phase === 'green') writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js'))); return { cleanup: 'confirmed' as const }; },
      async rebuildSuccessorRed() { return { exitCode: 1, cleanup: 'confirmed' as const, currentTreeUnchanged: true, stderr: 'unrelated compile error', evidence: { id: 'rebuilt', checkId: 'r2', argv: ['node', 'test.mjs'], cwd: dir, startedAt: 1, endedAt: 2, exitCode: 1, signal: null, timedOut: false, cleanup: 'confirmed' as const, stdout: '', stderr: '', stdoutHash: 'a'.repeat(64), stderrHash: 'b'.repeat(64), report: { format: 'json' as const, path: '.test-output/add.json', digest: 'c'.repeat(64), stale: false, cases: [{ name: 'add-positive', status: 'failed' as const, message: 'unrelated compile error' }] } } }; },
    });
    const result = await runSerialSdd({
      root: dir,
      tasks: [
        { task: task('t1'), redCheck: check('r1'), greenCheck: check('g1') },
        { task: task('t2', ['t1']), redCheck: check('r2'), greenCheck: check('g2') },
      ],
      allowedPaths: ['calc.js', 'calc.fixed.js'],
      ports: p.base,
    });
    assert.equal(result.status, 'failed');
    assert.ok(result.reasons.some((reason) => reason.includes('RED_REBUILD_NOT_ASSERTION')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H6-03] final scope includes changes committed during implementation', async () => {
  const dir = repo();
  try {
    const p = ports({
      async implement({ phase }) {
        if (phase === 'green') {
          writeFileSync(path.join(dir, 'out-of-scope.txt'), 'committed out of scope');
          execFileSync('git', ['add', 'out-of-scope.txt'], { cwd: dir });
          execFileSync('git', ['commit', '-qm', 'out of scope'], { cwd: dir });
          writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
        }
        return { cleanup: 'confirmed' as const };
      },
    });
    const result = await runSerialSdd({
      root: dir,
      tasks: [{ task: task('t1'), redCheck: check('r1'), greenCheck: check('g1') }],
      allowedPaths: ['calc.js'],
      ports: p.base,
    });
    assert.equal(result.status, 'failed');
    assert.ok(result.reasons.includes('SCOPE_VIOLATION'));
    assert.ok(result.reasons.includes('out:out-of-scope.txt'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
