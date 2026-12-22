import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'hc05-check-runner');
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const tarball = path.join(path.dirname(candidatePath), 'packages', candidate.packages.workflow.tarball);
if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${tarball}`);
const root = mkdtempSync(path.join(tmpdir(), 'h7-hc05-'));
try {
  const extract = path.join(root, 'pkg');
  mkdirSync(extract, { recursive: true });
  const { execFileSync } = await import('node:child_process');
  execFileSync('tar', ['-xzf', tarball, '-C', extract]);
  const loaded = {
    workflow: { path: path.join(extract, 'package/bundle/index.js'), sha256: createHash('sha256').update(readFileSync(path.join(extract, 'package/bundle/index.js'))).digest('hex') },
  };
  const { runCheck, checkPassed } = await import(path.join(extract, 'package/src/evidence/check-runner.ts'));
  const { runInlineCoding } = await import(path.join(extract, 'package/src/execution/inline-coding.ts'));
  const fixtures = path.join(repo, 'tests/fixtures/checks');
  const copy = (name) => { const dir = mkdtempSync(path.join(tmpdir(), `h7-hc05-${name}-`)); cpSync(path.join(fixtures, name), dir, { recursive: true }); return dir; };
  const makeRepo = (files) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'h7-hc05-red-'));
    for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'h7'], { cwd: dir });
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
    return dir;
  };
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

    const go = copy('go');
    const goDef = { id: 'go', argv: ['go', 'test', './...'], cwd: '.', timeoutMs: 120000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'go-add', expectedFailure: 'add-positive', testInputs: ['calc_test.go'] } };
    const goEnv = { HOME: process.env.HOME ?? '', GOCACHE: path.join(go, '.gocache'), GOPATH: path.join(go, '.gopath'), GOFLAGS: '-mod=mod' };
    const goFixed = readFileSync(path.join(go, 'calc.fixed.go'));
    rmSync(path.join(go, 'calc.fixed.go'), { force: true });
    const goRed = await runCheck({ definition: goDef, root: go, env: goEnv });
    writeFileSync(path.join(go, 'calc.go'), goFixed);
    const goGreen = await runCheck({ definition: goDef, root: go, env: goEnv });
    languages.go = { redExit: goRed.exitCode, greenPassed: checkPassed(goGreen, goDef.expectedExitCodes), cleanup: goRed.cleanup === 'confirmed' && goGreen.cleanup === 'confirmed' };
    checks.go = goRed.exitCode === 1 && goRed.cleanup === 'confirmed' && languages.go.greenPassed && goGreen.cleanup === 'confirmed';
    rmSync(go, { recursive: true, force: true });

    const edgeDir = mkdtempSync(path.join(tmpdir(), 'h7-hc05-edge-'));
    mkdirSync(path.join(edgeDir, 'sub'), { recursive: true });
    writeFileSync(path.join(edgeDir, 'sub', 'ok.mjs'), "console.log('ok');\n");
    const cwdRun = await runCheck({ definition: { id: 'cwd', argv: [process.execPath, 'ok.mjs'], cwd: 'sub', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'smoke', phase: 'green', dispatchInputs: [] }, root: edgeDir });
    languages.cwd = { exit: cwdRun.exitCode, cwd: cwdRun.cwd, cleanup: cwdRun.cleanup };
    checks.cwd = cwdRun.exitCode === 0 && cwdRun.cwd === path.join(edgeDir, 'sub') && cwdRun.cleanup === 'confirmed';
    const crash = await runCheck({ definition: { id: 'crash', argv: [process.execPath, '-e', 'process.kill(process.pid,"SIGKILL")'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'smoke', phase: 'green', dispatchInputs: [] }, root: edgeDir });
    languages.signal = { signal: crash.signal, cleanup: crash.cleanup };
    checks.signal = crash.signal === 'SIGKILL' && crash.cleanup === 'confirmed' && !checkPassed(crash, [0]);
    const compileError = await runCheck({ definition: { id: 'compile-error', argv: [process.execPath, '-e', 'throw new Error("compile")'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'build', phase: 'green', dispatchInputs: [] }, root: edgeDir });
    languages.compileError = { exit: compileError.exitCode, cleanup: compileError.cleanup };
    checks.compileError = compileError.exitCode !== 0 && compileError.cleanup === 'confirmed';
    const redFixture = mkdtempSync(path.join(tmpdir(), 'h7-hc05-red-'));
    try {
      const { execFileSync: git } = await import('node:child_process');
      writeFileSync(path.join(redFixture, '.gitignore'), '.test-output/\n');
      writeFileSync(path.join(redFixture, 'calc.js'), 'export const add = (a, b) => a - b;\n');
      writeFileSync(path.join(redFixture, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\ntry { assert.equal(add(2, 3), 5); writeFileSync('.test-output/red.xml', '<testsuite><testcase classname=\"calc\" name=\"add\"></testcase></testsuite>'); } catch (error) { writeFileSync('.test-output/red.xml', '<testsuite><testcase classname=\"calc\" name=\"add\"><failure message=\"Expected values to be strictly equal\">' + String(error.message).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</failure></testcase></testsuite>'); process.exit(1); }\n");
      git('git', ['init', '-q', '-b', 'main'], { cwd: redFixture });
      git('git', ['config', 'user.email', 'h7@example.test'], { cwd: redFixture });
      git('git', ['config', 'user.name', 'h7'], { cwd: redFixture });
      git('git', ['add', '-A'], { cwd: redFixture });
      git('git', ['commit', '-qm', 'base'], { cwd: redFixture });
      const assertionCheck = { id: 'assertion-red', argv: [process.execPath, 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'junit', path: '.test-output/red.xml', expectedCase: 'calc.add' }, regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
      const genuine = await runInlineCoding({ root: redFixture, check: assertionCheck, expectedCase: 'add-positive', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-hc05', applyFix: () => { writeFileSync(path.join(redFixture, 'calc.js'), 'export const add = (a, b) => a + b;\n'); } });
      const compileCheck = { ...assertionCheck, id: 'compile-red', argv: [process.execPath, '-e', 'throw new Error("compile")'], regression: { id: 'compile-case', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
      const compileRed = await runInlineCoding({ root: redFixture, check: compileCheck, expectedCase: 'compile-case', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-hc05', applyFix: () => {} });
      const skipCheck = { ...assertionCheck, id: 'skip-red', argv: [process.execPath, '--test', 'skip.test.mjs'], regression: { id: 'skip-case', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
      writeFileSync(path.join(redFixture, 'skip.test.mjs'), "import test from 'node:test';\ntest('skipped', { skip: true }, () => {});\n");
      const skipRed = await runInlineCoding({ root: redFixture, check: skipCheck, expectedCase: 'skip-case', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-hc05', applyFix: () => {} });
      languages.redContract = { genuine: genuine.status, genuineReasons: genuine.reasons, compile: compileRed.status, compileReasons: compileRed.reasons, skip: skipRed.status, skipReasons: skipRed.reasons, cleanup: genuine.red?.cleanup === 'confirmed' && compileRed.red?.cleanup === 'confirmed' && skipRed.red?.cleanup === 'confirmed' };
      checks.redContract = genuine.status === 'completed' && compileRed.status === 'failed' && compileRed.reasons.includes('RED_ASSERTION_NOT_OBSERVED') && skipRed.status === 'failed' && skipRed.reasons.includes('RED_ASSERTION_NOT_OBSERVED');
      const reportFiles = {
        '.gitignore': '.test-output/\n',
        'calc.js': 'export const add = (a, b) => a - b;\n',
        'test.mjs': "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\ntry { assert.equal(add(2, 3), 5); writeFileSync('.test-output/red.xml', '<testsuite><testcase classname=\"calc\" name=\"add\"></testcase></testsuite>'); } catch (error) { writeFileSync('.test-output/red.xml', '<testsuite><testcase classname=\"calc\" name=\"add\"><failure message=\"Expected values to be strictly equal\">' + String(error.message).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</failure></testcase></testsuite>'); process.exit(1); }\n",
      };
      const reportDir = makeRepo(reportFiles);
      const reportCheck = { ...assertionCheck, id: 'report-red', report: { format: 'junit', path: '.test-output/red.xml', expectedCase: 'calc.add' } };
      const reportPass = await runInlineCoding({ root: reportDir, check: reportCheck, expectedCase: 'add-positive', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-hc05', applyFix: () => { writeFileSync(path.join(reportDir, 'calc.js'), 'export const add = (a, b) => a + b;\n'); } });
      rmSync(reportDir, { recursive: true, force: true });
      const staleDir = makeRepo({ '.gitignore': '.test-output/\n', 'calc.js': 'export const add = (a, b) => a - b;\n', 'test.mjs': 'export {};\n' });
      mkdirSync(path.join(staleDir, '.test-output'), { recursive: true });
      const staleReport = path.join(staleDir, '.test-output', 'red.xml');
      writeFileSync(staleReport, '<testsuite><testcase classname="calc" name="add"><failure message="Expected values to be strictly equal">old</failure></testcase></testsuite>');
      const oldTime = new Date(Date.now() - 5000);
      utimesSync(staleReport, oldTime, oldTime);
      const reportStale = await runInlineCoding({ root: staleDir, check: { ...reportCheck, argv: [process.execPath, '-e', 'process.exit(1)'] }, expectedCase: 'add-positive', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-hc05', applyFix: () => {} });
      rmSync(staleDir, { recursive: true, force: true });
      languages.reportContract = { pass: reportPass.status, passReasons: reportPass.reasons, stale: reportStale.status, staleReasons: reportStale.reasons, cleanup: reportPass.red?.cleanup === 'confirmed' && reportStale.red?.cleanup === 'confirmed' };
      checks.reportContract = reportPass.status === 'completed' && reportStale.status === 'failed' && reportStale.reasons.includes('RED_ASSERTION_NOT_OBSERVED');
    } finally {
      rmSync(redFixture, { recursive: true, force: true });
    }
    writeFileSync(path.join(edgeDir, 'skip.test.mjs'), "import test from 'node:test';\ntest('skipped', { skip: true }, () => {});\ntest('ok', () => {});\n");
    const skip = await runCheck({ definition: { id: 'skip', argv: [process.execPath, '--test', 'skip.test.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'local-test', phase: 'green', dispatchInputs: [] }, root: edgeDir });
    languages.skip = { exit: skip.exitCode, cleanup: skip.cleanup };
    checks.skip = skip.exitCode === 0 && skip.cleanup === 'confirmed';
    rmSync(edgeDir, { recursive: true, force: true });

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
  const report = { version: 1, schema: 'h7-hc05@1', generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { loaded }), languages, checks, allPassed: Object.values(checks).every(Boolean) };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: report.allPassed }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
