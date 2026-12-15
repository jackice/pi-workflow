import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runBenchmark } from '../src/performance/benchmark.ts';
const repo = process.cwd();
const out = path.join(repo, 'docs/acceptance/2026-12-11-h7/preflight');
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
const architecture = { generatedAt: new Date().toISOString(), candidateHead: process.env.H7_CANDIDATE_HEAD ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(out, 'architecture.json'), `${JSON.stringify(architecture, null, 2)}\n`);
const performance = await runBenchmark({});
writeFileSync(path.join(out, 'performance.json'), `${JSON.stringify(performance, null, 2)}\n`);
console.log(JSON.stringify({ architecture: architecture.allPassed, performance: performance.pass, head: architecture.candidateHead }));
