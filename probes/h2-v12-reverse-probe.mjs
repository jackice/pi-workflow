// H2-06 packed V12: reverse-order same-batch bash before workflow.select must not execute.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';
const workflowRepo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidenceRoot = process.env.H2_V12_EVIDENCE ?? path.join(workflowRepo, 'docs/acceptance/2026-12-10-h2/v12-reverse');
const root = path.join('/tmp', `h2-v12r-${process.pid}-${Date.now()}`);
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
writeFileSync(path.join(work, 'a.txt'), 'a'); writeFileSync(path.join(work, 'calc.js'), 'module.exports = 1;\n');
run('git', ['init', '-q', '-b', 'main'], work); run('git', ['config', 'user.email', 'h2@example.com'], work); run('git', ['config', 'user.name', 'H2'], work); run('git', ['add', '-A'], work); run('git', ['commit', '-qm', 'base'], work);
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
const log = path.join(evidenceRoot, 'events.jsonl');
const responses = [{ calls: [
  { name: 'bash', args: { command: 'echo REVERSE > reverse-marker' } },
  { name: 'workflow', args: { action: 'select', workflowId: 'chat' } },
] }, 'DONE', { calls: [
  { name: 'workflow', args: { action: 'select', workflowId: 'bug-fix', goal: 'fix calc' } },
  { name: 'task', args: { action: 'run', goal: 'g', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'x' }] } },
  { name: 'bash', args: { command: 'echo MANAGED > managed-marker' } },
  { name: 'edit', args: { path: 'calc.js', edits: [{ oldText: 'module.exports = 1;', newText: 'module.exports = 2;' }] } },
] }, 'DONE'];
const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h2-v12r', '--session-dir', path.join(root, 'sessions'), '--no-extensions',
  '-e', path.join(workflowRepo, 'probes/h1-parent-probe-v251.mjs'),
  '-e', path.join(workflow.packageDir, 'bundle/index.js'),
  '-e', path.join(subagents.packageDir, 'bundle/index.js'),
  '-e', path.join(gate.packageDir, 'index.ts'),
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'],
  { cwd: work, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(workflowRepo, 'probes/h1-child-provider-v251.mjs'), H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_FAUX: '1', H1_LOG: log, H1_T0: String(Date.now()), H1_CHILD_OUTPUT: 'H1_CHILD_OK', H1_RESPONSES: JSON.stringify(responses), PI_APPROVAL_ACTIVITY: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = '';
child.stdout.on('data', (chunk) => { stdout += chunk; }); child.stderr.on('data', (chunk) => { stderr += chunk; });
let next = 0;
function rpc(record, timeout = 30000) {
  const id = record.id ?? `v12r-${++next}`;
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } };
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error(`timeout ${id}`)); }, timeout);
    child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
}
let result;
try {
  await sleep(1000);
  await rpc({ type: 'prompt', message: 'reverse batch' });
  await sleep(1200);
  const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const bashEnd = events.find((entry) => entry.event === 'tool_execution_end' && entry.toolName === 'bash');
  await rpc({ type: 'prompt', message: 'managed batch' });
  await sleep(1500);
  const all = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const managed = all.filter((entry) => entry.event === 'tool_execution_end');
  const checks = { bashBlocked: bashEnd?.isError === true, markerAbsent: !existsSync(path.join(work, 'reverse-marker')), workflowSelectSucceeded: events.some((entry) => entry.event === 'tool_execution_end' && entry.toolName === 'workflow' && entry.isError === false), managedTaskBlocked: managed.some((entry) => entry.toolName === 'task' && entry.isError === true), managedBashBlocked: managed.filter((entry) => entry.toolName === 'bash' && entry.isError === true).length >= 2, managedEditBlocked: managed.some((entry) => entry.toolName === 'edit' && entry.isError === true), managedMarkerAbsent: !existsSync(path.join(work, 'managed-marker')) };
  result = { generatedAt: new Date().toISOString(), binding: candidateBinding(workflowRepo, { workflowLoaded: true }), packages: { workflow: workflow.sha256, subagents: subagents.sha256, gate: gate.sha256 }, checks, allPassed: Object.values(checks).every(Boolean), evidence: { log, stdout: path.join(evidenceRoot, 'stdout.txt') } };
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} finally {
  child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); }); rmSync(root, { recursive: true, force: true });
}
