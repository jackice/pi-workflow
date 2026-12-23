import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/core');

test('[H2-01] core has no host or subagents imports', () => {
  for (const name of readdirSync(core).filter((entry) => entry.endsWith('.ts'))) {
    const source = readFileSync(path.join(core, name), 'utf8');
    assert.equal(/from ['"]@earendil/.test(source), false, `${name} must not import the Pi host`);
    assert.equal(/from ['"]\.\.\/(api|integration|runtime|storage)\//.test(source), false, `${name} must not import host/runtime layers`);
  }
});
