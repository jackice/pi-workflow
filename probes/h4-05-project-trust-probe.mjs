import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const candidateBundles = resolveCandidateBundles(repo);
const evidence = path.resolve(process.env.H4_TRUST_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-11-h4/project-trust'));
const work = `/tmp/h4-trust-${process.pid}-${Date.now()}`;
const pi = '/Users/jackice/.bun/bin/pi';
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (v) => createHash('sha256').update(v).digest('hex');
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const wf = { packageDir: candidateBundles.packages.workflow.packageDir, sha256: candidateBundles.packages.workflow.tarballSha };
const sa = { packageDir: candidateBundles.packages.subagents.packageDir, sha256: candidateBundles.packages.subagents.tarballSha };
const base = path.join(work, 'project'); mkdirSync(base, { recursive: true }); run('git', ['init', '-q', '-b', 'main'], base); run('git', ['config', 'user.email', 'h4@example.com'], base); run('git', ['config', 'user.name', 'H4'], base); writeFileSync(path.join(base, 'a.txt'), 'a'); run('git', ['add', '-A'], base); run('git', ['commit', '-qm', 'base'], base);
const globalYaml = `version: 1\nid: custom-simple\nmode: plan\nrisk: simple\nstages:\n  - id: draft\n    kind: artifact\n    skill: writing-plans\n    produces: draft\n  - id: done\n    kind: complete\n`;
const projectYaml = `version: 1\nid: custom-simple\nmode: writing\nrisk: simple\nstages:\n  - id: draft\n    kind: artifact\n    skill: writing-plans\n    produces: draft\n  - id: done\n    kind: complete\n`;
mkdirSync(path.join(base, '.pi', 'workflows'), { recursive: true }); writeFileSync(path.join(base, '.pi', 'workflows', 'custom-simple.yaml'), projectYaml);
async function scenario(name, approve, roots) {
  const agentDir = path.join(work, `agent-${name}`); mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  writeFileSync(path.join(agentDir, 'workflows', 'custom-simple.yaml'), globalYaml);
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: roots ? [base] : [] }));
  writeFileSync(path.join(agentDir, 'settings.json'), '{}');
  const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', `h4-${name}`, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '-e', path.join(sa.packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc', approve ? '--approve' : '--no-approve'], { cwd: base, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify(['H4_TRUST_DONE']) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  let seq = 0;
  const rpc = (record) => new Promise((resolve, reject) => { const id = `h4-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 30000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
  try { await new Promise((r) => setTimeout(r, 900)); await rpc({ type: 'prompt', message: '/workflow use custom' }); await new Promise((r) => setTimeout(r, 300)); await rpc({ type: 'prompt', message: 'write a document' }); await new Promise((r) => setTimeout(r, 800)); }
  finally { child.stdin.end(); await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(t); resolve(); }); }); }
  writeFileSync(path.join(evidence, `${name}-stdout.txt`), `${out}\n---STDERR---\n${err}`);
  const runs = path.join(agentDir, 'workflows', 'v2', 'runs');
  const runIds = existsSync(runs) ? readdirSync(runs) : [];
  const mode = runIds.map((id) => { try { return /"mode":"(writing|plan|coding)"/u.exec(readFileSync(path.join(runs, id, 'events.jsonl'), 'utf8'))?.[1]; } catch { return undefined; } }).find((value) => value !== undefined);
  return { name, runCount: runIds.length, mode, agentDir };
}
async function reloadScenario(agentDir) {
  const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h4-optin', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(wf.packageDir, 'bundle/index.js'), '-e', path.join(sa.packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc', '--approve'], { cwd: base, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify(['H4_RELOAD_DONE']) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  child.stdin.write(`${JSON.stringify({ type: 'prompt', message: 'write another document', id: 'h4-reload' })}
`);
  await new Promise((r) => setTimeout(r, 1200));
  child.stdin.end(); await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(t); resolve(); }); });
  writeFileSync(path.join(evidence, 'reload-stdout.txt'), `${out}\n---STDERR---\n${err}`);
  return out.includes('STALE_WORKFLOW');
}
const untrusted = await scenario('untrusted', false, true);
const noOptin = await scenario('no-optin', true, false);
const optin = await scenario('optin', true, true);
const revoked = await scenario('revoked', true, false);
const changedProjectYaml = `version: 1\nid: custom-simple\nmode: writing\nrisk: simple\nstages:\n  - id: draft\n    kind: artifact\n    skill: writing-plans\n    produces: draft\n  - id: check\n    kind: verify\n    scope: integration\n  - id: done\n    kind: complete\n`;
writeFileSync(path.join(base, '.pi', 'workflows', 'custom-simple.yaml'), changedProjectYaml);
const reloadBlocked = await reloadScenario(optin.agentDir);
const checks = {
  untrustedUsesGlobalPlan: untrusted.mode === 'plan',
  trustedNoOptInUsesGlobalPlan: noOptin.mode === 'plan',
  trustedOptInUsesProjectWriting: optin.mode === 'writing',
  revokedUsesGlobalPlan: revoked.mode === 'plan',
  v08ReloadBlocked: reloadBlocked,
};
const result = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), packages: { workflow: wf.sha256, subagents: sa.sha256 }, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
rmSync(work, { recursive: true, force: true });
if (!result.allPassed) process.exitCode = 1;
