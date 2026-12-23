import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWorkflowDirectory } from '../../src/workflow/loader.ts';

test('[T01] bundled catalog contains eight v3 workflows with all variants', () => {
  const loaded = loadWorkflowDirectory('workflows');
  assert.deepEqual(loaded.diagnostics, []);
  assert.deepEqual(loaded.definitions.map((entry) => entry.id).sort(), ['bug-fix', 'chat', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']);
  assert.equal(loaded.definitions.filter((entry) => entry.definition.execution === 'managed').length, 7);
  for (const entry of loaded.definitions) {
    if (entry.definition.execution !== 'managed') continue;
    assert.deepEqual(Object.keys(entry.definition.variants).sort(), ['complex', 'simple', 'standard']);
  }
});

test('[T01] canonical v3 workflows parse through the strict loader', () => {
  const loaded = loadWorkflowDirectory('workflows');
  assert.deepEqual(loaded.diagnostics, []);
  assert.equal(loaded.definitions.find((entry) => entry.id === 'chat')?.definition.execution, 'direct');
});
