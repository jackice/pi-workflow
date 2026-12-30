import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition } from '../../src/workflow/schema.ts';


function reviewCoverage(input: { target: string; changedPaths: readonly string[] }): string[] {
  return [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target])];
}

function fixture(options: { reviewer?: 'pass' | 'fail-once' | 'none'; checks?: boolean; extraChecks?: Record<string, unknown> } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'r3-simple-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'test'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'r3@example.test');
  git('config', 'user.name', 'R3');
  writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
  writeFileSync(path.join(project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  if (options.checks !== false) {
    writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: {
        id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000,
        expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
        dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' },
        regression: { id: 'calc-add', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] },
      },
      integration: {
        id: 'integration', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000,
        expectedExitCodes: [0], purpose: 'local-test', phase: 'integration',
        dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' },
      },
    }, null, 2));
    if (options.extraChecks !== undefined) {
      const file = path.join(agentDir, 'workflows', 'checks.json');
      const current = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      writeFileSync(file, JSON.stringify({ ...current, ...options.extraChecks }, null, 2));
    }
  }
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/feature.yaml'), 'utf8')));
  assert.equal(definition.execution, 'managed');
  let calls = 0;
  const reviewer: ReviewerPort = {
    async review(input) {
      calls += 1;
      const fail = options.reviewer === 'fail-once' && calls === 1;
      return {
        raw: { version: 1, verdict: fail ? 'fail' : 'pass', dimensions: { spec: fail ? 'fail' : 'pass', quality: fail ? 'fail' : 'pass' }, summary: fail ? 'needs repair' : 'ok', findings: fail ? [{ id: 'f1', severity: 'high', message: 'broken calc', evidenceRefs: ['calc.js'] }] : [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest },
        attempt: { runId: 'review-run', attemptId: `review-${calls}` },
        fresh: true,
      };
    },
  };
  const engine = new WorkflowEngine({ agentDir, ...(options.reviewer === 'none' ? {} : { reviewer }) });
  return { root, project, agentDir, engine, definition, getReviews: () => calls };
}

