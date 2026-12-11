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
