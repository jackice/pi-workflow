// H7-02 candidate-bound evidence: sdd-host evidence fields definition/report/regression.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidateBundles = resolveCandidateBundles(repo);
const { runSddFromConfig, freezeConfigManifests } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/integrations/sdd-host.ts'));
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'sdd-host-evidence');
mkdirSync(evidence, { recursive: true });
const work = mkdtempSync(path.join(tmpdir(), 'h7-sdd-host-'));
const root = path.join(work, 'repo');
const agentDir = path.join(work, 'agent');
const runDir = path.join(work, 'run');
mkdirSync(root, { recursive: true });
mkdirSync(agentDir, { recursive: true });
mkdirSync(runDir, { recursive: true });
writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
writeFileSync(path.join(root, '.gitignore'), '.test-output/\n');
writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a - b;\n');
writeFileSync(path.join(root, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); } catch (error) { report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); process.exitCode = 1; }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\n");
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: root });
execFileSync('git', ['config', 'user.name', 'h7'], { cwd: root });
execFileSync('git', ['add', '-A'], { cwd: root });
execFileSync('git', ['commit', '-qm', 'base'], { cwd: root });
const unit = { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
const integration = { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs'] };
const specDigest = 'a'.repeat(64);
const planDigest = 'b'.repeat(64);
const scopeDigest = 'c'.repeat(64);
const task = { id: 'task-a', title: 'fix add', briefRef: 'brief', briefDigest: 'd'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['unit'], status: 'pending', round: 1, evidenceIds: [] };
const baseConfig = {
  root,
  tasks: [task],
  checks: { unit },
  specContent: '# spec\n',
  planContent: '# plan\n',
  spec: { ref: 'spec', digest: specDigest },
  plan: { ref: 'plan', digest: planDigest, dependencies: { spec: specDigest } },
  scope: { digest: scopeDigest, revision: 1 },
  allowedPaths: ['calc.js'],
  integrationCheck: integration,
  implementer: 'worker',
  reviewer: 'reviewer',
  objective: 'fix add',
};
const manifests = freezeConfigManifests(baseConfig);
const config = {
  root,
  ...baseConfig,
  plan: { ref: 'plan', digest: planDigest, dependencies: { spec: specDigest, 'check-manifest': manifests.checksDigest } },
};
const approvals = [
  { kind: 'scope', targetDigest: scopeDigest, revision: 1 },
  { kind: 'spec', targetDigest: specDigest, revision: 1 },
  { kind: 'plan', targetDigest: planDigest, revision: 1 },
  { kind: 'check-manifest', targetDigest: manifests.checksDigest, revision: 1 },
];
let taskCalls = 0;
const lease = { async acquire() { return { leaseId: 'lease-sdd', token: 'lease-token', requestId: 'req-sdd', generation: 1 }; }, async release() { return true; } };
const claim = { async acquire() { return { claimRef: 'claim-sdd', token: 'claim-token', workspaceRef: { workspaceId: 'ws-sdd', generation: 1 } }; }, async release() {} };
const result = await runSddFromConfig({
  config,
  agentDir,
  runDir,
  approvals,
  managedCheck: { lease, claim },
  async executeTask(agent, _task, name) {
    taskCalls += 1;
    if (agent === 'worker') {
      if (name.includes('-green-')) writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a + b;\n');
      return { isError: false, text: 'DONE', ref: { runId: `run-${name}`, attemptId: `attempt-${taskCalls}` }, state: 'succeeded', cleanup: 'confirmed' };
    }
    const verdict = { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] };
    return { isError: false, text: JSON.stringify(verdict), ref: { runId: `run-${name}`, attemptId: `attempt-${taskCalls}` }, state: 'succeeded', cleanup: 'confirmed' };
  },
});
const entries = Object.values(result.evidence ?? {});
const checks = {
  statusCompleted: result.status === 'completed',
  taskCallsBounded: taskCalls > 0,
  evidenceHasDefinition: entries.some((entry) => entry.red?.definition?.id === 'unit' && entry.green?.definition?.id === 'unit'),
  evidenceHasReport: entries.some((entry) => entry.red?.report !== undefined && entry.green?.report !== undefined),
  evidenceHasRegression: entries.some((entry) => entry.regression !== undefined),
  evidenceHasRedGreen: entries.some((entry) => entry.red?.exitCode === 1 && entry.green?.exitCode === 0),
};
const report = {
  version: 1,
  schema: 'h7-sdd-host-evidence@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded: candidateBundles.loaded }),
  checks,
  allPassed: Object.values(checks).every(Boolean),
  evidenceEntries: entries.length,
  evidence: Object.fromEntries(Object.entries(result.evidence ?? {}).map(([id, entry]) => [id, {
    redDefinitionId: entry.red?.definition?.id,
    greenDefinitionId: entry.green?.definition?.id,
    redReportPresent: entry.red?.report !== undefined,
    greenReportPresent: entry.green?.report !== undefined,
    regressionPresent: entry.regression !== undefined,
    redExitCode: entry.red?.exitCode,
    greenExitCode: entry.green?.exitCode,
  }])),
  reasons: result.reasons,
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ checks, allPassed: report.allPassed, reasons: result.reasons }, null, 2));
rmSync(work, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
