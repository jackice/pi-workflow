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

test('[H4-01] every managed default YAML parses and covers the bundled variants', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { parsePlaybookYaml } = await import('../../src/playbooks/yaml.ts');
  const ids = readdirSync('workflows').filter((file) => file.endsWith('.yaml') && file !== 'chat.yaml').map((file) => parsePlaybookYaml(readFileSync(`workflows/${file}`, 'utf8')).id);
  assert.equal(ids.length, 21);
  assert.deepEqual([...new Set(ids.map((id) => id.replace(/-(simple|standard|complex)$/u, '')))].sort(), ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']);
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
