import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { bundledWorkflowsV2, registryManagedDefaults } from '../src/playbooks/defaults-v2.ts';
import { PlaybookRegistry } from '../src/playbooks/schema.ts';
import { builtinPlaybooks } from '../src/playbooks/builtin.ts';
import { WorkflowRegistryV2, CHAT_DIRECT, TRANSLATE_DIRECT, autoWorkflowId } from '../src/registry/v2.ts';

const repo = process.cwd();
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02/a24-matrix');
mkdirSync(evidence, { recursive: true });
const candidate = JSON.parse(readFileSync(path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'), 'utf8'));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: sha256File(path.join(repo, 'bundle/index.js')),
  subagentsBundleSha256: sha256File(path.join(repo, '../pi-subagents/bundle/index.js')),
  gateSha256: sha256File(path.join(repo, '../pi-approval-gate/index.ts')),
};

const workflows = bundledWorkflowsV2();
const catalog = workflows.map((workflow) => ({
  id: workflow.id,
  kind: workflow.kind,
  variants: workflow.kind === 'managed' ? Object.keys(workflow.variants).sort() : [],
  evidenceKinds: (workflow.evidence ?? []).map((entry) => entry.kind).sort(),
}));
const managedDefaults = registryManagedDefaults();
const playbooks = new PlaybookRegistry(builtinPlaybooks());
const registry = new WorkflowRegistryV2({ playbooks, directs: [CHAT_DIRECT, TRANSLATE_DIRECT], managed: managedDefaults });
const managedSelections = [];
for (const entry of managedDefaults) {
  for (const risk of ['simple', 'standard', 'complex']) {
    const selected = registry.select({ selection: { kind: 'explicit', workflowId: `${entry.id}` }, goal: 'fixture', risk });
    managedSelections.push({ workflowId: entry.id, risk, kind: selected.kind, playbookId: selected.kind === 'managed' ? selected.definition.playbook.id : undefined });
  }
}
const directSelections = ['chat', 'translate'].map((workflowId) => {
  const selected = registry.select({ selection: { kind: 'explicit', workflowId }, goal: 'hello' });
  return { workflowId, kind: selected.kind, id: selected.kind === 'direct' ? selected.definition.id : undefined };
});
const autoCases = [
  ['refactor the parser module', 'refactoring'],
  ['optimize performance and benchmark latency', 'performance'],
  ['review this changeset', 'review'],
  ['translate this to French', 'translate'],
  ['hello there', 'chat'],
];
const autoRouting = autoCases.map(([goal, expected]) => ({ goal, expected, actual: autoWorkflowId(goal), pass: autoWorkflowId(goal) === expected }));
const routingResults = ['openai-codex-gpt-6-luna.json', 'openai-codex-gpt-6-1-sol.json'].map((name) => {
  const file = path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02/routing', name);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return { name, passed: parsed.passed, total: parsed.total, failed: parsed.failed?.length, candidateHead: parsed.binding?.candidateHead };
});
const testFiles = ['tests/unit/workflow-catalog-v2.test.ts', 'tests/unit/registry-v2.test.ts', 'tests/unit/playbooks.test.ts', 'tests/unit/policy.test.ts', 'tests/unit/host.test.ts'];
const testRun = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...testFiles], { cwd: repo, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
writeFileSync(path.join(evidence, 'tests.log'), `${testRun.stdout ?? ''}\n${testRun.stderr ?? ''}`);
const expectedManaged = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'];
const checks = {
  eightWorkflows: workflows.length === 8 && ['chat', 'bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'].every((id) => workflows.some((workflow) => workflow.id === id)),
  allManagedVariants: catalog.filter((entry) => entry.kind === 'managed').every((entry) => entry.variants.join(',') === 'complex,simple,standard'),
  managedSelectionsValid: managedSelections.every((entry) => entry.kind === 'managed' && entry.playbookId?.startsWith(`${entry.workflowId}-`)),
  directSelectionsValid: directSelections.every((entry) => entry.kind === 'direct'),
  autoRoutingValid: autoRouting.every((entry) => entry.pass),
  routingModelsValid: routingResults.every((entry) => entry.total === 64 && entry.passed === 64 && entry.failed === 0 && entry.candidateHead === binding.candidateHead),
  testsPassed: testRun.status === 0,
};
const summary = {
  version: 1,
  schema: 'h7-a24-matrix@1',
  generatedAt: new Date().toISOString(),
  binding,
  catalog,
  managedSelections,
  directSelections,
  autoRouting,
  routingResults,
  testFiles,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ allPassed: summary.allPassed, checks }, null, 2));
if (!summary.allPassed) process.exitCode = 1;
