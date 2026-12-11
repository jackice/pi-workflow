import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadManagedWorkflowOverrides, loadWorkflowDirectory } from '../../src/playbooks/loader.ts';

function yaml(id: string, risk: string, mode = 'writing'): string {
  return `version: 1\nid: ${id}\nmode: ${mode}\nrisk: ${risk}\nstages:\n  - id: draft\n    kind: artifact\n    skill: writing-plans\n    produces: draft\n  - id: done\n    kind: complete\n`;
}

test('[H4-05] YAML family variant set replaces the whole definition', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-loader-'));
  try {
    writeFileSync(path.join(dir, 'writing-simple.yaml'), yaml('writing-simple', 'simple'));
    writeFileSync(path.join(dir, 'writing-standard.yaml'), yaml('writing-standard', 'standard'));
    writeFileSync(path.join(dir, 'writing-complex.yaml'), yaml('writing-complex', 'complex'));
    const loaded = loadWorkflowDirectory(dir);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.id, 'writing');
    assert.deepEqual(Object.keys(loaded[0]?.variants ?? {}).sort(), ['complex', 'simple', 'standard']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('[H4-05] higher-priority directory replaces the whole family', () => {
  const low = mkdtempSync(path.join(tmpdir(), 'wf-low-'));
  const high = mkdtempSync(path.join(tmpdir(), 'wf-high-'));
  try {
    writeFileSync(path.join(low, 'custom-simple.yaml'), yaml('custom-simple', 'simple'));
    writeFileSync(path.join(high, 'custom-simple.yaml'), yaml('custom-simple', 'simple', 'plan'));
    const loaded = loadManagedWorkflowOverrides([low, high]);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.playbook.mode, 'plan');
  } finally { rmSync(low, { recursive: true, force: true }); rmSync(high, { recursive: true, force: true }); }
});

test('[H4-05] duplicate variant and malformed YAML fail closed or isolate', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-bad-'));
  try {
    writeFileSync(path.join(dir, 'feature-simple.yaml'), yaml('feature-simple', 'simple', 'coding'));
    writeFileSync(path.join(dir, 'feature-standard.yaml'), yaml('feature-standard', 'standard', 'coding'));
    writeFileSync(path.join(dir, 'feature-complex.yaml'), yaml('feature-complex', 'complex', 'coding'));
    writeFileSync(path.join(dir, 'broken.yaml'), 'not: [valid');
    const loaded = loadWorkflowDirectory(dir);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.id, 'feature');
    writeFileSync(path.join(dir, 'feature-simple.yaml'), yaml('feature-simple', 'standard', 'coding'));
    assert.throws(() => loadWorkflowDirectory(dir), /RISK_MISMATCH|DUPLICATE/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('[H4-05] registry replace swaps the complete variant set', async () => {
  const { WorkflowRegistryV2 } = await import('../../src/registry/v2.ts');
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-replace-'));
  try {
    writeFileSync(path.join(dir, 'feature-simple.yaml'), yaml('feature-simple', 'simple', 'coding'));
    writeFileSync(path.join(dir, 'feature-standard.yaml'), yaml('feature-standard', 'standard', 'coding'));
    writeFileSync(path.join(dir, 'feature-complex.yaml'), yaml('feature-complex', 'complex', 'coding'));
    const definition = loadWorkflowDirectory(dir)[0]!;
    const registry = new WorkflowRegistryV2({ managed: [definition] });
    const replacement = { ...definition, name: 'Replaced', playbook: { ...definition.playbook, mode: 'writing' as const } };
    registry.replace(replacement);
    const selected = registry.select({ selection: { kind: 'explicit', workflowId: 'feature' }, goal: 'x' });
    assert.equal(selected.kind === 'managed' && selected.definition.name, 'Replaced');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('[H4-05 V06] custom database-migration loads without engine changes', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-custom-'));
  try {
    const coding = (id: string, risk: string) => `version: 1\nid: ${id}\nmode: coding\nrisk: ${risk}\nstages:\n  - id: implement\n    kind: task-loop\n    strategy: inline\n  - id: verify\n    kind: verify\n    scope: integration\n  - id: review\n    kind: review\n    target: changeset\n  - id: done\n    kind: complete\n`;
    writeFileSync(path.join(dir, 'database-migration-simple.yaml'), coding('database-migration-simple', 'simple'));
    writeFileSync(path.join(dir, 'database-migration-standard.yaml'), coding('database-migration-standard', 'standard'));
    const definition = loadWorkflowDirectory(dir)[0]!;
    const { WorkflowRegistryV2 } = await import('../../src/registry/v2.ts');
    const registry = new WorkflowRegistryV2({ managed: [definition] });
    const selected = registry.select({ selection: { kind: 'explicit', workflowId: 'database-migration' }, goal: 'migrate' });
    assert.equal(selected.kind === 'managed' && selected.definition.playbook.mode, 'coding');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('[H4-05 V05/V04] package/global/project precedence and bad override isolation', () => {
  const low = mkdtempSync(path.join(tmpdir(), 'wf-pkg-'));
  const mid = mkdtempSync(path.join(tmpdir(), 'wf-global-'));
  const high = mkdtempSync(path.join(tmpdir(), 'wf-project-'));
  try {
    writeFileSync(path.join(low, 'custom-simple.yaml'), yaml('custom-simple', 'simple', 'writing'));
    writeFileSync(path.join(mid, 'custom-simple.yaml'), yaml('custom-simple', 'simple', 'plan'));
    writeFileSync(path.join(high, 'custom-simple.yaml'), yaml('custom-simple', 'simple', 'coding'));
    assert.equal(loadManagedWorkflowOverrides([low, mid]).at(0)?.playbook.mode, 'plan');
    assert.equal(loadManagedWorkflowOverrides([low, mid, high]).at(0)?.playbook.mode, 'coding');
  } finally { rmSync(low, { recursive: true, force: true }); rmSync(mid, { recursive: true, force: true }); rmSync(high, { recursive: true, force: true }); }
});

test('[H4-05] custom translate Direct YAML replaces the bundled Direct definition', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-direct-'));
  try {
    writeFileSync(path.join(dir, 'translate.yaml'), 'version: 2\nkind: direct\nid: translate\nname: Translate Custom\nreadOnly: true\ninstructions: Translate with project glossary.\n');
    const { WorkflowRegistryV2 } = await import('../../src/registry/v2.ts');
    const { loadWorkflowDirectories } = await import('../../src/playbooks/loader.ts');
    const overrides = loadWorkflowDirectories([dir]);
    const registry = new WorkflowRegistryV2();
    for (const override of overrides) if (override.kind === 'direct') registry.replace(override);
    const selected = registry.select({ selection: { kind: 'explicit', workflowId: 'translate' }, goal: 'x' });
    assert.equal(selected.kind === 'direct' && selected.definition.instructions, 'Translate with project glossary.');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
