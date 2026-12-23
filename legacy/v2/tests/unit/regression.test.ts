import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRegressionBinding, verifyRegressionBinding, RegressionBindingError } from '../../src/evidence/regression.ts';
import type { CheckDefinition } from '../../src/evidence/check.ts';

const check: CheckDefinition = {
  id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 1000, expectedExitCodes: [0], redExpectedExitCodes: [1],
  purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'add-positive', expectedFailure: 'invalid sum', testInputs: ['test.mjs'] },
};

test('[H2-03] regression binding freezes full test bytes and detects weakened assertions', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'binding-'));
  try {
    writeFileSync(path.join(root, 'test.mjs'), "assert.equal(add(2, 3), 5, 'invalid sum');\n");
    const binding = createRegressionBinding({ root, check, expectedCase: 'add-positive', executable: '/node', envDigest: 'env' });
    assert.equal(binding.testInputs.entries[0]?.path, 'test.mjs');
    assert.equal(verifyRegressionBinding({ binding, root, check, executable: '/node', envDigest: 'env' }).valid, true);

    writeFileSync(path.join(root, 'test.mjs'), "assert.ok(add(2, 3));\n");
    const verify = verifyRegressionBinding({ binding, root, check, executable: '/node', envDigest: 'env' });
    assert.equal(verify.valid, false);
    assert.equal(verify.reasons.includes('TEST_INPUT_DRIFT'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[H2-03] logical identity matches across trees while execution identity does not', () => {
  const first = mkdtempSync(path.join(tmpdir(), 'binding-a-'));
  const second = mkdtempSync(path.join(tmpdir(), 'binding-b-'));
  try {
    for (const root of [first, second]) writeFileSync(path.join(root, 'test.mjs'), 'same test\n');
    const a = createRegressionBinding({ root: first, check, expectedCase: 'add-positive', executable: '/node', envDigest: 'env' });
    const b = createRegressionBinding({ root: second, check, expectedCase: 'add-positive', executable: '/node', envDigest: 'env' });
    assert.equal(a.logicalRegressionDigest, b.logicalRegressionDigest);
    assert.notEqual(a.executionIdentityDigest, b.executionIdentityDigest);
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
  }
});

test('[H2-03] missing or symlinked test inputs fail closed', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'binding-missing-'));
  try {
    assert.throws(() => createRegressionBinding({ root, check, expectedCase: 'x', executable: '/node', envDigest: 'env' }), (error: unknown) => error instanceof RegressionBindingError && error.code === 'TEST_INPUT_MISSING');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
