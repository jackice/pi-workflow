import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { CheckDefinition } from '../../src/evidence/check.ts';
import { runInlineCoding } from '../../src/execution/inline-coding.ts';

const fixtures = path.resolve('tests/fixtures/checks');

function repo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'inline-'));
  cpSync(path.join(fixtures, 'node'), dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'h2@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'H2'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  return dir;
}

const check: CheckDefinition = {
  id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1],
  purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'],
  report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' },
  regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] },
};

test('[H2-03] inline coding completes with real red, native fix, green and scope', async () => {
  const dir = repo();
  try {
    const result = await runInlineCoding({
      root: dir, check, expectedCase: 'add-positive', allowedPaths: ['calc.js', 'calc.fixed.js'],
      executable: process.execPath, envDigest: 'env',
      applyFix: () => writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js'))),
    });
    assert.equal(result.status, 'completed', JSON.stringify(result.reasons));
    assert.equal(result.red?.exitCode, 1);
    assert.equal(result.green?.exitCode, 0);
    assert.equal(result.binding?.testInputs.entries[0]?.path, 'test.mjs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-03] weakened test input invalidates the binding before green', async () => {
  const dir = repo();
  try {
    const result = await runInlineCoding({
      root: dir, check, expectedCase: 'add-positive', allowedPaths: ['calc.js'],
      executable: process.execPath, envDigest: 'env',
      applyFix: () => {
        writeFileSync(path.join(dir, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { add } from './calc.js';\nassert.ok(add(2, 3));\n");
        writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
      },
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.reasons.includes('TEST_INPUT_DRIFT'), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-03] out-of-scope native edits fail the slice', async () => {
  const dir = repo();
  try {
    const result = await runInlineCoding({
      root: dir, check, expectedCase: 'add-positive', allowedPaths: ['calc.js'],
      executable: process.execPath, envDigest: 'env',
      applyFix: () => {
        writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
        writeFileSync(path.join(dir, 'outside.txt'), 'changed');
      },
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.reasons.includes('SCOPE_VIOLATION'), true);
    assert.deepEqual(result.outOfScope, ['outside.txt']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
