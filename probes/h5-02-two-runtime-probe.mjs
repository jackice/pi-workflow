import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h5/crash/two-runtime');
const work = `/tmp/h5-two-${process.pid}-${Date.now()}`;
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
run('bun', ['run', 'build'], subagents);
const packOut = path.join(work, 'pack'); mkdirSync(packOut, { recursive: true });
const nameLine = run('npm', ['pack', '--pack-destination', packOut], subagents).trim().split('\n').pop();
const tarball = path.join(packOut, nameLine); const extract = path.join(work, 'extract'); mkdirSync(extract, { recursive: true });
run('tar', ['-xzf', tarball, '-C', extract], packOut);
const packageDir = path.join(extract, 'package'); symlinkSync(path.join(subagents, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
const agentDir = path.join(work, 'agent'); const project = path.join(work, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
run('git', ['init', '-q', '-b', 'main'], project); run('git', ['config', 'user.email', 'h5@example.test'], project); run('git', ['config', 'user.name', 'h5'], project); writeFileSync(path.join(project, 'a.txt'), 'base\n'); run('git', ['add', '.'], project); run('git', ['commit', '-qm', 'base'], project);
writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
const stateFile = path.join(evidence, 'hold-state.json'); const releaseFile = path.join(evidence, 'release'); const holdDone = path.join(evidence, 'hold-done.json'); const peerReady = path.join(evidence, 'peer-ready.json'); const peerResult = path.join(evidence, 'peer-result.json');
function startPi(session) {
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', session, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(repo, 'probes/h5-02-two-runtime-driver.mjs'), '-e', path.join(packageDir, 'bundle/index.js'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([]) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  let seq = 0;
  const rpc = (message) => new Promise((resolve, reject) => { const id = `c-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 40000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ type: 'prompt', message, id })}\n`); });
  return { child, rpc, output: () => ({ out, err }) };
}
const a = startPi('h5-two-a'); const b = startPi('h5-two-b');
let summary;
try {
  await sleep(900);
  void a.rpc(`/h5-ws-hold ${stateFile} ${releaseFile} ${holdDone}`).catch(() => {});
  for (let i = 0; i < 200 && !existsSync(stateFile); i += 1) await sleep(50);
  if (!existsSync(stateFile)) throw new Error('hold state missing');
  void b.rpc(`/h5-ws-peer ${stateFile} ${peerReady} ${releaseFile} ${peerResult} ${holdDone}`).catch(() => {});
  for (let i = 0; i < 200 && !existsSync(peerReady); i += 1) await sleep(50);
  if (!existsSync(peerReady)) throw new Error('peer ready missing');
  const ready = JSON.parse(readFileSync(peerReady, 'utf8'));
  writeFileSync(releaseFile, 'release\n');
  for (let i = 0; i < 200 && !existsSync(peerResult); i += 1) await sleep(50);
  for (let i = 0; i < 200 && !existsSync(holdDone); i += 1) await sleep(50);
  const peer = existsSync(peerResult) ? JSON.parse(readFileSync(peerResult, 'utf8')) : {};
  const checks = { separateProcesses: a.child.pid !== b.child.pid, readReadAcrossRuntimes: ready.read === true, writeBlockedByPeerRead: ready.writeWhileRead === true && ready.writeWhilePeerRead === true, writeAfterPeerRelease: peer.writeAfterPeerRelease === true, heldClaimReleased: existsSync(holdDone) && JSON.parse(readFileSync(holdDone, 'utf8')).released === true };
  summary = { generatedAt: new Date().toISOString(), package: { tarball: nameLine, sha256: sha(readFileSync(tarball)), gitHead: run('git', ['rev-parse', 'HEAD'], subagents).trim() }, checks, ready, peer, allPassed: Object.values(checks).every(Boolean) };
} catch (error) {
  summary = { generatedAt: new Date().toISOString(), checks: { error: false }, error: String(error), allPassed: false };
} finally {
  writeFileSync(path.join(evidence, 'stdout.txt'), JSON.stringify({ a: a.output(), b: b.output() }, null, 2));
  for (const proc of [a, b]) { proc.child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { proc.child.kill('SIGKILL'); resolve(); }, 1500); proc.child.on('close', () => { clearTimeout(timer); resolve(); }); }); }
}
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