test('[T07] Simple Inline Feature: real Red/Green, fresh review, G5 and durable finalization', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    const enter = await f.engine.advance(run);
    assert.equal(enter.action, 'awaiting-submit');
    const discover = await f.engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(discover.action, 'awaiting-submit');
    assert.equal(discover.run.cursor.step, 'red');
    const red = await f.engine.submit(run, { phase: 'red' });
    assert.equal(red.action, 'awaiting-submit');
    assert.equal(red.run.cursor.step, 'green');
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await f.engine.submit(run, { phase: 'green' });
    assert.equal(green.action, 'completed', JSON.stringify(green));
    assert.equal(green.run.status, 'completed');
    assert.equal(green.run.checkRecords.filter((record) => record.phase === 'red').length, 1);
    assert.ok(green.run.checkRecords.filter((record) => record.phase === 'green').length >= 1);
    assert.ok(green.run.checkRecords.filter((record) => record.phase === 'integration').length >= 1);
    assert.equal(f.getReviews(), 2);
    assert.ok(green.run.terminal?.snapshotDigest);
    assert.ok(Array.isArray(green.run.acceptanceEvidence));
    const acceptanceBindings = green.run.acceptanceEvidence ?? [];
    const binding = acceptanceBindings.find((entry) => entry.acceptanceId === 'add(1,2) is 3');
    assert.ok(binding, JSON.stringify(acceptanceBindings));
    assert.equal(binding.verified, true);
    assert.equal(binding.snapshotDigest, green.run.terminal?.snapshotDigest);
    assert.ok(binding.checkIds.includes('unit'));
    assert.ok(binding.checkIds.includes('integration'));
    assert.ok(binding.evidenceRefs.length >= 3);
    const restored = f.engine.load(green.run.id);
    assert.equal(restored?.status, 'completed');
    assert.equal(restored?.terminal?.snapshotDigest, green.run.terminal?.snapshotDigest);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[P1-03] completed state cannot bypass acceptance evidence binding with unconfirmed check evidence', async () => {
  const f = fixture();
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await f.engine.advance(run);
    await f.engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    await f.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const completed = await f.engine.submit(run, { phase: 'green' });
    assert.equal(completed.action, 'completed', JSON.stringify(completed));
    const state = f.engine.load(run.id)!;
    state.status = 'running';
    state.cursor = { ...state.cursor, step: 'enter' };
    delete state.terminal;
    delete state.acceptanceEvidence;
    const greenIndex = state.checkRecords.findIndex((record) => record.phase === 'green' && record.passed);
    assert.ok(greenIndex >= 0);
    state.checkRecords[greenIndex] = { ...state.checkRecords[greenIndex]!, evidence: { ...state.checkRecords[greenIndex]!.evidence, cleanup: 'unknown' } };
    const result = await f.engine.advance(state);
    assert.notEqual(result.action, 'completed');
    assert.match(result.run.blockReason ?? result.reason ?? '', /ACCEPTANCE_EVIDENCE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5/Q12/P1] phase:green build check runs without a Red baseline', async () => {
  const f = fixture({ extraChecks: { build: { id: 'build', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'build', phase: 'green', dispatchInputs: [] } } });
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await f.engine.advance(run);
    await f.engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    await f.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await f.engine.submit(run, { phase: 'green' });
    assert.equal(green.action, 'completed', JSON.stringify(green));
    assert.ok(green.run.checkRecords.some((record) => record.phase === 'green' && record.checkId === 'build' && record.passed));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T07] review failure triggers bounded repair then fresh review completes', async () => {
  const f = fixture({ reviewer: 'fail-once' });
  try {
    const run = f.engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await f.engine.advance(run);
    await f.engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    await f.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const afterGreen = await f.engine.submit(run, { phase: 'green' });
    assert.equal(afterGreen.action, 'awaiting-submit');
    assert.equal(afterGreen.run.status, 'repairing');
    const repaired = await f.engine.submit(afterGreen.run, { phase: 'green' });
    assert.equal(repaired.action, 'completed', JSON.stringify(repaired));
    assert.equal(repaired.run.repairs, 1);
    assert.ok(f.getReviews() >= 3);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T07] Red not observed, missing reviewer, scope commit violation and repair limit cannot complete', async () => {
  const noChecks = fixture({ checks: false });
  try {
    assert.throws(() => noChecks.engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: noChecks.definition as never }, risk: 'simple', root: noChecks.project, allowedPaths: ['calc.js'] }), /CHECK_MANIFEST_REQUIRED/u);
  } finally { rmSync(noChecks.root, { recursive: true, force: true }); }

  const redNotObserved = fixture();
  try {
    const run = redNotObserved.engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: redNotObserved.definition as never }, risk: 'simple', root: redNotObserved.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 1 });
    await redNotObserved.engine.advance(run);
    await redNotObserved.engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    writeFileSync(path.join(redNotObserved.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const firstRed = await redNotObserved.engine.submit(run, { phase: 'red' });
    assert.notEqual(firstRed.action, 'completed');
    assert.equal(firstRed.run.cursor.step, 'red');
    const secondRed = await redNotObserved.engine.submit(firstRed.run, { phase: 'red' });
    assert.equal(secondRed.action, 'blocked');
    assert.match(secondRed.run.blockReason ?? '', /RED_ASSERTION_NOT_OBSERVED|PREMATURE_CODE_CHANGE/u);
  } finally { rmSync(redNotObserved.root, { recursive: true, force: true }); }

  const noReviewer = fixture({ reviewer: 'none' });
  try {
    const run = noReviewer.engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: noReviewer.definition as never }, risk: 'simple', root: noReviewer.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await noReviewer.engine.advance(run);
    await noReviewer.engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await noReviewer.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(noReviewer.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await noReviewer.engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /REVIEWER_UNAVAILABLE/u);
  } finally { rmSync(noReviewer.root, { recursive: true, force: true }); }

  const scope = fixture();
  try {
    const run = scope.engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: scope.definition as never }, risk: 'simple', root: scope.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await scope.engine.advance(run);
    await scope.engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await scope.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(scope.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    writeFileSync(path.join(scope.project, 'outside.txt'), 'out of scope\n');
    const git = (...args: string[]) => execFileSync('git', ['-C', scope.project, ...args], { encoding: 'utf8' });
    git('add', 'outside.txt'); git('commit', '-q', '-m', 'out of scope');
    const result = await scope.engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /SCOPE_VIOLATION/u);
  } finally { rmSync(scope.root, { recursive: true, force: true }); }
});

