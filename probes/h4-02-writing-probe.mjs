import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h4/non-git-writing');
const work = `/tmp/h4-writing-${process.pid}-${Date.now()}`;
const pi = '/Users/jackice/.bun/bin/pi';
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (v) => createHash('sha256').update(v).digest('hex');
function pack(name, dir, build = false) {
  const out = path.join(work, name); mkdirSync(out, { recursive: true });
  if (build) run('bun', ['run', 'build'], dir);
  const line = run('npm', ['pack', '--pack-destination', out], dir).trim().split('\n').pop();
  const tarball = path.join(out, line); const extract = path.join(work, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], out);
  const packageDir = path.join(extract, 'package'); symlinkSync(path.join(dir, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, sha256: sha(readFileSync(tarball)) };
}
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const wf = pack('workflow', repo, true); const sa = pack('subagents', subagents, true);
const agentDir = path.join(work, 'agent'); const project = path.join(work, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true }); writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [project] }));
writeFileSync(path.join(agentDir, 'settings.json'), '{}');
mkdirSync(path.join(project, '.pi', 'workflows'), { recursive: true });
writeFileSync(path.join(project, '.pi', 'workflows', 'custom-simple.yaml'), 'version: 1\nid: custom-simple\nmode: writing\nrisk: simple\nstages:\n  - id: draft\n    kind: artifact\n    skill: writing-plans\n    produces: draft\n  - id: done\n    kind: complete\n');
const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h4-writing', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '-e', path.join(sa.packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc', '--approve'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify(['WRITING_DONE']) }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (record) => new Promise((resolve, reject) => { const id = `w-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 30000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
try { await new Promise((r) => setTimeout(r, 900)); await rpc({ type: 'prompt', message: '/workflow use custom' }); await rpc({ type: 'prompt', message: 'write a document' }); await new Promise((r) => setTimeout(r, 800)); }
finally { child.stdin.end(); await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(t); resolve(); }); }); }
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
const runs = path.join(agentDir, 'workflows', 'v2', 'runs'); const ids = existsSync(runs) ? readdirSync(runs) : [];
const mode = ids.map((id) => { try { return /"mode":"(writing|plan|coding)"/u.exec(readFileSync(path.join(runs, id, 'events.jsonl'), 'utf8'))?.[1]; } catch { return undefined; } }).find(Boolean);
const checks = { noGit: !existsSync(path.join(project, '.git')), writingRun: mode === 'writing', noWorkspace: !existsSync(path.join(agentDir, 'subagents', 'runtime-v2', 'worktrees')) };
const summary = { generatedAt: new Date().toISOString(), packages: { workflow: wf.sha256, subagents: sa.sha256 }, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
