import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledWorkflowsV2 } from '../../src/playbooks/defaults-v2.ts';

test('[H4-01] bundled catalog contains eight workflows with explicit variants and evidence', () => {
  const workflows = bundledWorkflowsV2();
  assert.deepEqual(workflows.map((workflow) => workflow.id).sort(), ['bug-fix', 'chat', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']);
  const chat = workflows.find((workflow) => workflow.id === 'chat');
  assert.equal(chat?.kind, 'direct');
  for (const workflow of workflows.filter((entry) => entry.kind === 'managed')) {
    if (workflow.kind !== 'managed') continue;
    assert.deepEqual(Object.keys(workflow.variants).sort(), ['complex', 'simple', 'standard']);
    assert.ok(workflow.evidence.some((entry) => entry.kind === 'review'));
  }
  const perf = workflows.find((workflow) => workflow.id === 'performance');
  assert.equal(perf?.kind === 'managed' && perf.evidence.some((entry) => entry.kind === 'performance'), true);
});

test('[T01] canonical v3 workflows parse through the strict loader', async () => {
  const { loadWorkflowDirectory } = await import('../../src/workflow/loader.ts');
  const loaded = loadWorkflowDirectory('workflows');
  assert.deepEqual(loaded.diagnostics, []);
  assert.deepEqual(loaded.definitions.map((entry) => entry.id).sort(), ['bug-fix', 'chat', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']);
  assert.equal(loaded.definitions.filter((entry) => entry.definition.execution === 'managed').length, 7);
});

test('[H4-05] production managed defaults load feature/refactor/performance/writing/investigation/review', async () => {
  const { registryManagedDefaults } = await import('../../src/playbooks/defaults-v2.ts');
  const { WorkflowRegistryV2 } = await import('../../src/registry/v2.ts');
  const defaults = registryManagedDefaults();
  assert.deepEqual(defaults.map((entry) => entry.id).sort(), ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']);
  const registry = new WorkflowRegistryV2({ managed: defaults });
  const selected = registry.select({ selection: { kind: 'explicit', workflowId: 'writing' }, goal: 'write a doc' });
  assert.equal(selected.kind, 'managed');
  assert.equal(selected.definition.playbook.id, 'writing-standard');
});
