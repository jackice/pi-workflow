import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateCheckDefinition, type CheckDefinition } from '../../src/evidence/check.ts';
import { checkPassed, runCheck } from '../../src/evidence/check-runner.ts';

const fixtures = path.resolve('tests/fixtures/checks');
const nodeCheck = (): CheckDefinition => ({
  id: 'unit', argv: [process.execPath, 'test.mjs'], cwd: '.', timeoutMs: 20000,
  expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
  dispatchInputs: ['calc.js'], regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] },
});

function copy(name: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `check-${name}-`));
  cpSync(path.join(fixtures, name), dir, { recursive: true });
  return dir;
}

test('[H2-03] real Node check runs red then green with process-group cleanup', async () => {
  const dir = copy('node');
  try {
    const definition = nodeCheck();
    const red = await runCheck({ definition, root: dir });
    assert.equal(red.exitCode, 1);
    assert.equal(red.timedOut, false);
    assert.equal(red.cleanup, 'confirmed');
    assert.match(red.stderr, /status.*fail/);
    writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js')));
    const green = await runCheck({ definition, root: dir });
    assert.equal(checkPassed(green, definition.expectedExitCodes), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-03] timeout kills the process group and reports it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'check-timeout-'));
  try {
    const definition: CheckDefinition = {
      id: 'timeout', argv: [process.execPath, '-e', 'setTimeout(() => {}, 30000)'], cwd: '.', timeoutMs: 200,
      expectedExitCodes: [0], purpose: 'smoke', phase: 'green', dispatchInputs: [],
    };
    const result = await runCheck({ definition, root: dir });
    assert.equal(result.timedOut, true);
    assert.equal(result.cleanup, 'confirmed');
    assert.ok(result.endedAt - result.startedAt < 10000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-03] env is allowlisted and shell -c is rejected', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'check-env-'));
  try {
    process.env.H2_SECRET = 'secret';
    const definition: CheckDefinition = {
      id: 'env', argv: [process.execPath, '-e', 'console.log(process.env.H2_SECRET ?? "missing")'], cwd: '.', timeoutMs: 10000,
      expectedExitCodes: [0], purpose: 'smoke', phase: 'green', dispatchInputs: [],
    };
    const result = await runCheck({ definition, root: dir, env: {} });
    assert.equal(result.stdout.trim(), 'missing');
    assert.throws(() => validateCheckDefinition({ ...definition, argv: ['sh', '-c', 'echo x'] }), /shell -c/);
  } finally {
    delete process.env.H2_SECRET;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-03] the same adapter runs Python, Rust and Java fixtures', async () => {
  const python = copy('python');
  const rust = copy('rust');
  const java = copy('java');
  try {
    const pythonCheck: CheckDefinition = {
      id: 'python', argv: ['python3', '-m', 'unittest', '-q', 'test_calc'], cwd: '.', timeoutMs: 30000,
      expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [],
      regression: { id: 'python-add', expectedFailure: 'AssertionError', testInputs: ['test_calc.py'] },
    };
    const pyRed = await runCheck({ definition: pythonCheck, root: python });
    assert.equal(pyRed.exitCode, 1);
    writeFileSync(path.join(python, 'calc.py'), readFileSync(path.join(python, 'calc.fixed.py')));
    rmSync(path.join(python, '__pycache__'), { recursive: true, force: true });
    assert.equal(checkPassed(await runCheck({ definition: pythonCheck, root: python }), pythonCheck.expectedExitCodes), true);

    const rustCheck: CheckDefinition = {
      id: 'rust', argv: ['cargo', 'test', '--offline', '--quiet'], cwd: '.', timeoutMs: 180000,
      expectedExitCodes: [0], redExpectedExitCodes: [101], purpose: 'local-test', phase: 'red-green', dispatchInputs: [],
      regression: { id: 'rust-add', expectedFailure: 'assertion `left == right` failed', testInputs: ['src/lib.rs'] },
    };
    const rustRed = await runCheck({ definition: rustCheck, root: rust });
    assert.equal(rustRed.exitCode, 101);
    writeFileSync(path.join(rust, 'src/lib.rs'), readFileSync(path.join(rust, 'src/lib.fixed.rs')));
    assert.equal(checkPassed(await runCheck({ definition: rustCheck, root: rust }), rustCheck.expectedExitCodes), true);

    const compile: CheckDefinition = { id: 'javac', argv: ['javac', 'Calc.java', 'CalcTest.java'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'build', phase: 'green', dispatchInputs: [] };
    const run: CheckDefinition = { id: 'java', argv: ['java', '-ea', 'CalcTest'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'green', dispatchInputs: [] };
    assert.equal((await runCheck({ definition: compile, root: java })).exitCode, 0);
    assert.equal((await runCheck({ definition: run, root: java })).exitCode, 1);
    writeFileSync(path.join(java, 'Calc.java'), readFileSync(path.join(java, 'Calc.fixed.java')));
    assert.equal((await runCheck({ definition: compile, root: java })).exitCode, 0);
    assert.equal(checkPassed(await runCheck({ definition: run, root: java }), run.expectedExitCodes), true);
  } finally {
    rmSync(python, { recursive: true, force: true });
    rmSync(rust, { recursive: true, force: true });
    rmSync(java, { recursive: true, force: true });
  }
});
