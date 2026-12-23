import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

test('[T15] production entry graph does not import legacy Playbook/old registry modules', () => {
  const root = process.cwd();
  const index = readFileSync(path.join(root, 'index.ts'), 'utf8');
  assert.match(index, /createV3WorkflowHost/);
  assert.equal(/playbooks|registry\/v2|integrations\/host/.test(index), false);
  const host = readFileSync(path.join(root, 'src/workflow/host.ts'), 'utf8');
  assert.equal(/playbooks|registry\/v2|integrations\/host/.test(host), false);
});
