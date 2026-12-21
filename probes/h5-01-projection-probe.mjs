import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const todoRepo = '/Users/jackice/dev/src/github.com/jackice/pi-session-todo';
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.resolve(process.env.H5_PROJECTION_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-11-h5/projection'));
const work = `/tmp/h5-projection-${process.pid}-${Date.now()}`;
const pi = '/Users/jackice/.bun/bin/pi';
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
function pack(name, dir) {
  const out = path.join(work, name); mkdirSync(out, { recursive: true });
  const line = run('npm', ['pack', '--pack-destination', out], dir).trim().split('\n').pop();
  const tarball = path.join(out, line); const extract = path.join(work, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], out);
  const packageDir = path.join(extract, 'package');
  if (existsSync(path.join(dir, 'node_modules'))) symlinkSync(path.join(dir, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, sha256: sha(readFileSync(tarball)) };
}
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const wf = pack('workflow', repo); const todo = pack('session-todo', todoRepo); const subagents = pack('subagents', subagentsRepo);
const agentDir = path.join(work, 'agent'); const project = path.join(work, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
run('git', ['init', '-q'], project); run('git', ['config', 'user.email', 'h5@example.test'], project); run('git', ['config', 'user.name', 'h5'], project); writeFileSync(path.join(project, 'README.md'), '# h5\n'); run('git', ['add', '.'], project); run('git', ['commit', '-qm', 'init'], project);
writeFileSync(path.join(agentDir, 'settings.json'), '{}');
const log = path.join(evidence, 'projection.jsonl');
const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h5-projection', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(repo, 'probes/h5-01-projection-driver.mjs'), '-e', path.join(subagents.packageDir, 'bundle/index.js'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '-e', path.join(todo.packageDir, 'index.ts'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([]), H1_LOG: path.join(evidence, 'faux.jsonl'), H5_PROJECTION_LOG: log }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (record) => new Promise((resolve, reject) => { const id = `c-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 20000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
let summary;
try {
  await new Promise((resolve) => setTimeout(resolve, 900));
  const started = await rpc({ type: 'prompt', message: '/workflow start implement live projection bridge' });
  const status = await rpc({ type: 'prompt', message: '/session-todo status' });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const projections = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const projection = projections.at(-1);
  const checks = {
    startAccepted: started?.success === true,
    sessionTodoAccepted: status?.success === true,
    projectionEmitted: projection?.protocolVersion === 2 && projection?.sessionId === 'h5-projection',
    activePhase: projection?.phases?.some((phase) => phase.status === 'active') === true,
    terminalFalse: projection?.terminal === false,
    noExtensionErrors: !/"type":"extension_error"/.test(out),
  };
  summary = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { workflowLoaded: true }), packages: { workflow: wf.sha256, subagents: subagents.sha256, sessionTodo: todo.sha256 }, checks, allPassed: Object.values(checks).every(Boolean) };
} catch (error) {
  summary = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { workflowLoaded: true }), packages: { workflow: wf.sha256, subagents: subagents.sha256, sessionTodo: todo.sha256 }, checks: { error: false }, error: String(error), allPassed: false };
} finally {
  writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
  child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
}
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
