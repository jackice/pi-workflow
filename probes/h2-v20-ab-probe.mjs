// H2-06 V20 packed: 20-round Chat A/B payload overhead without a classifier request.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const workflowRepo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(workflowRepo);
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const rounds = Number(process.env.H2_V20_ROUNDS ?? '100');
const evidenceRoot = process.env.H2_V20_EVIDENCE ?? path.join(workflowRepo, 'docs/acceptance/2026-12-10-h2/v20-ab');
const root = path.join('/tmp', `h2-v20-${process.pid}-${Date.now()}`);
const pi = '/Users/jackice/.bun/bin/pi';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const candidateKeyByPackName = { workflow: 'workflow', subagents: 'subagents', gate: 'gate', 'session-todo': 'todo', todo: 'todo' };
function pack(name, _dir, _build = false) {
  const meta = candidateBundles.packages[candidateKeyByPackName[name]];
  if (meta === undefined) throw new Error(`CANDIDATE_PACKAGE_MISSING:${name}`);
  return { packageDir: meta.packageDir, sha256: meta.tarballSha };
}
rmSync(evidenceRoot, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
mkdirSync(evidenceRoot, { recursive: true }); mkdirSync(root, { recursive: true });
const workflow = pack('workflow', workflowRepo, true); const subagents = pack('subagents', subagentsRepo, true); const gate = pack('gate', gateRepo);
async function measure(name, withWorkflow) {
  const agentDir = path.join(root, `${name}-agent`); const work = path.join(root, `${name}-work`);
  mkdirSync(agentDir, { recursive: true }); mkdirSync(work, { recursive: true }); writeFileSync(path.join(work, 'a.txt'), 'a');
  run('git', ['init', '-q', '-b', 'main'], work); run('git', ['config', 'user.email', 'ab@example.com'], work); run('git', ['config', 'user.name', 'AB'], work); run('git', ['add', '-A'], work); run('git', ['commit', '-qm', 'base'], work);
  const payload = path.join(evidenceRoot, `${name}-payload.jsonl`); const log = path.join(evidenceRoot, `${name}-events.jsonl`);
  const prompts = Array.from({ length: rounds }, (_, index) => `hello round ${index + 1}`);
  const extensions = ['-e', path.join(workflowRepo, 'probes/h1-parent-probe-v251.mjs')];
  if (withWorkflow) extensions.push('-e', path.join(workflow.packageDir, 'bundle/index.js'), '-e', path.join(subagents.packageDir, 'bundle/index.js'), '-e', path.join(gate.packageDir, 'index.ts'));
  extensions.push('-e', path.join(workflowRepo, 'probes/h2-payload-probe.mjs'));
  const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', `v20-${name}`, '--session-dir', path.join(root, `${name}-sessions`), '--no-extensions', ...extensions, '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'],
    { cwd: work, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(workflowRepo, 'probes/h1-child-provider-v251.mjs'), H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_FAUX: '1', H1_LOG: log, H1_T0: String(Date.now()), H1_CHILD_OUTPUT: 'H1_CHILD_OK', H2_PAYLOAD_LOG: payload, H1_RESPONSES: JSON.stringify(prompts.map((_, index) => `CHAT_${index + 1}`)), PI_APPROVAL_ACTIVITY: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; }); child.stderr.on('data', (chunk) => { stderr += chunk; });
  let next = 0;
  const rpc = (record, timeout = 30000) => new Promise((resolve, reject) => {
    const id = `${name}-${++next}`; let buffer = '';
    const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } };
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error(`timeout ${name}`)); }, timeout);
    child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
  try { await sleep(900); for (const prompt of prompts) { await rpc({ type: 'prompt', message: prompt }); await sleep(80); } }
  finally { child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); }); }
  writeFileSync(path.join(evidenceRoot, `${name}-stdout.txt`), `${stdout}\n---STDERR---\n${stderr}`);
  const entries = existsSync(payload) ? readFileSync(payload, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  return { entries: entries.filter((entry) => entry.prompt.startsWith('hello round')), runs: existsSync(path.join(agentDir, 'workflows', 'v2', 'runs')) };
}
let result;
try {
  const baseline = await measure('baseline', false);
  const workflow = await measure('workflow', true);
  const lengths = (entries) => entries.map((entry) => String(entry.systemPrompt ?? '').length);
  const baseLengths = lengths(baseline.entries); const wfLengths = lengths(workflow.entries);
  const overhead = wfLengths.map((value, index) => value - (baseLengths[index] ?? value));
  const artifacts = ['baseline-payload.jsonl', 'workflow-payload.jsonl'].map((name) => {
    const file = path.join(evidenceRoot, name);
    return { path: name, sha256: existsSync(file) ? sha(readFileSync(file)) : '' };
  });
  const checks = {
    baselineRounds: baseline.entries.length === rounds,
    workflowRounds: workflow.entries.length === rounds,
    roundsRecorded: rounds === 100,
    payloadBound: artifacts.every((entry) => /^[0-9a-f]{64}$/u.test(entry.sha256)),
    noManagedRuns: !workflow.runs,
    noExtraPrompt: workflow.entries.every((entry) => entry.prompt.startsWith('hello round')),
    boundedOverhead: overhead.every((value) => value > 0 && value < 1200),
    chatInjected: workflow.entries.every((entry) => String(entry.systemPrompt ?? '').includes('Workflow selection: chat')),
  };
  result = { generatedAt: new Date().toISOString(), binding: candidateBinding(workflowRepo, { loaded: candidateBundles.loaded }), packages: { workflow: workflow.sha256 }, rounds, prompts: workflow.entries.map((entry) => entry.prompt), artifacts, checks, overhead: { min: Math.min(...overhead), max: Math.max(...overhead), average: Math.round(overhead.reduce((sum, value) => sum + value, 0) / overhead.length) }, allPassed: Object.values(checks).every(Boolean) };
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, overhead: result.overhead, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} finally { rmSync(root, { recursive: true, force: true }); }
