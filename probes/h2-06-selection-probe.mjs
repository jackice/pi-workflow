// H2-06 packed selection probe: Chat/translate/use/pin and auto Bug Fix activation.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const workflowRepo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidenceRoot = process.env.H2_SELECTION_EVIDENCE ?? path.join(workflowRepo, 'docs/acceptance/2026-12-10-h2/h2-06-selection');
const root = path.join('/tmp', `h2-selection-${process.pid}-${Date.now()}`);
const pi = '/Users/jackice/.bun/bin/pi';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function pack(name, repo, build = false) {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  if (build) run('bun', ['run', 'build'], repo);
  const line = run('npm', ['pack', '--pack-destination', dir], repo).trim().split('\n').pop();
  const tarball = path.join(dir, line); const extract = path.join(root, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], dir);
  const packageDir = path.join(extract, 'package'); symlinkSync(path.join(repo, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, sha256: sha(readFileSync(tarball)) };
}
rmSync(evidenceRoot, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
mkdirSync(evidenceRoot, { recursive: true }); mkdirSync(root, { recursive: true });
const workflow = pack('workflow', workflowRepo, true);
const subagents = pack('subagents', subagentsRepo, true);
const gate = pack('gate', gateRepo);
const agentDir = path.join(root, 'agent'); const work = path.join(root, 'work');
mkdirSync(agentDir, { recursive: true }); mkdirSync(work, { recursive: true });
writeFileSync(path.join(work, 'README.md'), 'selection fixture\n');
writeFileSync(path.join(work, 'calc.js'), 'export const add = (a, b) => a - b;\n');
writeFileSync(path.join(work, 'calc.fixed.js'), 'export const add = (a, b) => a + b;\n');
writeFileSync(path.join(work, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { add } from './calc.js';\nassert.equal(add(2, 3), 5);\n");
run('git', ['init', '-q', '-b', 'main'], work); run('git', ['config', 'user.email', 'h2@example.com'], work); run('git', ['config', 'user.name', 'H2'], work); run('git', ['add', '-A'], work); run('git', ['commit', '-qm', 'base'], work);
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
const payloadLog = path.join(evidenceRoot, 'payload.jsonl');
const log = path.join(evidenceRoot, 'events.jsonl');
const child = spawn(pi, [
  '--agent-dir', agentDir, '--session-id', 'h2-selection-session', '--session-dir', path.join(root, 'sessions'), '--no-extensions',
  '-e', path.join(workflowRepo, 'probes/h1-parent-probe-v251.mjs'),
  '-e', path.join(workflow.packageDir, 'bundle/index.js'),
  '-e', path.join(subagents.packageDir, 'bundle/index.js'),
  '-e', path.join(gate.packageDir, 'index.ts'),
  '-e', path.join(workflowRepo, 'probes/h2-payload-probe.mjs'),
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc',
], {
  cwd: work,
  env: {
    ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1',
    PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(workflowRepo, 'probes/h1-child-provider-v251.mjs'),
    H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_FAUX: '1', H1_LOG: log,
    H1_T0: String(Date.now()), H1_CHILD_OUTPUT: 'H1_CHILD_OK', H2_PAYLOAD_LOG: payloadLog,
    H1_RESPONSES: JSON.stringify(['CHAT_REPLY', 'TRANSLATE_REPLY', 'PINNED_CHAT_REPLY', 'BUGFIX_ACTIVATED']),
    PI_APPROVAL_ACTIVITY: '1',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stdout = ''; let stderr = '';
child.stdout.on('data', (chunk) => { stdout += chunk; });
child.stderr.on('data', (chunk) => { stderr += chunk; });
let next = 0;
function rpc(record, timeout = 30000) {
  const id = record.id ?? `h2-sel-${++next}`;
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ }
      }
    };
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error(`rpc timeout ${id}`)); }, timeout);
    child.stdout.on('data', onData);
    child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
}
const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
const runCount = () => existsSync(runsRoot) ? readdirSync(runsRoot).length : 0;
const payloads = () => existsSync(payloadLog) ? readFileSync(payloadLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
let result;
try {
  await sleep(1000);
  await rpc({ type: 'prompt', message: 'hello, explain this API' });
  await sleep(500);
  const chatCount = runCount();
  const chatPayload = payloads().find((entry) => entry.prompt === 'hello, explain this API');
  await rpc({ type: 'prompt', message: '/workflow use translate' });
  await sleep(300);
  await rpc({ type: 'prompt', message: 'fix the broken parser' });
  await sleep(500);
  const translateCount = runCount();
  const translatePayload = payloads().find((entry) => entry.prompt === 'fix the broken parser');
  await rpc({ type: 'prompt', message: '/workflow pin chat' });
  await sleep(300);
  await rpc({ type: 'prompt', message: 'fix the broken parser' });
  await sleep(500);
  const pinnedCount = runCount();
  await rpc({ type: 'prompt', message: '/workflow unpin' });
  await sleep(300);
  await rpc({ type: 'prompt', message: 'fix the broken parser' });
  await sleep(1000);
  const autoCount = runCount();
  const checks = {
    chatNoRun: chatCount === 0,
    chatPayloadInjected: String(chatPayload?.systemPrompt ?? '').includes('Workflow selection: chat') && String(chatPayload?.systemPrompt ?? '').includes('Available workflows:'),
    explicitTranslateNoRun: translateCount === 0 && String(translatePayload?.systemPrompt ?? '').includes('Workflow selection: translate (explicit)'),
    pinnedChatNoRun: pinnedCount === 0,
    autoBugFixRun: autoCount === 1,
  };
  result = { generatedAt: new Date().toISOString(), packages: { workflow: workflow.sha256, subagents: subagents.sha256, gate: gate.sha256 }, checks, allPassed: Object.values(checks).every(Boolean), payloads: payloads().map((entry) => ({ prompt: entry.prompt, selected: /Workflow selection: ([a-z-]+)/u.exec(entry.systemPrompt ?? '')?.[1] })), evidence: { log, payload: payloadLog, stdout: path.join(evidenceRoot, 'stdout.txt') } };
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}\n---ERROR---\n${String(error)}`);
  throw error;
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  rmSync(root, { recursive: true, force: true });
}
