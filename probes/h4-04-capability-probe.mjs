import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const lspRepo = '/Users/jackice/dev/src/github.com/jackice/pi-lsp';
const dapRepo = '/Users/jackice/dev/src/github.com/jackice/pi-dap';
const dapHost = '/Users/jackice/dev/src/github.com/jackice/dotfiles/pi/.pi/agent/extensions/dap-host-policy.ts';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h4/capabilities');
const work = `/tmp/h4-cap-${process.pid}-${Date.now()}`;
const pi = '/Users/jackice/.bun/bin/pi';
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (v) => createHash('sha256').update(v).digest('hex');
function pack(name, dir) {
  const out = path.join(work, name); mkdirSync(out, { recursive: true });
  const line = run('npm', ['pack', '--pack-destination', out], dir).trim().split('\n').pop();
  const tarball = path.join(out, line); const extract = path.join(work, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], out);
  const packageDir = path.join(extract, 'package'); symlinkSync(path.join(dir, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, sha256: sha(readFileSync(tarball)) };
}
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const wf = pack('workflow', repo); const lsp = pack('lsp', lspRepo); const dap = pack('dap', dapRepo);
const agentDir = path.join(work, 'agent'); const project = path.join(work, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), '{}'); writeFileSync(path.join(agentDir, 'dap.json'), JSON.stringify({ enabled: true }));
async function scenario(name, extensions, commands) {
  const log = path.join(evidence, `${name}.jsonl`);
  const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', `h4-cap-${name}`, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(wf.packageDir, 'bundle/index.js'), ...extensions.flatMap((entry) => ['-e', entry]), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([]), H1_LOG: log }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  let seq = 0;
  const rpc = (record) => new Promise((resolve, reject) => { const id = `c-${++seq}`; let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } }; const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error('timeout')); }, 20000); child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`); });
  try {
    await new Promise((r) => setTimeout(r, 900));
    const results = [];
    for (const message of commands) { try { results.push({ message, response: await rpc({ type: 'prompt', message }) }); } catch (error) { results.push({ message, error: String(error) }); } }
    await new Promise((r) => setTimeout(r, 300));
    return { out, err, results, errors: [...out.matchAll(/"type":"extension_error"[^\n]*/g)].map((match) => match[0]) };
  } finally { child.stdin.end(); await new Promise((resolve) => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(t); resolve(); }); }); }
}
const withTools = await scenario('with-lsp-dap', [path.join(lsp.packageDir, 'dist/index.js'), path.join(dap.packageDir, 'dist/index.js'), dapHost], ['/lsp status', '/dap status', '/workflow status']);
const without = await scenario('without-lsp-dap', [], ['/workflow status']);
writeFileSync(path.join(evidence, 'with-lsp-dap.stdout.txt'), `${withTools.out}\n---STDERR---\n${withTools.err}`);
writeFileSync(path.join(evidence, 'without-lsp-dap.stdout.txt'), `${without.out}\n---STDERR---\n${without.err}`);
const commandsAccepted = (scenarioResult) => scenarioResult.results.every((entry) => entry.response?.success === true && entry.response?.data?.disposition === 'handled');
const checks = { withToolsCommandsAccepted: commandsAccepted(withTools), withoutToolsCommandsAccepted: commandsAccepted(without), withToolsNoExtensionErrors: withTools.errors.length === 0, withoutToolsNoExtensionErrors: without.errors.length === 0 };
const summary = { generatedAt: new Date().toISOString(), packages: { workflow: wf.sha256, lsp: lsp.sha256, dap: dap.sha256 }, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