test('[T07/R3] host managed Simple flow: preauth G0, guarded writes, submit Red/Green, finalize', async () => {
  const { makeTestHost } = await import('./host-helpers.ts');
  const h = makeTestHost({
    deps: {
      reviewer: {
        async review(input) {
          return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'review-run', attemptId: `review-${Date.now()}` }, fresh: true };
        },
      },
    },
  });
  const project = h.project;
  const agentDir = h.agentDir;
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 'r3@example.test'); git('config', 'user.name', 'R3');
    mkdirSync(path.join(project, 'test'), { recursive: true });
    writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
    writeFileSync(path.join(project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
    git('add', '.'); git('commit', '-q', '-m', 'fixture');
    writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: { id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' }, regression: { id: 'calc-add', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] } },
      integration: { id: 'integration', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' } },
    }, null, 2));
    writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['calc.js', 'test/**'], maxRisk: 'simple' }] }, null, 2));
    h.start(true);
    await h.command('use', 'feature');
    h.input('rpc', 'fix add');
    const injected = await h.before();
    assert.match(String(injected.systemPrompt), /run=.* stage=discover/u);
    assert.equal(h.toolCall('write'), undefined);
    const submitted = await h.tool({ action: 'submit', content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(submitted.isError, false, JSON.stringify(submitted));
    assert.equal(h.toolCall('write', { path: 'calc.js', content: 'x' }), undefined);
    const outOfScopeWrite = h.toolCall('write', { path: 'outside.txt', content: 'x' });
    assert.equal(outOfScopeWrite?.block, true);
    assert.match(String(outOfScopeWrite?.reason ?? ''), /G0 allowedPaths|inline write path|scope/iu);
    const outsideRootWrite = h.toolCall('write', { path: path.join(path.dirname(project), 'outside.txt'), content: 'x' });
    assert.equal(outsideRootWrite?.block, true);
    const missingPathWrite = h.toolCall('write', { content: 'x' });
    assert.equal(missingPathWrite?.block, true);
    const nativeBash = h.toolCall('bash', { command: 'echo x > calc.js' });
    assert.equal(nativeBash, undefined);
    const red = await h.tool({ action: 'submit', phase: 'red' });
    assert.equal(red.isError, false, JSON.stringify(red));
    writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await h.tool({ action: 'submit', phase: 'green' });
    assert.equal(green.isError, false, JSON.stringify(green));
    const greenPayload = JSON.parse(green.content[0].text);
    assert.equal(greenPayload.status, 'completed');
    // One-shot explicit run completed: Native restores unrestricted tools.
    assert.equal(h.toolCall('write'), undefined);
  } finally {
    rmSync(path.dirname(agentDir), { recursive: true, force: true });
  }
});

test('[T07] review digest mismatch, snapshot mutation during review and attempt reuse block completion', async () => {
  const base = fixture();
  try {
    let mode: 'mismatch' | 'mutate' | 'reuse' = 'mismatch';
    let sameAttempt = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        if (mode === 'mismatch') {
          return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: 'f'.repeat(64) }, attempt: { runId: 'r', attemptId: `a-${++sameAttempt}` }, fresh: true };
        }
        if (mode === 'mutate') {
          writeFileSync(path.join(base.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n// mutated during review\n');
          return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `a-${++sameAttempt}` }, fresh: true };
        }
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: 'same-attempt' }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir: base.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: base.definition as never }, risk: 'simple', root: base.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(base.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const mismatch = await engine.submit(run, { phase: 'green' });
    assert.equal(mismatch.action, 'blocked');
    assert.match(mismatch.run.blockReason ?? '', /REVIEW_PACKAGE_DIGEST_MISMATCH/u);
  } finally { rmSync(base.root, { recursive: true, force: true }); }

  const mutation = fixture();
  try {
    let calls = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        calls += 1;
        writeFileSync(path.join(mutation.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n// drift\n');
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `m-${calls}` }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir: mutation.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: mutation.definition as never }, risk: 'simple', root: mutation.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(mutation.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /REVIEW_SNAPSHOT_DRIFT/u);
  } finally { rmSync(mutation.root, { recursive: true, force: true }); }

  const reuse = fixture();
  try {
    let calls = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        calls += 1;
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: 'same-attempt' }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir: reuse.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: reuse.definition as never }, risk: 'simple', root: reuse.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(reuse.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /REVIEW_ATTEMPT_REUSED/u);
  } finally { rmSync(reuse.root, { recursive: true, force: true }); }
});

