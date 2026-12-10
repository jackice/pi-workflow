import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const subagents = path.resolve(repo, '../pi-subagents');
const work = path.join(repo, '.h2');
const evidence = path.join(repo, 'docs/acceptance/2026-12-10-h2/packed-e2e');
const pi = '/Users/jackice/.bun/bin/pi';

function preparePack() {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const packDir = path.join(work, 'pack');
  mkdirSync(packDir, { recursive: true });
  const name = execFileSync('npm', ['pack', '--pack-destination', packDir], { cwd: repo, encoding: 'utf8' }).trim().split('\n').pop();
  const extract = path.join(work, 'extract');
  mkdirSync(extract, { recursive: true });
  execFileSync('tar', ['-xzf', path.join(packDir, name), '-C', extract], { cwd: work });
  // 放在 pi-subagents 下，借用 host peer 依赖解析。
  const dest = path.join(subagents, '.h2-workflow');
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(path.join(extract, 'package'), dest, { recursive: true });
  return { tarball: path.join(packDir, name), entry: path.join(dest, 'bundle/index.js'), sha256: createHash('sha256').update(readFileSync(path.join(packDir, name))).digest('hex') };
}

function prepareTarget(name) {
  const target = path.join(work, name);
  cpSync(path.join(repo, 'tests/fixtures/checks/node'), target, { recursive: true });
  cpSync(path.join(target, 'calc.js'), path.join(target, 'calc.buggy.js'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: target });
  execFileSync('git', ['config', 'user.email', 'h2@example.com'], { cwd: target });
  execFileSync('git', ['config', 'user.name', 'H2'], { cwd: target });
  execFileSync('git', ['add', '-A'], { cwd: target });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: target });
  return target;
}

function runOnce(pack, index, existingTarget) {
  const agentDir = path.join(work, `agent-${index}`);
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const target = existingTarget ?? prepareTarget(`target-${index}`);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(pi, [
      '--agent-dir', agentDir, '--session-dir', path.join(agentDir, 'sessions'),
      '--no-extensions', '-e', pack.entry, '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
      '-p', '/h2-e2e',
    ], { cwd: target, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      const outFile = path.join(agentDir, 'h2-e2e.json');
      const result = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : undefined;
      resolve({ index, code, durationMs: Date.now() - started, target, result, stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 4000) });
    });
  });
}

async function main() {
  const pack = preparePack();
  mkdirSync(evidence, { recursive: true });
  const runs = [];
  for (let index = 0; index < 3; index += 1) runs.push(await runOnce(pack, index));
  // restart：同一工作树重置为 buggy 后重新启动 Pi，仍能完成完整闭环。
  const firstTarget = runs[0]?.target;
  cpSync(path.join(firstTarget, 'calc.buggy.js'), path.join(firstTarget, 'calc.js'));
  const restarted = await runOnce(pack, 10, firstTarget);
  // interrupt：启动后短时 SIGTERM；随后新树重新运行仍完成。
  const interruptedTarget = prepareTarget('target-interrupt');
  const interruptedAgent = path.join(work, 'agent-interrupt');
  mkdirSync(interruptedAgent, { recursive: true });
  const interrupted = await new Promise((resolve) => {
    const child = spawn(pi, ['--agent-dir', interruptedAgent, '--session-dir', path.join(interruptedAgent, 'sessions'), '--no-extensions', '-e', pack.entry, '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '-p', '/h2-e2e'], {
      cwd: interruptedTarget, env: { ...process.env, PI_CODING_AGENT_DIR: interruptedAgent }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    setTimeout(() => child.kill('SIGTERM'), 80);
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  const afterInterrupt = await runOnce(pack, 11);
  // RSS/CPU：用 /usr/bin/time -l 采集一次真实 packed 运行的峰值 RSS。
  const measuredTarget = prepareTarget('target-measured');
  const measuredAgent = path.join(work, 'agent-measured');
  mkdirSync(measuredAgent, { recursive: true });
  let measured;
  try {
    const measuredRun = spawnSync('/usr/bin/time', ['-l', pi, '--agent-dir', measuredAgent, '--session-dir', path.join(measuredAgent, 'sessions'), '--no-extensions', '-e', pack.entry, '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '-p', '/h2-e2e'], {
      cwd: measuredTarget, env: { ...process.env, PI_CODING_AGENT_DIR: measuredAgent }, encoding: 'utf8',
    });
    const rss = /(\d+)\s+maximum resident set size/u.exec(measuredRun.stderr ?? '')?.[1];
    measured = { rssBytes: rss === undefined ? null : Number(rss), ok: existsSync(path.join(measuredAgent, 'h2-e2e.json')) };
  } catch (error) {
    measured = { error: String(error) };
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    tarball: path.basename(pack.tarball),
    tarballSha256: pack.sha256,
    head: execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    runs,
    restarted,
    interrupted,
    afterInterrupt,
    measured,
    tokens: { provider: 'faux', input: 0, output: 0, note: 'packed E2E command path makes no model request' },
    ok: runs.every((run) => run.code === 0 && run.result?.status === 'completed') && restarted.result?.status === 'completed' && afterInterrupt.result?.status === 'completed' && measured.ok === true,
  };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, runs: runs.map((run) => ({ code: run.code, status: run.result?.status, ms: run.durationMs })), restarted: restarted.result?.status, interrupted: interrupted.signal, afterInterrupt: afterInterrupt.result?.status, measured }, null, 2));
}

await main();
