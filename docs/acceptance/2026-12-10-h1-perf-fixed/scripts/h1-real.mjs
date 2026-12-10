// H1-05 真实 packed 验收：候选与旧基线分别加载打包扩展，运行 Task/Facade 场景并记录延迟。
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const workflow = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidenceRoot = path.join(workflow, 'docs/acceptance/2026-12-10-h1-perf-fixed/real');
const workRoot = '/Users/jackice/dev/src/github.com/jackice/pi-subagents/.h1-perf-fixed-real';
const parentProbe = path.join(workflow, 'probes/h1-parent-probe-v251.mjs');
const childProvider = path.join(workflow, 'probes/h1-child-provider-v251.mjs');
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const piBin = '/Users/jackice/.bun/bin/pi';

const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const now = () => Date.now();

function prepareVariant(name, commit) {
  const dir = path.join(workRoot, name);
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
    run('bun', ['run', 'build'], src);
    source = src;
  }
  const packDir = path.join(dir, 'pack');
  mkdirSync(packDir, { recursive: true });
  const nameLine = run('npm', ['pack', '--pack-destination', packDir], source).trim().split('\n').pop();
  const tarball = path.join(packDir, nameLine);
  const extract = path.join(dir, 'extract');
  mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], dir);
  return { name, commit: commit ?? 'working-tree', ext: path.join(extract, 'package/bundle/index.js'), tarball };
}

function scenarioEnv(agentDir, log, extra = {}) {
  return {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_SUBAGENTS_TEST_HOOKS: '1',
    PI_SUBAGENTS_TEST_PROVIDER_MODULE: childProvider,
    H1_PI_AI: piAi,
    H1_FAUX: '1',
    H1_LOG: log,
    H1_T0: String(now()),
    H1_CHILD_OUTPUT: 'H1_CHILD_OK',
    ...extra,
  };
}

function argsFor(variant, agentDir, sessionDir, extra) {
  return [
    '--agent-dir', agentDir,
    '--session-dir', sessionDir,
    '--no-extensions',
    '-e', parentProbe,
    '-e', variant.ext,
    '--offline',
    '--no-skills',
    '--no-prompt-templates',
    '--no-themes',
    '--no-context-files',
    '--model', 'faux-h1/faux-1',
    ...extra,
  ];
}

function prepareAgent(name) {
  const agentDir = path.join(workRoot, 'agents', name);
  rmSync(agentDir, { recursive: true, force: true });
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  return agentDir;
}