test('[T04/R3] Plan and off block workflow submit during active managed run', async () => {
  const { makeTestHost } = await import('./host-helpers.ts');
  const h = makeTestHost({ deps: { reviewer: { async review(input) { return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `p-${Date.now()}` }, fresh: true }; } } } });
  try {
    const project = h.project; const agentDir = h.agentDir;
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 'r3@example.test'); git('config', 'user.name', 'R3');
    mkdirSync(path.join(project, 'test'), { recursive: true });
    writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
    writeFileSync(path.join(project, 'test', 'calc.mjs'), 'process.exit(1);\n');
    git('add', '.'); git('commit', '-q', '-m', 'fixture');
    writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: { id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' }, regression: { id: 'calc-add', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] } },
      integration: { id: 'integration', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' } },
    }));
    writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['calc.js', 'test/**'], maxRisk: 'simple' }] }));
    h.start(true); await h.command('use', 'feature'); h.input('rpc', 'fix add'); h.before();
    await h.command('plan', 'on');
    const blocked = await h.tool({ action: 'submit', content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /plan mode/u);
    await h.command('plan', 'off');
    // Without UI confirmation, off must not silently leave an active run behind.
    await h.command('off', '');
    assert.ok(h.notifications.some((message) => message.includes('must be paused/cancelled before off')));
    const keptStates = readdirSync(path.join(agentDir, 'workflows', 'v3', 'runs'))
      .map((name) => JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'v3', 'runs', name, 'state.json'), 'utf8')).state as { status?: string });
    assert.ok(keptStates.some((item) => item.status !== 'cancelled'));
    assert.equal(h.toolCall('write'), undefined);
    // With explicit user confirmation, off cancels/reconciles the active run and restores Native.
    h.ctx.ui = { notify() {}, setStatus() {}, async select(_title, options) { return options[0]; } };
    await h.command('off', '');
    const offBlocked = await h.tool({ action: 'submit', content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    // After explicit cancel+off, the active run is terminal and Native has unrestricted tools.
    assert.equal(h.toolCall('write'), undefined);
    assert.equal(JSON.parse(String(offBlocked.content?.[0]?.text ?? '{}')).status, 'cancelled');
    const runDirs = readdirSync(path.join(agentDir, 'workflows', 'v3', 'runs'));
    const states = runDirs.map((name) => JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'v3', 'runs', name, 'state.json'), 'utf8')).state as { status?: string });
    assert.ok(states.some((item) => item.status === 'cancelled'));
  } finally { rmSync(path.dirname(h.agentDir), { recursive: true, force: true }); }
});

test('[T07/R3] variant budget maxRepairRounds and finalize lease contention block completion', async () => {
  const budgeted = fixture();
  try {
    const baseDefinition = JSON.parse(JSON.stringify(budgeted.definition)) as typeof budgeted.definition;
    const definition = baseDefinition.execution === 'managed' && baseDefinition.variants.simple !== undefined
      ? { ...baseDefinition, variants: { ...baseDefinition.variants, simple: { ...baseDefinition.variants.simple, budget: { maxDelegations: 16, maxRepairRounds: 0, maxParallel: 1 } } } }
      : baseDefinition;
    const engine = new WorkflowEngine({ agentDir: budgeted.agentDir, reviewer: { async review(input) { return { raw: { version: 1, verdict: 'fail', dimensions: { spec: 'fail', quality: 'fail' }, summary: 'fail', findings: [{ id: 'f1', severity: 'high', message: 'nope', evidenceRefs: [] }], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `b-${Date.now()}` }, fresh: true }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: definition as never }, risk: 'simple', root: budgeted.project, allowedPaths: ['calc.js', 'test/**'] });
    assert.equal(run.maxRepairs, 0);
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(budgeted.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /REPAIR_LIMIT/u);
  } finally { rmSync(budgeted.root, { recursive: true, force: true }); }

  const locked = fixture();
  try {
    const engine = new WorkflowEngine({ agentDir: locked.agentDir, reviewer: { async review(input) { return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `l-${Date.now()}` }, fresh: true }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: locked.definition as never }, risk: 'simple', root: locked.project, allowedPaths: ['calc.js', 'test/**'] });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(locked.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const lockDir = path.join(locked.agentDir, 'workflows', 'v3', 'runs', run.id);
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(path.join(lockDir, 'finalize.lock'), 'busy\n');
    const result = await engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /FINALIZE_LEASE_BUSY/u);
  } finally { rmSync(locked.root, { recursive: true, force: true }); }
});

test('[R3] G5 snapshot mutation after final review and rejected-attempt reuse are blocked', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        calls += 1;
        const result = { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `g5-${calls}` }, fresh: true };
        if (calls === 2) writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n// mutated after review\n');
        return result;
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /REVIEW_SNAPSHOT_DRIFT/u);
    assert.ok(result.run.rejectedReviewAttempts.length >= 1);
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const reuse = fixture();
  try {
    let calls = 0;
    let firstMismatch = true;
    const reviewer: ReviewerPort = {
      async review(input) {
        calls += 1;
        if (firstMismatch) {
          firstMismatch = false;
          return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: 'f'.repeat(64) }, attempt: { runId: 'r', attemptId: 'reject-1' }, fresh: true };
        }
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: 'reject-1' }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir: reuse.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: reuse.definition as never }, risk: 'simple', root: reuse.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(reuse.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await engine.submit(run, { phase: 'green' });
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /REVIEW_PACKAGE_DIGEST_MISMATCH/u);
    assert.equal(calls, 1);
  } finally { rmSync(reuse.root, { recursive: true, force: true }); }
});

