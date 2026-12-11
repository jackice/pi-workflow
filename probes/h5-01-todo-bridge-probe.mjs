import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const todoRepo = '/Users/jackice/dev/src/github.com/jackice/pi-session-todo';
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h5/todo-bridge');
const work = `/tmp/h5-todo-${process.pid}-${Date.now()}`;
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
const toolLog = path.join(evidence, 'tool-events.jsonl');
const manualCall = { calls: [{ name: 'h5_manual_todo', args: {} }] };
const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h5-todo', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(repo, 'probes/h5-01-manual-todo-driver.mjs'), '-e', path.join(subagents.packageDir, 'bundle/index.js'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '-e', path.join(todo.packageDir, 'index.ts'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([manualCall, 'DONE_OK']), H1_LOG: toolLog, H5_TODO_EVENT_LOG: path.join(evidence, 'snapshot-events.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (record) => new Promise((resolve, reject) => { const id = `c-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 30000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
let summary;
try {
  await new Promise((resolve) => setTimeout(resolve, 900));
  await rpc({ type: 'prompt', message: 'init and complete manual todo' });
  await rpc({ type: 'prompt', message: '/workflow todo-status' });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const notices = [...out.matchAll(/\{"type":"extension_ui_request"[^\n]*/g)].map((match) => { try { return JSON.parse(match[0]); } catch { return undefined; } }).filter(Boolean);
  const manual = notices.map((item) => { try { return JSON.parse(item.message); } catch { return undefined; } }).find((value) => value?.manualTodo !== undefined)?.manualTodo;
  const checks = {
    todoInitialized: manual?.snapshot?.phases?.[0]?.tasks?.[0]?.content === 'manual task',
    manualDoneVisible: manual?.snapshot?.phases?.[0]?.tasks?.[0]?.status === 'completed',
    bridgeRevision: typeof manual?.revision === 'number' && manual.revision > 0,
    noRunMutation: manual?.snapshot !== undefined && manual.snapshot.revision === manual.revision,
  };
  summary = { generatedAt: new Date().toISOString(), packages: { workflow: wf.sha256, subagents: subagents.sha256, sessionTodo: todo.sha256 }, checks, allPassed: Object.values(checks).every(Boolean) };
} catch (error) {
  summary = { generatedAt: new Date().toISOString(), packages: { workflow: wf.sha256, subagents: subagents.sha256, sessionTodo: todo.sha256 }, checks: { error: false }, error: String(error), allPassed: false };
} finally {
  writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
  child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
}
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
