import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition } from '../../src/workflow/schema.ts';

test('[H6/Q18] completed run never auto-commits or pushes and preserves uncommitted delivery diff', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'q18-git-'));
  const project = path.join(root, 'project');
  const remote = path.join(root, 'remote.git');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'test'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  execFileSync('git', ['init', '--bare', '-q', remote]);
  git('init', '-q');
  git('config', 'user.email', 'q18@example.test');
  git('config', 'user.name', 'Q18');
  writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
  writeFileSync(path.join(project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  const baseHead = git('rev-parse', 'HEAD').trim();
  git('remote', 'add', 'origin', remote);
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
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/feature.yaml'), 'utf8')));
  let reviewCalls = 0;
  const reviewer: ReviewerPort = {
    async review(input) {
      reviewCalls += 1;
      const coverage = [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target])];
      return {
        raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage, reviewedPackageDigest: input.packageDigest },
        attempt: { runId: 'q18-review', attemptId: `q18-${reviewCalls}` }, fresh: true,
      };
    },
  };
  try {
    const engine = new WorkflowEngine({ agentDir, reviewer });
    const run = engine.create({ sessionId: 'q18', goal: 'fix add', loaded: { id: 'feature', definition: definition as never }, risk: 'simple', root: project, allowedPaths: ['calc.js', 'test/**'] });
    await engine.advance(run);
    const discovered = await engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(discovered.action, 'awaiting-submit');
    const red = await engine.submit(run, { phase: 'red' });
    assert.equal(red.action, 'awaiting-submit');
    writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    const green = await engine.submit(run, { phase: 'green' });
    assert.equal(green.action, 'completed', JSON.stringify(green));
    assert.equal(green.run.terminal?.changedPaths.includes('calc.js'), true);
    assert.equal(git('rev-parse', 'HEAD').trim(), baseHead);
    assert.equal(existsSync(path.join(remote, 'refs', 'heads', 'main')), false);
    assert.deepEqual(execFileSync('git', ['--git-dir', remote, 'for-each-ref'], { encoding: 'utf8' }).trim(), '');
    assert.match(git('status', '--porcelain'), /M calc\.js/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
