import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runBenchmark } from '../src/performance/benchmark.ts';
const repo = process.cwd();
const out = path.join(repo, 'docs/acceptance/2026-12-11-h7/preflight');
const docsRoot = path.join(repo, 'docs/acceptance');
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const candidatePath = process.env.H7_CANDIDATE_RESULT
  ?? (existsSync(path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json'))
    ? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json')
    : path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'));
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: sha256File(path.join(repo, 'bundle/index.js')),
  subagentsBundleSha256: sha256File(path.join(repo, '../pi-subagents/bundle/index.js')),
  gateSha256: sha256File(path.join(repo, '../pi-approval-gate/index.ts')),
};
const grep = (pattern, dirs) => {
  try { execFileSync('rg', ['-n', pattern, ...dirs], { cwd: repo, stdio: 'pipe' }); return true; } catch { return false; }
};
const workflowSrc = ['src', 'index.ts'];
const subagentsSrc = ['../pi-subagents/src'];
const checks = {
  workflowNoPiTuiDependency: !grep('@earendil-works/pi-tui', workflowSrc),
  workflowNoSubagentsSrcImport: !grep('pi-subagents/src|pi-subagents/src', workflowSrc),
  subagentsNoWorkflowImport: !grep('pi-workflow', subagentsSrc),
  noExecutableLegacySddCommand: !grep("registerCommand\\(['\"]sdd", workflowSrc),
  noLegacyTaskFields: !grep('\\b(deliveryId|nodeId)\\s*:', workflowSrc),
};
const architecture = {
  generatedAt: new Date().toISOString(),
  candidateHead: candidate.packages.workflow.gitHead,
  binding,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(out, 'architecture.json'), `${JSON.stringify(architecture, null, 2)}\n`);
const performance = { ...(await runBenchmark({})), binding };
writeFileSync(path.join(out, 'performance.json'), `${JSON.stringify(performance, null, 2)}\n`);
writeFileSync(path.join(out, 'performance.exit'), `${performance.pass ? '0' : '1'}\n`);
const artifacts = readdirSync(out)
  .filter((name) => name !== 'h7-01-binding.json')
  .sort()
  .map((name) => ({ path: path.relative(docsRoot, path.join(out, name)), sha256: sha256File(path.join(out, name)) }));
const bindingRecord = {
  version: 1,
  generatedAt: new Date().toISOString(),
  binding,
  allPassed: architecture.allPassed && performance.pass,
  artifacts,
};
writeFileSync(path.join(out, 'h7-01-binding.json'), `${JSON.stringify(bindingRecord, null, 2)}\n`);
console.log(JSON.stringify({ architecture: architecture.allPassed, performance: performance.pass, head: architecture.candidateHead }));
