import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02/hc05-check-runner');
mkdirSync(evidence, { recursive: true });
const candidate = JSON.parse(readFileSync(path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'), 'utf8'));
const tarball = path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/packages', candidate.packages.workflow.tarball);
if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${tarball}`);
const root = mkdtempSync(path.join(tmpdir(), 'h7-hc05-'));
try {
  const extract = path.join(root, 'pkg');
  mkdirSync(extract, { recursive: true });
  const { execFileSync } = await import('node:child_process');
  execFileSync('tar', ['-xzf', tarball, '-C', extract]);
  const { runCheck, checkPassed } = await import(path.join(extract, 'package/src/evidence/check-runner.ts'));
  const fixtures = path.join(repo, 'tests/fixtures/checks');
  const copy = (name) => { const dir = mkdtempSync(path.join(tmpdir(), `h7-hc05-${name}-`)); cpSync(path.join(fixtures, name), dir, { recursive: true }); return dir; };
  const checks = {};
  const languages = {};
  const node = copy('node');
  const python = copy('python');
  const rust = copy('rust');
  const java = copy('java');
  try {
    const nodeDef = { id: 'node', argv: [process.execPath, 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
    const nodeRed = await runCheck({ definition: nodeDef, root: node });
    writeFileSync(path.join(node, 'calc.js'), readFileSync(path.join(node, 'calc.fixed.js')));
    const nodeGreen = await runCheck({ definition: nodeDef, root: node });
    languages.node = { redExit: nodeRed.exitCode, greenPassed: checkPassed(nodeGreen, nodeDef.expectedExitCodes), cleanup: nodeRed.cleanup === 'confirmed' && nodeGreen.cleanup === 'confirmed' };
    checks.node = nodeRed.exitCode === 1 && nodeRed.cleanup === 'confirmed' && languages.node.greenPassed && nodeGreen.cleanup === 'confirmed';

    const pythonDef = { id: 'python', argv: ['python3', '-m', 'unittest', '-q', 'test_calc'], cwd: '.', timeoutMs: 30000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'python-add', expectedFailure: 'AssertionError', testInputs: ['test_calc.py'] } };
    const pythonRed = await runCheck({ definition: pythonDef, root: python });
    writeFileSync(path.join(python, 'calc.py'), readFileSync(path.join(python, 'calc.fixed.py')));
    rmSync(path.join(python, '__pycache__'), { recursive: true, force: true });
    const pythonGreen = await runCheck({ definition: pythonDef, root: python });
    languages.python = { redExit: pythonRed.exitCode, greenPassed: checkPassed(pythonGreen, pythonDef.expectedExitCodes), cleanup: pythonRed.cleanup === 'confirmed' && pythonGreen.cleanup === 'confirmed' };
    checks.python = pythonRed.exitCode === 1 && pythonRed.cleanup === 'confirmed' && languages.python.greenPassed && pythonGreen.cleanup === 'confirmed';

    const rustDef = { id: 'rust', argv: ['cargo', 'test', '--offline', '--quiet'], cwd: '.', timeoutMs: 180000, expectedExitCodes: [0], redExpectedExitCodes: [101], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'rust-add', expectedFailure: 'assertion `left == right` failed', testInputs: ['src/lib.rs'] } };
    const rustRed = await runCheck({ definition: rustDef, root: rust });
    writeFileSync(path.join(rust, 'src/lib.rs'), readFileSync(path.join(rust, 'src/lib.fixed.rs')));
    const rustGreen = await runCheck({ definition: rustDef, root: rust });
    languages.rust = { redExit: rustRed.exitCode, greenPassed: checkPassed(rustGreen, rustDef.expectedExitCodes), cleanup: rustRed.cleanup === 'confirmed' && rustGreen.cleanup === 'confirmed' };
    checks.rust = rustRed.exitCode === 101 && rustRed.cleanup === 'confirmed' && languages.rust.greenPassed && rustGreen.cleanup === 'confirmed';

    const compileDef = { id: 'javac', argv: ['javac', 'Calc.java', 'CalcTest.java'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'build', phase: 'green', dispatchInputs: [] };
    const javaDef = { id: 'java', argv: ['java', '-ea', 'CalcTest'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'green', dispatchInputs: [] };
    const javaCompile = await runCheck({ definition: compileDef, root: java });
    const javaRed = await runCheck({ definition: javaDef, root: java });
    writeFileSync(path.join(java, 'Calc.java'), readFileSync(path.join(java, 'Calc.fixed.java')));
    const javaCompile2 = await runCheck({ definition: compileDef, root: java });
    const javaGreen = await runCheck({ definition: javaDef, root: java });
    languages.java = { compileExit: javaCompile.exitCode, redExit: javaRed.exitCode, greenPassed: checkPassed(javaGreen, javaDef.expectedExitCodes), cleanup: javaRed.cleanup === 'confirmed' && javaGreen.cleanup === 'confirmed' };
    checks.java = javaCompile.exitCode === 0 && javaRed.exitCode === 1 && javaCompile2.exitCode === 0 && languages.java.greenPassed && javaRed.cleanup === 'confirmed' && javaGreen.cleanup === 'confirmed';

    const timeoutDir = mkdtempSync(path.join(tmpdir(), 'h7-hc05-timeout-'));
    const timeoutDef = { id: 'timeout', argv: [process.execPath, '-e', 'setTimeout(() => {}, 30000)'], cwd: '.', timeoutMs: 200, expectedExitCodes: [0], purpose: 'smoke', phase: 'green', dispatchInputs: [] };
    const timeout = await runCheck({ definition: timeoutDef, root: timeoutDir });
    rmSync(timeoutDir, { recursive: true, force: true });
    languages.timeout = { timedOut: timeout.timedOut, cleanup: timeout.cleanup };
    checks.timeout = timeout.timedOut === true && timeout.cleanup === 'confirmed';
    checks.cleanup = Object.values(languages).every((entry) => entry.cleanup === true || entry.cleanup === 'confirmed');
  } finally {
    rmSync(node, { recursive: true, force: true });
    rmSync(python, { recursive: true, force: true });
    rmSync(rust, { recursive: true, force: true });
    rmSync(java, { recursive: true, force: true });
  }
  const report = { version: 1, schema: 'h7-hc05@1', generatedAt: new Date().toISOString(), binding: candidateBinding(repo), languages, checks, allPassed: Object.values(checks).every(Boolean) };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: report.allPassed }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
