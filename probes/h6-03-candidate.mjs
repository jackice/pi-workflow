import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidateBinding } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gate = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const todo = '/Users/jackice/dev/src/github.com/jackice/pi-session-todo';
const evidence = process.env.H6_EVIDENCE_DIR ? path.resolve(process.env.H6_EVIDENCE_DIR) : path.join(repo, 'docs/acceptance/2026-12-11-h6/h6-03');
const work = `/tmp/h6-03-${process.pid}-${Date.now()}`;
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
function pack(name, dir, build = false) {
  const out = path.join(work, name); mkdirSync(out, { recursive: true });
  if (build) run('bun', ['run', 'build'], dir);
  const line = run('npm', ['pack', '--pack-destination', out], dir).trim().split('\n').pop();
  const tarball = path.join(out, line); const extract = path.join(work, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], out);
  const packageDir = path.join(extract, 'package'); symlinkSync(path.join(dir, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, tarball, sha256: sha(readFileSync(tarball)), gitHead: run('git', ['rev-parse', 'HEAD'], dir).trim(), version: JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version };
}
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const candidateRoot = process.env.H6_CANDIDATE_ROOT ? path.resolve(process.env.H6_CANDIDATE_ROOT) : path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate');
const candidate = process.env.H6_USE_CANDIDATE === '1' ? JSON.parse(readFileSync(path.join(candidateRoot, 'result.json'), 'utf8')) : undefined;
const packageDirs = { workflow: repo, subagents, gate, todo };
const packages = candidate === undefined
  ? { workflow: pack('workflow', repo, true), subagents: pack('subagents', subagents, true), gate: pack('gate', gate), todo: pack('todo', todo) }
  : Object.fromEntries(Object.entries(packageDirs).map(([name, dir]) => {
    const meta = candidate.packages[name];
    const tarball = path.join(candidateRoot, 'packages', meta.tarball);
    const extract = path.join(work, `${name}-extract`); mkdirSync(extract, { recursive: true });
    run('tar', ['-xzf', tarball, '-C', extract], work);
    const packageDir = path.join(extract, 'package');
    symlinkSync(path.join(dir, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
    return [name, { packageDir, tarball, sha256: sha(readFileSync(tarball)), gitHead: meta.gitHead, version: JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')).version }];
  }));
const entries = [path.join(packages.workflow.packageDir, 'bundle/index.js'), path.join(packages.subagents.packageDir, 'bundle/index.js'), path.join(packages.gate.packageDir, 'index.ts'), path.join(packages.todo.packageDir, 'index.ts')];
const agentDir = path.join(work, 'agent'); mkdirSync(agentDir, { recursive: true }); writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
const piEntry = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const { discoverAndLoadExtensions } = await import(pathToFileURL(piEntry).href);
const loaded = await discoverAndLoadExtensions(entries, '/tmp', agentDir);
const tools = loaded.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).entries()]);
const commands = loaded.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]).sort();
const task = tools.find(([name]) => name === 'task')?.[1];
const schema = task?.definition?.parameters ?? task?.definition?.schema ?? task?.parameters;
const properties = Object.keys(schema?.properties ?? {}).sort();
const process1 = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'h6-candidate', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), ...entries.flatMap((entry) => ['-e', entry]), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: work, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([]), H1_LOG: path.join(evidence, 'events.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; process1.stdout.on('data', (chunk) => { out += chunk; }); process1.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (record) => new Promise((resolve, reject) => { const id = `c-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { process1.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { process1.stdout.off('data', onData); reject(new Error('timeout')); }, 20000); process1.stdout.on('data', onData); process1.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
let status;
try { await new Promise((resolve) => setTimeout(resolve, 900)); status = await rpc({ type: 'prompt', message: '/workflow status' }); } catch (error) { err += `\n${String(error)}`; }
await new Promise((resolve) => setTimeout(resolve, 300)); process1.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { process1.kill('SIGKILL'); resolve(); }, 1500); process1.on('close', () => { clearTimeout(timer); resolve(); }); });
const checks = {
  noLoadErrors: loaded.errors.length === 0,
  noLoadWarnings: loaded.warnings.length === 0,
  workflowTool: tools.some(([name]) => name === 'workflow'),
  workflowCommand: commands.includes('workflow'),
  subagentsCommand: commands.includes('subagents'),
  sessionTodoTool: tools.some(([name]) => name === 'session_todo'),
  noLegacyTaskFields: !properties.includes('deliveryId') && !properties.includes('nodeId'),
  isolatedAgentDir: agentDir.startsWith('/tmp/'),
  statusAccepted: status?.success === true,
};
const candidateLoaded = {
  workflow: { path: path.join(packages.workflow.packageDir, 'bundle/index.js'), sha256: sha(readFileSync(path.join(packages.workflow.packageDir, 'bundle/index.js'))) },
  subagents: { path: path.join(packages.subagents.packageDir, 'bundle/index.js'), sha256: sha(readFileSync(path.join(packages.subagents.packageDir, 'bundle/index.js'))) },
  gate: { path: path.join(packages.gate.packageDir, 'index.ts'), sha256: sha(readFileSync(path.join(packages.gate.packageDir, 'index.ts'))) },
};
const binding = candidateBinding(repo, { loaded: candidateLoaded });
const summary = { generatedAt: new Date().toISOString(), binding, packages: Object.fromEntries(Object.entries(packages).map(([name, value]) => [name, { version: value.version, gitHead: value.gitHead, sha256: value.sha256, tarball: path.basename(value.tarball) }])), entries, commands, toolNames: tools.map(([name]) => name).sort(), taskProperties: properties, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
