import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'a27-pi-slo');
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
const root = mkdtempSync(path.join(tmpdir(), 'h7-a27-pi-'));
const sourceNodeModules = {
  workflow: path.join(repo, 'node_modules'),
  subagents: path.resolve(repo, '../pi-subagents/node_modules'),
  gate: path.resolve(repo, '../pi-approval-gate/node_modules'),
};
const extractPackage = (name) => {
  const pkg = candidate.packages[name];
  const tarball = path.join(packagesDir, pkg.tarball);
  if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${name}`);
  const dest = path.join(root, name);
  mkdirSync(dest, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', dest]);
  const packageDir = path.join(dest, 'package');
  if (existsSync(sourceNodeModules[name])) {
    try { symlinkSync(sourceNodeModules[name], path.join(packageDir, 'node_modules')); } catch { /* best effort */ }
  }
  return packageDir;
};
const workflowBundle = path.join(extractPackage('workflow'), 'bundle/index.js');
const subagentsBundle = path.join(extractPackage('subagents'), 'bundle/index.js');
const gateEntry = path.join(extractPackage('gate'), 'index.ts');
const h0Probe = path.join(repo, 'probes/h0-host-probe.mjs');
const piBin = '/Users/jackice/.bun/bin/pi';
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rssKb(pid) {
  try { return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()); } catch { return 0; }
}
function threadCount(pid) {
  try { return Math.max(0, execFileSync('ps', ['-M', String(pid)], { encoding: 'utf8' }).trim().split('\n').length - 1); } catch { return 0; }
}
function childCount(pid) {
  try { return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).length; } catch { return 0; }
}

function spawnPi(label, withWorkflow) {
  const agentDir = path.join(root, `agent-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const workDir = path.join(root, `work-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const logFile = path.join(agentDir, 'h0.log');
  const extensions = [h0Probe, gateEntry, subagentsBundle, ...(withWorkflow ? [workflowBundle] : [])];
  const started = Date.now();
  const child = spawn(piBin, [
    '--agent-dir', agentDir, '--no-session', '--no-extensions',
    ...extensions.flatMap((entry) => ['-e', entry]),
    '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'faux-h0/faux-1', '--mode', 'rpc',
  ], {
    cwd: workDir,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      H0_FAUX: '1',
      H0_PI_AI: piAi,
      H0_LOG: logFile,
      H0_T0: String(started),
      H0_FAUX_RESPONSES: '[]',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const ready = new Promise((resolve, reject) => {
    const id = `ready-${Math.random().toString(36).slice(2)}`;
    let buffer = '';
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('RPC_READY_TIMEOUT')); }, 15000);
    const onData = (chunk) => {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        try {
          const parsed = JSON.parse(line);
          if (parsed?.type === 'response' && parsed.id === id) {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            resolve(Date.now() - started);
            return;
          }
        } catch { /* partial */ }
      }
    };
    child.stdout.on('data', onData);
    child.stdin.write(`${JSON.stringify({ id, type: 'get_state' })}\n`);
  });
  return { child, ready, logFile, stderr: () => stderr, agentDir, workDir };
}

async function stop(proc) {
  try { proc.child.stdin.end(); } catch { /* ignore */ }
  await new Promise((resolve) => {
    const timer = setTimeout(() => { proc.child.kill('SIGKILL'); resolve(); }, 2000);
    proc.child.on('close', () => { clearTimeout(timer); resolve(); });
  });
}

const cold = { off: [], on: [] };
const coldLoaded = { off: [], on: [] };
const workflowLoaded = (logFile) => {
  const events = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const sessionStart = events.find((event) => event.event === 'session_start');
  return Array.isArray(sessionStart?.activeTools) && sessionStart.activeTools.includes('workflow');
};
for (let pair = 0; pair < 20; pair += 1) {
  const order = pair % 2 === 0 ? ['off', 'on'] : ['on', 'off'];
  for (const mode of order) {
    const proc = spawnPi(mode, mode === 'on');
    try {
      const ms = await proc.ready;
      cold[mode].push(ms);
      coldLoaded[mode].push(workflowLoaded(proc.logFile));
    } finally {
      await stop(proc);
    }
  }
}

async function idleSample(mode) {
  const proc = spawnPi(`idle-${mode}`, mode === 'on');
  try {
    await proc.ready;
    await sleep(1000);
    const rssStartKb = rssKb(proc.child.pid);
    const threadsStart = threadCount(proc.child.pid);
    const childrenStart = childCount(proc.child.pid);
    await sleep(60000);
    const rssEndKb = rssKb(proc.child.pid);
    const threadsEnd = threadCount(proc.child.pid);
    const childrenEnd = childCount(proc.child.pid);
    const events = existsSync(proc.logFile) ? readFileSync(proc.logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    const providerCalls = events.filter((event) => event.event === 'provider_call').length;
    return {
      mode,
      rssStartKb,
      rssEndKb,
      rssDeltaKb: rssEndKb - rssStartKb,
      threadsStart,
      threadsEnd,
      childrenStart,
      childrenEnd,
      providerCalls,
      workflowLoaded: workflowLoaded(proc.logFile),
      stderr: proc.stderr().slice(-1000),
    };
  } finally {
    await stop(proc);
  }
}
const idleOff = await idleSample('off');
const idleOn = await idleSample('on');

function p50(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.5)] ?? 0;
}
function p95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
}
const coldOff = { p50: p50(cold.off), p95: p95(cold.off), max: Math.max(...cold.off) };
const coldOn = { p50: p50(cold.on), p95: p95(cold.on), max: Math.max(...cold.on) };
const coldP95Delta = coldOn.p95 - coldOff.p95;
const idleRssDeltaKb = idleOn.rssEndKb - idleOff.rssEndKb;
const idleRssDeltaMiB = idleRssDeltaKb / 1024;
const idleThreadsDelta = idleOn.threadsEnd - idleOff.threadsEnd;
const checks = {
  coldPairs: cold.off.length === 20 && cold.on.length === 20,
  coldStartP95DeltaMs: coldP95Delta <= 50,
  idleRssDeltaMiB: idleRssDeltaMiB <= 10,
  idleProviderCallsZero: idleOff.providerCalls === 0 && idleOn.providerCalls === 0,
  idleNoChildProcesses: idleOff.childrenEnd === 0 && idleOn.childrenEnd === 0,
  idleThreadsDeltaZero: idleThreadsDelta === 0,
  workflowLoaded: coldLoaded.on.every(Boolean) && coldLoaded.off.every((loaded) => !loaded) && idleOn.workflowLoaded === true && idleOff.workflowLoaded === false,
};
const report = {
  version: 1,
  schema: 'h7-a27-pi-slo@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded: resolveCandidateBundles(repo).loaded }),
  samples: { cold, idle: { off: idleOff, on: idleOn } },
  metrics: {
    coldStart: { off: coldOff, on: coldOn, p95DeltaMs: coldP95Delta },
    idle: { rssDeltaKb: idleRssDeltaKb, rssDeltaMiB: idleRssDeltaMiB, threadsDelta: idleThreadsDelta, providerCalls: { off: idleOff.providerCalls, on: idleOn.providerCalls } },
  },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ metrics: report.metrics, checks, allPassed: report.allPassed }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
