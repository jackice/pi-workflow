import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCheck } from '../../src/evidence/check-runner.ts';
import { greenPassed, redAssertionObserved, type CheckEvidenceView } from '../../src/evidence/check-report.ts';
import type { CheckDefinition } from '../../src/evidence/check.ts';

const baseCheck = (overrides: Partial<CheckDefinition>): CheckDefinition => ({
  id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000,
  expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
  dispatchInputs: [], regression: { id: 'case', expectedFailure: 'EXPECTED_FAILURE', testInputs: ['test.mjs'] },
  ...overrides,
});

test('[H7-05] JUnit report requires unique assertion failure matching expectedFailure', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'h7-report-junit-'));
  try {
    mkdirSync(path.join(dir, '.test-output'), { recursive: true });
    writeFileSync(path.join(dir, 'test.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync('.test-output/red.xml', '<testsuite><testcase classname="auth" name="invalid"><failure message="EXPECTED_FAILURE">stack</failure></testcase></testsuite>');
process.exit(1);
`);
    const check = baseCheck({ report: { format: 'junit', path: '.test-output/red.xml', expectedCase: 'auth.invalid' } });
    const evidence = await runCheck({ definition: check, root: dir });
    assert.equal(redAssertionObserved(evidence, check), true);
    writeFileSync(path.join(dir, '.test-output/red.xml'), '<testsuite><testcase classname="auth" name="invalid"><skipped/></testcase></testsuite>');
    const skipped = await runCheck({ definition: { ...check, argv: [process.execPath, '-e', 'process.exit(1)'] }, root: dir });
    assert.equal(redAssertionObserved(skipped, check), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H7-05] TAP and JSON reports reject error/skip/stale/ambiguous cases', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'h7-report-tap-'));
  try {
    mkdirSync(path.join(dir, '.test-output'), { recursive: true });
    const tapCheck = baseCheck({ report: { format: 'tap', path: '.test-output/red.tap', expectedCase: 'case' } });
    writeFileSync(path.join(dir, 'tap.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync('.test-output/red.tap', 'TAP version 13\\nnot ok 1 - case\\n# EXPECTED_FAILURE\\n');
process.exit(1);
`);
    const tapEvidence = await runCheck({ definition: { ...tapCheck, argv: [process.execPath, 'tap.mjs'] }, root: dir });
    assert.equal(redAssertionObserved(tapEvidence, tapCheck), true);

    const jsonCheck = baseCheck({ report: { format: 'json', path: '.test-output/red.json', expectedCase: 'case' } });
    writeFileSync(path.join(dir, 'json.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync('.test-output/red.json', JSON.stringify([{ name: 'case', status: 'error', message: 'EXPECTED_FAILURE' }]));
process.exit(1);
`);
    const errorEvidence = await runCheck({ definition: { ...jsonCheck, argv: [process.execPath, 'json.mjs'] }, root: dir });
    assert.equal(redAssertionObserved(errorEvidence, jsonCheck), false);

    const ambiguousCheck = baseCheck({ report: { format: 'junit', path: '.test-output/amb.xml', expectedCase: 'case' } });
    writeFileSync(path.join(dir, 'amb.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync('.test-output/amb.xml', '<testsuite><testcase name="case-one"><failure message="EXPECTED_FAILURE"/></testcase><testcase name="case-two"><failure message="EXPECTED_FAILURE"/></testcase></testsuite>');
process.exit(1);
`);
    const ambiguous = await runCheck({ definition: { ...ambiguousCheck, argv: [process.execPath, 'amb.mjs'] }, root: dir });
    assert.equal(redAssertionObserved(ambiguous, ambiguousCheck), false);

    writeFileSync(path.join(dir, '.test-output/stale.xml'), '<testsuite><testcase name="case"><failure message="EXPECTED_FAILURE"/></testcase></testsuite>');
    const staleCheck = baseCheck({ report: { format: 'junit', path: '.test-output/stale.xml', expectedCase: 'case' } });
    const stale = await runCheck({ definition: { ...staleCheck, argv: [process.execPath, '-e', 'process.exit(1)'] }, root: dir });
    assert.equal(redAssertionObserved(stale, staleCheck), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H7-05] legacy Red fallback rejects build/environment errors and green report requires matching pass', () => {
  const check = baseCheck({});
  const legacyBuild: CheckEvidenceView = { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 1, stderr: 'SyntaxError: EXPECTED_FAILURE' };
  assert.equal(redAssertionObserved(legacyBuild, check), false);
  const legacyAssertion: CheckEvidenceView = { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 1, stderr: 'AssertionError: EXPECTED_FAILURE' };
  assert.equal(redAssertionObserved(legacyAssertion, check), true);
  const greenCheck: CheckDefinition = { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], purpose: 'local-test', phase: 'green', dispatchInputs: [], report: { format: 'json', path: 'report.json', expectedCase: 'case' } };
  const green: CheckEvidenceView = {
    cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 0, stderr: '',
    report: { format: 'json', path: 'report.json', digest: 'a'.repeat(64), stale: false, cases: [{ name: 'case', status: 'passed' }] },
  };
  assert.equal(greenPassed(green, greenCheck), true);
  const failedGreen: CheckEvidenceView = { ...green, report: { ...green.report!, cases: [{ name: 'case', status: 'failed', message: 'boom' }] } };
  assert.equal(greenPassed(failedGreen, greenCheck), false);
});