function runPrint(variant, scenario, responses, timeoutMs = 120000) {
  const dir = path.join(evidenceRoot, 'runs', `${variant.name}-${scenario}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const agentDir = prepareAgent(`${variant.name}-${scenario}`);
  const log = path.join(dir, 'events.jsonl');
  const started = now();
  return new Promise((resolve) => {
    const child = spawn(piBin, argsFor(variant, agentDir, path.join(dir, 'sessions'), ['-p', 'Run the H1 acceptance scenario.']), {
      cwd: dir,
      env: scenarioEnv(agentDir, log, { H1_RESPONSES: JSON.stringify(responses) }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      clearTimeout(timer);
      writeFileSync(path.join(dir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
      const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
      resolve({ scenario, code, durationMs: now() - started, stdout, stderr, events, dir });
    });
  });
}

async function runFacade(variant) {
  const dir = path.join(evidenceRoot, 'runs', `${variant.name}-facade`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const agentDir = prepareAgent(`${variant.name}-facade`);
  const log = path.join(dir, 'events.jsonl');
  const child = spawn(piBin, argsFor(variant, agentDir, path.join(dir, 'sessions'), ['--mode', 'rpc']), {
    cwd: dir,
    env: scenarioEnv(agentDir, log, { H1_SCENARIO: 'facade' }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const deadline = now() + 60000;
  while (now() < deadline) {
    const events = existsSync(log) ? readFileSync(log, 'utf8') : '';
    if (events.includes('facade_done') || events.includes('facade_error')) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.stdin.end();
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
    child.on('close', () => { clearTimeout(timer); resolve(); });
  });
  writeFileSync(path.join(dir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  return { scenario: 'facade', events, dir };
}

async function runTaskActions(variant) {
  const dir = path.join(evidenceRoot, 'runs', `${variant.name}-task-actions`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const agentDir = prepareAgent(`${variant.name}-task-actions`);
  const log = path.join(dir, 'events.jsonl');
  const child = spawn(piBin, argsFor(variant, agentDir, path.join(dir, 'sessions'), ['-p', 'Run the H1 task action sequence.']), {
    cwd: dir,
    env: scenarioEnv(agentDir, log, { H1_SCENARIO: 'task-actions' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  await new Promise((resolve) => child.on('close', resolve));
  clearTimeout(timer);
  writeFileSync(path.join(dir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const actions = [...new Set(events.filter((event) => event.event === 'tool_execution_start' && event.toolName === 'task').map((event) => event.args?.action).filter((action) => typeof action === 'string'))];
  const results = events.filter((event) => event.event === 'tool_result' && event.toolName === 'task').map((event) => ({ isError: event.isError, text: event.text ?? '' }));
  return { scenario: 'task-actions', actions, results, done: stdout.includes('H1_TASK_ACTIONS_DONE') };
}

function p95(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
}

async function main() {
  rmSync(evidenceRoot, { recursive: true, force: true });
  mkdirSync(evidenceRoot, { recursive: true });
  mkdirSync(workRoot, { recursive: true });
  const variant = prepareVariant('candidate', '905308ca6c249d40c0d74b9ff25b8dfa86dfd774');
  const dir = path.join(evidenceRoot, 'run');
  mkdirSync(dir, { recursive: true });
  const agentDir = path.join(workRoot, 'agent');
  mkdirSync(agentDir, { recursive: true });
  for (const name of ['auth.json', 'models.json', 'models-store.json']) {
    cpSync(path.join('/Users/jackice/.pi/agent', name), path.join(agentDir, name));
  }
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'openai-codex', defaultModel: 'gpt-6-luna', defaultThinkingLevel: 'medium' }, null, 2), { encoding: 'utf8', mode: 0o600 });
  const log = path.join(dir, 'events.jsonl');
  const args = [
    '--agent-dir', agentDir,
    '--session-dir', path.join(dir, 'sessions'),
    '--no-extensions',
    '-e', parentProbe,
    '-e', variant.ext,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'openai-codex/gpt-6-luna',
    '--mode', 'rpc',
  ];
  const child = spawn(piBin, args, {
    cwd: dir,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_LOG: log, H1_T0: String(Date.now()), H1_SCENARIO: 'facade' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const events = existsSync(log) ? readFileSync(log, 'utf8') : '';
    if (events.includes('facade_done') || events.includes('facade_error')) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  child.stdin.end();
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
    child.on('close', () => { clearTimeout(timer); resolve(); });
  });
  writeFileSync(path.join(dir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const replies = events.filter((event) => event.event === 'facade_reply');
  const spawnReply = replies.find((event) => event.method === 'spawn' && event.ok === true);
  const spawnWait = replies.find((event) => event.method === 'wait' && event.ok === true && event.result?.runId === spawnReply?.result?.runId);
  const delegateReply = replies.find((event) => event.method === 'delegate' && event.ok === true);
  const result = {
    generatedAt: new Date().toISOString(),
    candidate: variant.commit,
    model: 'openai-codex/gpt-6-luna',
    hello: replies.some((event) => event.method === 'hello' && event.ok === true),
    spawn: spawnReply !== undefined,
    spawnTerminal: spawnWait?.result?.state ?? null,
    spawnOutput: spawnWait?.result?.output ?? null,
    delegate: delegateReply !== undefined,
    done: events.some((event) => event.event === 'facade_done'),
    error: events.find((event) => event.event === 'facade_error')?.message ?? null,
    usage: spawnWait?.result?.usage ?? null,
    evidence: { dir, log, stdout: path.join(dir, 'stdout.txt') },
  };
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
}

await main();
