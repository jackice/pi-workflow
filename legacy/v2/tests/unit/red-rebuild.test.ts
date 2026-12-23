import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { rebuildPredecessorRed, RedRebuildError } from '../../src/execution/red-rebuild.ts';
import type { CheckDefinition } from '../../src/evidence/check.ts';

const fixtures = path.resolve('tests/fixtures/checks');
const check: CheckDefinition = {
  id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1],
  purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'],
  report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' },
  regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] },
};

function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'rebuild-'));
  cpSync(path.join(fixtures, 'node'), dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'h3@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'H3'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  return { dir, baseOid: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('[H3-04] predecessor Red is rebuilt in a temp tree without touching current delivery', async () => {
  const env = repo();
  const temp = mkdtempSync(path.join(tmpdir(), 'rebuild-temp-'));
  rmSync(temp, { recursive: true, force: true });
  try {
    const current = readFileSync(path.join(env.dir, 'calc.js'), 'utf8');
    writeFileSync(path.join(env.dir, 'calc.js'), 'export const add = (a, b) => a + b + 0;\n');
    const before = readFileSync(path.join(env.dir, 'calc.js'), 'utf8');
    const result = await rebuildPredecessorRed({
      repoRoot: env.dir,
      baseOid: env.baseOid,
      tempWorktree: temp,
      productionFiles: [{ path: 'calc.js', content: current }],
      testFiles: [{ path: 'test.mjs', content: readFileSync(path.join(env.dir, 'test.mjs'), 'utf8') }],
      check,
    });
    assert.equal(result.red.exitCode, 1);
    assert.equal(result.red.cleanup, 'confirmed');
    assert.equal(result.currentTreeUnchanged, true);
    assert.equal(readFileSync(path.join(env.dir, 'calc.js'), 'utf8'), before);
    assert.equal(existsSync(temp), false);
  } finally {
    env.cleanup();
  }
});

test('[H3-04] rebuild rejects unsafe paths before creating the temp tree', async () => {
  const env = repo();
  const temp = mkdtempSync(path.join(tmpdir(), 'rebuild-bad-'));
  rmSync(temp, { recursive: true, force: true });
  try {
    await assert.rejects(rebuildPredecessorRed({
      repoRoot: env.dir, baseOid: env.baseOid, tempWorktree: temp,
      productionFiles: [{ path: '../escape', content: 'x' }], testFiles: [], check,
    }), (error: unknown) => error instanceof RedRebuildError && error.code === 'UNSAFE_PATH');
    assert.equal(existsSync(temp), false);
  } finally {
    env.cleanup();
  }
});
