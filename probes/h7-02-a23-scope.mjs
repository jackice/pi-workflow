import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'a23-scope');
mkdirSync(evidence, { recursive: true });
const candidate = JSON.parse(readFileSync(process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json'), 'utf8'));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: candidate.packages.workflow.files['bundle/index.js'],
  subagentsBundleSha256: candidate.packages.subagents.files['bundle/index.js'],
  gateSha256: candidate.packages.gate.files['index.ts'],
  workflowLoaded: true,
};
const files = ['tests/unit/serial-sdd.test.ts', 'tests/unit/fresh-reviewer.test.ts', 'tests/unit/inline-coding.test.ts'];
const result = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], { cwd: repo, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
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
