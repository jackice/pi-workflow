import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.resolve(process.env.H4_FANOUT_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-11-h4/fanout-dispatch'));
const work = `/tmp/h4-fanout-${process.pid}-${Date.now()}`;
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
writeFileSync(path.join(project, 'a.txt'), 'a'); run('git', ['init', '-q', '-b', 'main'], project); run('git', ['config', 'user.email', 'h4@example.com'], project); run('git', ['config', 'user.name', 'H4'], project); run('git', ['add', '-A'], project); run('git', ['commit', '-qm', 'base'], project);
writeFileSync(path.join(agentDir, 'settings.json'), '{}');
const log = path.join(evidence, 'events.jsonl');
const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h4-fanout', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h4-02-fanout-driver.mjs'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '-e', path.join(sa.packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H4_LOG: log, H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(repo, 'probes/h1-child-provider-v251.mjs'), H1_CHILD_OUTPUT: 'H4_FANOUT_MEMBER' }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (record) => new Promise((resolve, reject) => { const id = `h4f-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 30000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
try { await new Promise((r) => setTimeout(r, 900)); await rpc({ type: 'prompt', message: '/workflow plan investigate' }); await new Promise((r) => setTimeout(r, 300)); await rpc({ type: 'prompt', message: 'run fanout' }); await new Promise((r) => setTimeout(r, 1500)); }
finally { child.stdin.end(); await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(t); resolve(); }); }); }
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
const entries = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const result = entries.find((entry) => entry.event === 'result');
const text = String(result?.text ?? '');
const parsed = (() => { try { return JSON.parse(text); } catch { return undefined; } })();
const runs = path.join(agentDir, 'workflows', 'v2', 'runs');
const reportFound = existsSync(runs) && readdirSync(runs).some((id) => existsSync(path.join(runs, id, 'fanout-report.json')));
const checks = { findings: Array.isArray(parsed?.findings) && parsed.findings.length === 2, findingsText: Array.isArray(parsed?.findings) && parsed.findings.every((finding) => typeof finding?.text === 'string' && finding.text.includes('H4_FANOUT_MEMBER')), evidenceFile: typeof parsed?.evidenceFile === 'string' && parsed.evidenceFile.length > 0, reportPersisted: reportFound };
const summary = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { workflowLoaded: true }), packages: { workflow: wf.sha256, subagents: sa.sha256 }, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
