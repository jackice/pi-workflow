import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidenceDir = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'));
mkdirSync(evidenceDir, { recursive: true });
const subagents = path.resolve('../pi-subagents');
const candidateBundles = resolveCandidateBundles(repo);
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? (existsSync(path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json')) ? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json') : path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'));
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
const baselineCommit = '0612282';
const candidateSubagentsHead = candidate.packages.subagents.gitHead;
const candidateSubagentsDir = candidateBundles.packages.subagents.packageDir;
mkdirSync(path.join(candidateSubagentsDir, 'scripts'), { recursive: true });
mkdirSync(path.join(candidateSubagentsDir, 'tests/fixtures'), { recursive: true });
cpSync(path.join(subagents, 'scripts/perf-serial100.mjs'), path.join(candidateSubagentsDir, 'scripts/perf-serial100.mjs'));
cpSync(path.join(subagents, 'tests/fixtures/detached-faux-provider.mjs'), path.join(candidateSubagentsDir, 'tests/fixtures/detached-faux-provider.mjs'));
const candidateSubagentsActual = candidateSubagentsHead;
const baselineDir = path.join(repo, '..', '.h7-runtime-baseline-022');
if (!existsSync(baselineDir)) {
  execFileSync('git', ['-C', subagents, 'worktree', 'add', '--detach', baselineDir, baselineCommit], { encoding: 'utf8' });
  symlinkSync(path.join(subagents, 'node_modules'), path.join(baselineDir, 'node_modules'), 'dir');
}
const baselineHead = execFileSync('git', ['-C', baselineDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (!baselineHead.startsWith(baselineCommit)) throw new Error(`UNEXPECTED_RUNTIME_BASELINE:${baselineHead}`);

const parseTime = (stderr) => {
  const cpu = stderr.match(/([\d.]+)\s+real\s+([\d.]+)\s+user\s+([\d.]+)\s+sys/u);
  const rss = stderr.match(/(\d+)\s+maximum resident set size/u);
  return {
    realSec: cpu === null ? null : Number(cpu[1]),
    userSec: cpu === null ? null : Number(cpu[2]),
    sysSec: cpu === null ? null : Number(cpu[3]),
    maxRssBytes: rss === null ? null : Number(rss[1]),
  };
};
const runPerf = (cwd) => {
  const result = spawnSync('/usr/bin/time', ['-l', process.execPath, 'scripts/perf-serial100.mjs'], { cwd, encoding: 'utf8', timeout: 240_000, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`PERF_FAILED:${cwd}:${result.status}:${(result.stderr ?? '').slice(-400)}`);
  return { report: JSON.parse(result.stdout), process: parseTime(result.stderr ?? '') };
};
const percentile = (values, ratio) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] ?? 0;
};
const summarize = (values) => ({ samples: values, p50: percentile(values, 0.5), p95: percentile(values, 0.95), max: Math.max(...values) });
const baseline = runPerf(baselineDir);
const current = runPerf(candidateSubagentsDir);
const baselineRss = summarize(baseline.report.rssSamples);
const currentRss = summarize(current.report.rssSamples);
const p95Regression = (current.report.readyP95Ms - baseline.report.readyP95Ms) / baseline.report.readyP95Ms;
const medianRegression = (current.report.readyMedianMs - baseline.report.readyMedianMs) / baseline.report.readyMedianMs;
const rssMaxRegression = (currentRss.max - baselineRss.max) / baselineRss.max;
const rssP50Regression = (currentRss.p50 - baselineRss.p50) / baselineRss.p50;
const checks = {
  baselineRuns: baseline.report.runs === 100 && baseline.report.successes === 100 && baseline.report.failures.length === 0,
  currentRuns: current.report.runs === 100 && current.report.successes === 100 && current.report.failures.length === 0,
  leasesReleased: baseline.report.leasesAfter5s === 0 && current.report.leasesAfter5s === 0,
  p95Within10Pct: p95Regression <= 0.10,
  medianWithin10Pct: medianRegression <= 0.10,
  rssMaxWithin10Pct: rssMaxRegression <= 0.10,
  rssP50Within10Pct: rssP50Regression <= 0.10,
};
const result = {
  version: 1,
  schema: 'h7-a27-runtime@1',
  generatedAt: new Date().toISOString(),
  binding,
  baseline: {
    name: 'H0 @jackice/pi-subagents 0.2.2',
    commit: baselineHead,
    path: baselineDir,
    readyMedianMs: baseline.report.readyMedianMs,
    readyP95Ms: baseline.report.readyP95Ms,
    rss: baselineRss,
    leasesAfter5s: baseline.report.leasesAfter5s,
    handles: baseline.report.handles,
    process: baseline.process,
  },
  current: {
    name: 'candidate @jackice/pi-subagents',
    commit: candidateSubagentsActual,
    path: candidateSubagentsDir,
    packageTarball: candidate.packages.subagents.tarball,
    readyMedianMs: current.report.readyMedianMs,
    readyP95Ms: current.report.readyP95Ms,
    rss: currentRss,
    leasesAfter5s: current.report.leasesAfter5s,
    handles: current.report.handles,
    process: current.process,
  },
  comparison: { p95Regression, medianRegression, rssMaxRegression, rssP50Regression },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidenceDir, 'a27-runtime.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ allPassed: result.allPassed, checks, comparison: result.comparison }, null, 2));
if (!result.allPassed) process.exitCode = 1;
