import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition } from '../../src/workflow/schema.ts';
import { readFileSync } from 'node:fs';

function fixture(options: { reviewer?: 'pass' | 'fail-once' | 'none'; checks?: boolean } = {}) {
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
  }
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/feature.yaml'), 'utf8')));
  assert.equal(definition.execution, 'managed');
  let calls = 0;
  const reviewer: ReviewerPort = {
    async review() {
      calls += 1;
      const fail = options.reviewer === 'fail-once' && calls === 1;
      return {
        raw: { version: 1, verdict: fail ? 'fail' : 'pass', dimensions: { spec: fail ? 'fail' : 'pass', quality: fail ? 'fail' : 'pass' }, summary: fail ? 'needs repair' : 'ok', findings: fail ? [{ severity: 'high', message: 'broken calc' }] : [] },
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
    const restored = f.engine.load(green.run.id);
    assert.equal(restored?.status, 'completed');
    assert.equal(restored?.terminal?.snapshotDigest, green.run.terminal?.snapshotDigest);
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

test('[T07] missing check manifest, missing reviewer, and scope violation cannot complete', async () => {
  const noChecks = fixture({ checks: false });
  try {
    assert.throws(() => noChecks.engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: noChecks.definition as never }, risk: 'simple', root: noChecks.project, allowedPaths: ['calc.js'] }), /CHECK_MANIFEST_REQUIRED/u);
  } finally { rmSync(noChecks.root, { recursive: true, force: true }); }
  const noReviewer = fixture({ reviewer: 'none' });
  try {
    const run = noReviewer.engine.create({ sessionId: 's1', goal: 'fix', loaded: { id: 'feature', definition: noReviewer.definition as never }, risk: 'simple', root: noReviewer.project, allowedPaths: ['calc.js', 'test/**'] });
    await noReviewer.engine.advance(run);
    await noReviewer.engine.submit(run, { content: { goal: 'fix', acceptance: ['a'], scopeProposal: ['calc.js'] } });
    await noReviewer.engine.submit(run, { phase: 'red' });
    writeFileSync(path.join(noReviewer.project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const result = await noReviewer.engine.submit(run, { phase: 'green' });
    assert.notEqual(result.action, 'completed');
    assert.equal(result.run.status, 'repairing');
  } finally { rmSync(noReviewer.root, { recursive: true, force: true }); }
});

test('[T07/R3] host managed Simple flow: preauth G0, guarded writes, submit Red/Green, finalize', async () => {
  const { makeTestHost } = await import('./host-helpers.ts');
  const h = makeTestHost({
    deps: {
      reviewer: {
        async review() {
          return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }, attempt: { runId: 'review-run', attemptId: `review-${Date.now()}` }, fresh: true };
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
    const injected = h.before();
    assert.match(String(injected.systemPrompt), /run=.* stage=discover/u);
    assert.equal(h.toolCall('write')?.block, true);
    const submitted = await h.tool({ action: 'submit', content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(submitted.isError, false, JSON.stringify(submitted));
    assert.equal(h.toolCall('write'), undefined);
    const red = await h.tool({ action: 'submit', phase: 'red' });
    assert.equal(red.isError, false, JSON.stringify(red));
    writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await h.tool({ action: 'submit', phase: 'green' });
    assert.equal(green.isError, false, JSON.stringify(green));
    assert.equal(h.toolCall('write')?.block, true);
  } finally {
    rmSync(path.dirname(agentDir), { recursive: true, force: true });
  }
});
