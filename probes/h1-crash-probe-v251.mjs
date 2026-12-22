// H1-03 跨进程 crash/restart packed 探针：父进程 SIGKILL 后由新父进程恢复同一 detached run。
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const workflow = process.env.H1_WORKFLOW ?? '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidenceRoot = process.env.H1_CRASH_EVIDENCE ?? path.join(workflow, 'docs/acceptance/h1-crash-probe');
const workRoot = process.env.H1_CRASH_WORK ?? path.join(subagents, '.h1-crash-probe');
const commit = process.env.H1_CANDIDATE;
const parentProbe = path.join(workflow, 'probes/h1-parent-probe-v251.mjs');
const childProvider = path.join(workflow, 'probes/h1-child-provider-v251.mjs');
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const piBin = '/Users/jackice/.bun/bin/pi';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const now = () => Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function prepareVariant() {
  const dir = path.join(workRoot, 'candidate');
  const stale = path.join(dir, 'src');
  try { run('git', ['worktree', 'remove', '--force', stale], subagents); } catch { /* not registered */ }
  rmSync(dir, { recursive: true, force: true });
  try { run('git', ['worktree', 'prune'], subagents); } catch { /* best effort */ }
  mkdirSync(dir, { recursive: true });
  let source = subagents;
  if (commit !== undefined) {
    const src = path.join(dir, 'src');
    run('git', ['worktree', 'add', '--detach', src, commit], subagents);
    symlinkSync(path.join(subagents, 'node_modules'), path.join(src, 'node_modules'), 'dir');
    source = src;
  }
  run('bun', ['run', 'build'], source);
  const packDir = path.join(dir, 'pack');
  mkdirSync(packDir, { recursive: true });
  const nameLine = run('npm', ['pack', '--pack-destination', packDir], source).trim().split('\n').pop();
  const extract = path.join(dir, 'extract');
  mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', path.join(packDir, nameLine), '-C', extract], dir);
  symlinkSync(path.join(subagents, 'node_modules'), path.join(extract, 'package', 'node_modules'), 'dir');
  return { source, ext: path.join(extract, 'package/bundle/index.js'), tarball: path.join(packDir, nameLine) };
}

function argsFor(ext, agentDir, sessionDir, scenario) {
  return [
    '--agent-dir', agentDir,
    '--session-dir', sessionDir,
    '--session-id', 'h1-crash-session',
    '--no-extensions',
    '-e', parentProbe,
    '-e', ext,
    '--offline',
    '--no-skills',
    '--no-prompt-templates',
    '--no-themes',
    '--no-context-files',
    '--model', 'faux-h1/faux-1',
    '--mode', 'rpc',
  ];
}

function envFor(agentDir, log, scenario, extra = {}) {
  return {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_SUBAGENTS_TEST_HOOKS: '1',
    PI_SUBAGENTS_TEST_PROVIDER_MODULE: childProvider,
    H1_PI_AI: piAi,
    H1_FAUX: '1',
    H1_SCENARIO: scenario,
    H1_LOG: log,
    H1_T0: String(now()),
    H1_CHILD_OUTPUT: 'H1_CHILD_OK',
    ...extra,
  };
}

function startPi(ext, agentDir, sessionDir, log, scenario, extra = {}) {
  const child = spawn(piBin, argsFor(ext, agentDir, sessionDir, scenario), {
    cwd: path.dirname(log),
    env: envFor(agentDir, log, scenario, extra),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  return { child, output: () => ({ stdout, stderr }) };
}

async function waitForEvent(log, event, timeoutMs) {
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    if (existsSync(log)) {
      const events = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const hit = events.find((entry) => entry.event === event);
      if (hit !== undefined) return { hit, events };
    }
    await sleep(50);
  }
  throw new Error(`timeout waiting for ${event}`);
}

async function stop(handle) {
  const { child } = handle;
  child.stdin.end();
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
    child.on('close', () => { clearTimeout(timer); resolve(); });
  });
}

async function main() {
  rmSync(evidenceRoot, { recursive: true, force: true });
  rmSync(workRoot, { recursive: true, force: true });
  mkdirSync(evidenceRoot, { recursive: true });
  mkdirSync(workRoot, { recursive: true });
  const candidateBundles = resolveCandidateBundles(workflow);
  const binding = candidateBinding(workflow, { loaded: candidateBundles.loaded });
  const candidateHead = candidateBundles.candidate.packages.subagents.gitHead;
  const variant = { ext: candidateBundles.subagentsBundle, tarball: candidateBundles.packages.subagents.tarball, binding };
  const agentDir = path.join(workRoot, 'agent');
  const sessionDir = path.join(workRoot, 'sessions');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const firstLog = path.join(evidenceRoot, 'parent-1.jsonl');
  const first = startPi(variant.ext, agentDir, sessionDir, firstLog, 'crash', { H1_RESPONSES: JSON.stringify(['H1_CRASH_ANCHOR_OK']) });
  let ready;
  try {
    ready = await waitForEvent(firstLog, 'crash_ready', 20_000);
  } catch (error) {
    writeFileSync(path.join(evidenceRoot, 'parent-1-stdout.txt'), JSON.stringify(first.output(), null, 2));
    first.child.kill('SIGKILL');
    throw error;
  }
  const ref = { runId: ready.hit.runId, attemptId: ready.hit.attemptId };
  if (typeof ref.runId !== 'string' || typeof ref.attemptId !== 'string') throw new Error('crash probe did not receive run ref');
  first.child.kill('SIGKILL');
  await new Promise((resolve) => first.child.on('close', resolve));
  writeFileSync(path.join(evidenceRoot, 'parent-1-stdout.txt'), JSON.stringify(first.output(), null, 2));

  if (process.env.H1_CRASH_NO_RECOVER === '1') {
    const state = { agentDir, sessionDir, ref };
    writeFileSync(path.join(evidenceRoot, 'crash-state.json'), `${JSON.stringify(state, null, 2)}\n`);
    const result = { generatedAt: new Date().toISOString(), candidate: candidateHead, binding, ref, noRecover: true, allPassed: true };
    writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const secondLog = path.join(evidenceRoot, 'parent-2.jsonl');
  const second = startPi(variant.ext, agentDir, sessionDir, secondLog, 'crash-recover', {
    H1_CRASH_RUN_ID: ref.runId,
    H1_CRASH_ATTEMPT_ID: ref.attemptId,
  });
  let recovered;
  try {
    recovered = await waitForEvent(secondLog, 'crash_recovered', 30_000);
  } catch (error) {
    const events = existsSync(secondLog) ? readFileSync(secondLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    const failed = events.find((entry) => entry.event === 'crash_error');
    throw new Error(`${error.message}; crash_error=${JSON.stringify(failed)}`);
  } finally {
    await stop(second);
    writeFileSync(path.join(evidenceRoot, 'parent-2-stdout.txt'), JSON.stringify(second.output(), null, 2));
  }
  const checks = recovered.hit.checks ?? {};
  const result = {
    generatedAt: new Date().toISOString(),
    candidate: candidateHead,
    binding,
    ref,
    checks,
    allPassed: Object.values(checks).every(Boolean),
    evidence: { parent1: firstLog, parent2: secondLog, tarball: variant.tarball },
  };
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  if (!result.allPassed) process.exitCode = 1;
}

await main();
