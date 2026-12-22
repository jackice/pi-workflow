import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gate = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidence = process.env.H3_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-10-h3/managed-check');
const work = process.env.H3_WORK ?? `/tmp/h3-check-${process.pid}-${Date.now()}`;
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
const candidateBundles = resolveCandidateBundles(repo);
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
const wf = { packageDir: candidateBundles.packages.workflow.packageDir, sha256: candidateBundles.packages.workflow.tarballSha };
const sa = { packageDir: candidateBundles.packages.subagents.packageDir, sha256: candidateBundles.packages.subagents.tarballSha };
const gt = { packageDir: candidateBundles.packages.gate.packageDir, sha256: candidateBundles.packages.gate.tarballSha };
const agentDir = path.join(work, 'agent'); const project = path.join(work, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
writeFileSync(path.join(project, 'a.txt'), 'a'); run('git', ['init', '-q', '-b', 'main'], project); run('git', ['config', 'user.email', 'h3@example.com'], project); run('git', ['config', 'user.name', 'H3'], project); run('git', ['add', '-A'], project); run('git', ['commit', '-qm', 'base'], project);
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
async function scenario(name) {
  const log = path.join(evidence, `${name}-events.jsonl`);
  const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', `h3-${name}`, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'),
  '-e', path.join(repo, 'probes/h3-managed-check-driver.mjs'), '-e', path.join(gt.packageDir, 'index.ts'), '-e', path.join(sa.packageDir, 'bundle/index.js'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H3_LOG: log, H3_WORKFLOW_REPO: repo, PI_APPROVAL_ACTIVITY: '1', H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify(['H3_DONE']) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  let id = 0;
  const rpc = (record) => new Promise((resolve, reject) => { const rid = `h3-${++id}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === rid) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 30000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id: rid })}\n`); });
  try { await new Promise((r) => setTimeout(r, 900)); await rpc({ type: 'prompt', message: `/h3-check ${name}` }); await new Promise((r) => setTimeout(r, 1200)); }
  finally { child.stdin.end(); await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(t); resolve(); }); }); }
  writeFileSync(path.join(evidence, `${name}-stdout.txt`), `${out}\n---STDERR---\n${err}`);
  const entries = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  return entries.find((entry) => entry.event === 'result');
}
async function recovery() {
  const state = path.join(evidence, 'crash-state.json'); const log = path.join(evidence, 'recover-events.jsonl');
  const spawnPi = (name, input) => spawn(pi, ['--agent-dir', agentDir, '--session-id', `h3-${name}`, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(repo, 'probes/h3-managed-check-driver.mjs'), '-e', path.join(gt.packageDir, 'index.ts'), '-e', path.join(sa.packageDir, 'bundle/index.js'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H3_LOG: log, H3_WORKFLOW_REPO: repo, H3_STATE: state, PI_APPROVAL_ACTIVITY: '1', H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify(['H3_DONE']) }, stdio: ['pipe', 'pipe', 'pipe'] });
  const invoke = async (name, child) => {
    let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
    await new Promise((r) => setTimeout(r, 900));
    child.stdin.write(`${JSON.stringify({ type: 'prompt', message: `/h3-check ${name}`, id: `rec-${name}` })}\n`);
    await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 8000); child.on('close', () => { clearTimeout(t); resolve(); }); });
    writeFileSync(path.join(evidence, `${name}-restart-stdout.txt`), `${out}\n---STDERR---\n${err}`);
  };
  const crashed = spawnPi('crash', 'crash'); await invoke('crash', crashed);
  if (!existsSync(state)) throw new Error('CRASH_STATE_MISSING');
  const recovered = spawnPi('recover', 'recover'); await invoke('recover', recovered);
  const entries = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  return entries.find((entry) => entry.event === 'result' && entry.scenario === 'recover');
}
const positive = await scenario('positive'); const negative = await scenario('negative'); const recovered = await recovery();
const checks = { positiveSpawned: positive?.scenario === 'positive' && positive.spawned === true, positiveLeaseReleased: positive?.gateBusy === false && positive.activeLeases === 0, positiveClaimReleased: positive?.activeClaims === 0, positiveMarker: positive?.marker === true, negativeBlocked: typeof negative?.blocked === 'string' && negative.blocked.length > 0, negativeNotSpawned: negative?.spawned === false, crashLeaseRecovered: recovered?.recovered?.recovered === true && recovered?.gateBusy === false, crashClaimRetainedUnknown: recovered?.activeClaims === 1 };
const result = { generatedAt: new Date().toISOString(), binding, packages: { workflow: wf.sha256, subagents: sa.sha256, gate: gt.sha256 }, checks, allPassed: Object.values(checks).every(Boolean), positive, negative, recovered };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ checks, positive, negative, allPassed: result.allPassed }, null, 2));
rmSync(work, { recursive: true, force: true });
if (!result.allPassed) process.exitCode = 1;
