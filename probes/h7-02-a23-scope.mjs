import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'a23-scope');
mkdirSync(evidence, { recursive: true });
const candidateBundles = resolveCandidateBundles(repo);
const packageRoot = candidateBundles.packages.workflow.packageDir;
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
const files = ['tests/unit/serial-sdd.test.ts', 'tests/unit/fresh-reviewer.test.ts', 'tests/unit/inline-coding.test.ts'];
for (const file of files) {
  const dest = path.join(packageRoot, file);
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(path.join(repo, file), dest);
}
cpSync(path.join(repo, 'tests/fixtures/checks'), path.join(packageRoot, 'tests/fixtures/checks'), { recursive: true });
const result = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], { cwd: packageRoot, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
writeFileSync(path.join(evidence, 'tests.log'), output);
const checks = {
  testsPassed: result.status === 0,
  scopeViolationCovered: /out-of-scope|SCOPE_VIOLATION|scope violation/iu.test(output),
  packageDriftCovered: /package drift|invalidates the review/iu.test(output),
  weakenedInputCovered: /weakened test input|invalidates the binding/iu.test(output),
  repairLoopCovered: /review fail enters bounded repair/iu.test(output),
};
const summary = {
  version: 1,
  schema: 'h7-a23-scope@1',
  generatedAt: new Date().toISOString(),
  binding,
  candidateHead: binding.candidateHead,
  testFiles: files,
  exitCode: result.status,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ allPassed: summary.allPassed, checks }, null, 2));
if (!summary.allPassed) process.exitCode = 1;
