import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h5/crash/workspace');
const work = `/tmp/h5-ws-${process.pid}-${Date.now()}`;
const pi = '/Users/jackice/.bun/bin/pi';
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
run('bun', ['run', 'build'], subagents);
const packOut = path.join(work, 'pack'); mkdirSync(packOut, { recursive: true });
const nameLine = run('npm', ['pack', '--pack-destination', packOut], subagents).trim().split('\n').pop();
const tarball = path.join(packOut, nameLine);
const extract = path.join(work, 'extract'); mkdirSync(extract, { recursive: true });
run('tar', ['-xzf', tarball, '-C', extract], packOut);
const packageDir = path.join(extract, 'package'); symlinkSync(path.join(subagents, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
const agentDir = path.join(work, 'agent'); const project = path.join(work, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
run('git', ['init', '-q', '-b', 'main'], project); run('git', ['config', 'user.email', 'h5@example.test'], project); run('git', ['config', 'user.name', 'h5'], project); writeFileSync(path.join(project, 'a.txt'), 'base\n'); run('git', ['add', '.'], project); run('git', ['commit', '-qm', 'base'], project);
writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
const log = path.join(evidence, 'events.jsonl');
const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', 'h5-workspace', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(repo, 'probes/h5-02-workspace-driver.mjs'), '-e', path.join(packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(repo, 'probes/h1-child-provider-v251.mjs'), H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([{ calls: [{ name: 'h5_workspace_matrix', args: {} }] }, 'WORKSPACE_DONE']), H1_LOG: log, H1_CHILD_OUTPUT: 'H5_WS_CHILD' }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (record) => new Promise((resolve, reject) => { const id = `c-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 40000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
let summary;
try {
  await new Promise((resolve) => setTimeout(resolve, 900));
  await rpc({ type: 'prompt', message: 'run workspace matrix' });
  await new Promise((resolve) => setTimeout(resolve, 800));
  const entries = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const tool = entries.find((entry) => entry.event === 'tool_result' && entry.toolName === 'h5_workspace_matrix');
  const details = (() => { try { return JSON.parse(tool?.text ?? '{}'); } catch { return {}; } })();
  summary = { generatedAt: new Date().toISOString(), package: { tarball: nameLine, sha256: sha(readFileSync(tarball)), gitHead: run('git', ['rev-parse', 'HEAD'], subagents).trim() }, checks: details.checks ?? {}, details, allPassed: tool?.isError === false && details.checks !== undefined && Object.values(details.checks).every(Boolean) };
} catch (error) {
  summary = { generatedAt: new Date().toISOString(), checks: { error: false }, error: String(error), allPassed: false };
} finally {
  writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
  child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
}
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
