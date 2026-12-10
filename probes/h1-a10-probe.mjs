// H1-04 packed A10：真实 Facade delegate 附件、staging、tamper/path/replay/前后台。
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const workflow = process.env.H1_WORKFLOW ?? '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidenceRoot = process.env.H1_A10_EVIDENCE ?? path.join(workflow, 'docs/acceptance/h1-a10-probe');
const workRoot = process.env.H1_A10_WORK ?? path.join(subagents, '.h1-a10-probe');
const commit = process.env.H1_CANDIDATE;
const parentProbe = path.join(workflow, 'probes/h1-parent-probe-v251.mjs');
const childProvider = path.join(workflow, 'probes/h1-child-provider-v251.mjs');
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const piBin = '/Users/jackice/.bun/bin/pi';
const sessionId = 'h1-a10-session';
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
  return { ext: path.join(extract, 'package/bundle/index.js'), tarball: path.join(packDir, nameLine) };
}

async function main() {
  rmSync(evidenceRoot, { recursive: true, force: true });
  rmSync(workRoot, { recursive: true, force: true });
  mkdirSync(evidenceRoot, { recursive: true });
  mkdirSync(workRoot, { recursive: true });
  const variant = prepareVariant();
  const agentDir = path.join(workRoot, 'agent');
  const sessionDir = path.join(workRoot, 'sessions');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const artifactRoot = path.join(agentDir, 'subagents', 'artifacts', sessionId);
  mkdirSync(artifactRoot, { recursive: true });
  const inputText = 'A10_EVIDENCE\n';
  const artifactPath = path.join(artifactRoot, 'evidence.md');
  writeFileSync(artifactPath, inputText);
  const digest = createHash('sha256').update(inputText).digest('hex');
  const log = path.join(evidenceRoot, 'events.jsonl');
  const child = spawn(piBin, [
    '--agent-dir', agentDir,
    '--session-dir', sessionDir,
    '--session-id', sessionId,
    '--no-extensions',
    '-e', parentProbe,
    '-e', variant.ext,
    '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'faux-h1/faux-1', '--mode', 'rpc',
  ], {
    cwd: evidenceRoot,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      PI_SUBAGENTS_TEST_HOOKS: '1',
      PI_SUBAGENTS_TEST_PROVIDER_MODULE: childProvider,
      H1_PI_AI: piAi,
      H1_FAUX: '1',
      H1_SCENARIO: 'a10',
      H1_LOG: log,
      H1_T0: String(now()),
      H1_CHILD_OUTPUT: 'H1_CHILD_OK',
      H1_A10_INPUT_ID: 'evidence.md',
      H1_A10_INPUT_DIGEST: digest,
      H1_A10_INPUT_TEXT: inputText,
      H1_A10_ARTIFACT_PATH: artifactPath,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  let done;
  const deadline = now() + 45_000;
  while (now() < deadline) {
    if (existsSync(log)) {
      const events = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
      done = events.find((entry) => entry.event === 'a10_done');
      if (done !== undefined) break;
      const failed = events.find((entry) => entry.event === 'a10_error');
      if (failed !== undefined) throw new Error(JSON.stringify(failed));
    }
    await sleep(50);
  }
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  if (done === undefined) throw new Error('timeout waiting for a10_done');
  const result = {
    generatedAt: new Date().toISOString(),
    candidate: commit ?? 'working-tree',
    digest,
    checks: done.checks,
    allPassed: Object.values(done.checks).every(Boolean),
    evidence: { log, tarball: variant.tarball },
  };
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  if (!result.allPassed) process.exitCode = 1;
}

await main();