test('[H5/Q12] Red to Green test-file/assertion change is rejected and requires fresh Red', async () => {
  const f = fixture();
  try {
    const originalTest = readFileSync(path.join(f.project, 'test', 'calc.mjs'), 'utf8');
    const run = f.engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await f.engine.advance(run);
    await f.engine.submit(run, { content: { goal: 'fix add', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await f.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'test', 'calc.mjs'), "import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\nok 1 - calc adds\\n1..1\\n');\nprocess.exit(0);\n");
    const weakened = await f.engine.submit(run, { phase: 'green' });
    assert.equal(weakened.action, 'awaiting-submit');
    assert.match(weakened.reason ?? '', /REGRESSION_INPUT_CHANGED:unit/u);
    assert.equal(weakened.run.cursor.step, 'red');
    assert.equal(weakened.run.checkRecords.some((record) => record.phase === 'green' && record.passed), false);

    const rebuiltTest = originalTest.replace('const ok =', '// rebuilt red input\nconst ok =');
    writeFileSync(path.join(f.project, 'test', 'calc.mjs'), rebuiltTest);
    const freshRed = await f.engine.submit(weakened.run, { phase: 'red' });
    assert.equal(freshRed.action, 'awaiting-submit');
    assert.equal(freshRed.run.cursor.step, 'green');
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await f.engine.submit(freshRed.run, { phase: 'green' });
    assert.equal(green.action, 'completed', JSON.stringify(green));
    assert.equal(green.run.checkRecords.filter((record) => record.phase === 'red' && record.checkId === 'unit' && record.passed).length, 2);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5/P2-1] trailing artifact review does not bypass earlier changeset review snapshot binding', async () => {
  const f = fixture();
  try {
    const definition = structuredClone(f.definition);
    const simple = (definition as unknown as { variants: { simple: { stages: unknown[] } } }).variants.simple;
    simple.stages = [
      ...simple.stages.slice(0, -1),
      { id: 'drift', kind: 'agent', agent: 'main', task: 'drift', output: { id: 'drift-report', type: 'report' } },
      { id: 'audit-review', kind: 'review', agent: 'reviewer', target: 'req' },
      { id: 'done', kind: 'complete' },
    ];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: {
      async review(input) {
        return {
          raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target])], reviewedPackageDigest: input.packageDigest },
          attempt: { runId: 'artifact-review', attemptId: `${input.stageId}-${Date.now()}-${Math.random()}` }, fresh: true,
        };
      },
    } });
    const run = engine.create({ sessionId: 's1', goal: 'drift final snapshot', loaded: { id: 'feature', definition: definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 0 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'drift final snapshot', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await engine.submit(run, { phase: 'green' });
    assert.equal(green.run.cursor.stageId, 'drift', JSON.stringify(green));
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; } // drift\n');
    const drifted = await engine.submit(green.run, { content: { body: 'drift report', coverage: ['req'], evidenceRefs: [] } });
    assert.equal(drifted.action, 'blocked');
    assert.match(drifted.run.blockReason ?? '', /FINAL_REVIEW_SNAPSHOT_DRIFT/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5/Q13] fresh:false review is recorded as rejected attempt and cannot be reused', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        calls += 1;
        return {
          raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest },
          attempt: { runId: 'fresh-run', attemptId: 'attempt-1' },
          fresh: false,
        };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: f.definition as never }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'], maxRepairs: 1 });
    await engine.advance(run);
    await engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(f.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const first = await engine.submit(run, { phase: 'green' });
    assert.equal(first.action, 'awaiting-submit');
    assert.match(first.reason ?? '', /REVIEW_NOT_FRESH/u);
    assert.equal(first.run.reviews.length, 0);
    assert.equal(first.run.rejectedReviewAttempts.some((entry) => entry.attemptId === 'attempt-1'), true);

    const second = await engine.submit(first.run, { phase: 'green' });
    assert.equal(second.action, 'blocked');
    assert.match(second.run.blockReason ?? '', /REPAIR_LIMIT:REVIEW_ATTEMPT_REUSED/u);
    assert.equal(second.run.reviews.length, 0);
    assert.equal(calls, 2);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
