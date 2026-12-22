import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = process.cwd();
const out = path.join(repo, 'docs/acceptance/2026-12-11-h7/preflight');
const docsRoot = path.join(repo, 'docs/acceptance');
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const candidateBundles = resolveCandidateBundles(repo);
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
const { runBenchmark } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/performance/benchmark.ts'));
const grep = (pattern, dirs) => {
  try { execFileSync('rg', ['-n', pattern, ...dirs], { cwd: repo, stdio: 'pipe' }); return true; } catch { return false; }
};
const workflowSrc = [path.join(candidateBundles.packages.workflow.packageDir, 'src'), path.join(candidateBundles.packages.workflow.packageDir, 'bundle/index.js')];
const subagentsSrc = [path.join(candidateBundles.packages.subagents.packageDir, 'src'), path.join(candidateBundles.packages.subagents.packageDir, 'bundle/index.js')];
const checks = {
  workflowNoPiTuiDependency: !grep('@earendil-works/pi-tui', workflowSrc),
  workflowNoSubagentsSrcImport: !grep('pi-subagents/src|pi-subagents/src', workflowSrc),
  subagentsNoWorkflowImport: !grep('pi-workflow', subagentsSrc),
  noExecutableLegacySddCommand: !grep("registerCommand\\(['\"]sdd", workflowSrc),
  noLegacyTaskFields: !grep('\\b(deliveryId|nodeId)\\s*:', workflowSrc),
};
const architecture = {
  generatedAt: new Date().toISOString(),
  candidateHead: candidateBundles.candidate.packages.workflow.gitHead,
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
