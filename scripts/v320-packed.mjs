// V3.2.0 H8 packed 实装验收：隔离安装冻结 tarball，真实 Pi RPC 加载安装包并跑 Native + Investigation 完整提交。
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback; };
const outDir = path.resolve(arg('--out-dir', path.join(repo, 'docs/v320', 'h8-evidence')));
let tarball = arg('--tarball', undefined);
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.V320_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync(outDir, { recursive: true });

if (tarball === undefined) {
  const packDir = path.join(outDir, 'pack');
  mkdirSync(packDir, { recursive: true });
  const name = execFileSync('npm', ['pack', '--pack-destination', packDir], { cwd: repo, encoding: 'utf8' }).trim().split('\n').pop();
  tarball = path.join(packDir, name);
}
tarball = path.resolve(tarball);
const result = { version: 1, generatedAt: new Date().toISOString(), ok: false, tarball: { path: path.relative(repo, tarball), sha256: sha(tarball) }, checks: {}, platform: process.platform, node: process.version, piBin };
const work = mkdtempSync(path.join(tmpdir(), 'v320-packed-'));

class Rpc {
  constructor(child) {
    this.child = child; this.pending = new Map(); this.events = []; this.notes = []; this.buffer = ''; this.stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      for (;;) {
        const index = this.buffer.indexOf('\n'); if (index < 0) break;
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
        let record; try { record = JSON.parse(line); } catch { continue; }
        this.events.push(record);
        if (record.type === 'response' && typeof record.id === 'string') { const cb = this.pending.get(record.id); if (cb) { this.pending.delete(record.id); cb(record); } }
        if (record.type === 'extension_ui_request' && record.method === 'notify') this.notes.push(String(record.message ?? ''));
      }
    });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }
  write(value) { this.child.stdin.write(`${JSON.stringify(value)}\n`); }
  command(type, payload = {}, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const id = `${type}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${type}_TIMEOUT`)); }, timeout);
      this.pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
      this.write({ id, type, ...payload });
    });
  }
}

try {
  // 1) 隔离 npm 安装 frozen tarball，并核对包内容/7 YAML/版本
  const prefix = path.join(work, 'prefix');
  execFileSync('npm', ['install', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', tarball], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  const installed = path.join(prefix, 'node_modules', '@jackice', 'pi-workflow');
  const pkg = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8'));
  const bundle = path.join(installed, 'bundle', 'index.js');
  const extract = path.join(work, 'extract'); mkdirSync(extract, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', extract]);
  const packedRoot = path.join(extract, 'package');
  const packedBundle = path.join(packedRoot, 'bundle', 'index.js');
  const tarFiles = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).trim().split('\n').filter((n) => n !== 'package/').map((n) => n.replace(/^package\//u, '')).sort();
  const installedFiles = [];
  const walk = (dir, rel = '') => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const next = path.join(dir, entry.name); const r = rel === '' ? entry.name : `${rel}/${entry.name}`; if (entry.isDirectory()) walk(next, r); else installedFiles.push(r); } };
  walk(installed);
  const expectedWorkflows = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'];
  const installedWorkflows = readdirSync(path.join(installed, 'workflows')).filter((n) => n.endsWith('.yaml')).map((n) => n.slice(0, -5)).sort();
  result.install = { version: pkg.version, bundle: path.relative(repo, bundle), bundleSha256: sha(bundle), packedBundleSha256: sha(packedBundle), tarFiles: tarFiles.length, installedFiles: installedFiles.length, workflows: installedWorkflows };
  result.checks.installedVersion = pkg.version === JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
  result.checks.bundleHashMatchesTar = sha(bundle) === sha(packedBundle);
  result.checks.packageFilesMatchTar = installedFiles.length >= tarFiles.length && tarFiles.every((entry) => existsSync(path.join(installed, entry)) || installedFiles.includes(entry));
  result.checks.sevenWorkflows = installedWorkflows.length === 7 && expectedWorkflows.every((id) => installedWorkflows.includes(id));

  // 2) 真实 Pi RPC 加载安装后的 bundle（隔离 agentDir/project，faux deterministic provider）
  const agentDir = path.join(work, 'agent');
  const project = path.join(work, 'project');
  const sessions = path.join(work, 'sessions');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true }, subagents: { defaultModel: 'v320-faux/h0', defaultThinking: 'medium' } }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [project], preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, null, 2));
  execFileSync('git', ['init', '-q'], { cwd: project });
  execFileSync('git', ['config', 'user.email', 'h8@example.test'], { cwd: project });
  execFileSync('git', ['config', 'user.name', 'H8'], { cwd: project });
  writeFileSync(path.join(project, 'README.md'), '# V320 H8 packed demo\n\nThe README contains fixture facts.\n');
  execFileSync('git', ['add', '.'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: project });
  const subagentsBundle = process.env.V320_SUBAGENTS_BUNDLE ?? (existsSync(path.join(homedir(), '.pi/agent/npm/node_modules/@jackice/pi-subagents/bundle/index.js')) ? path.join(homedir(), '.pi/agent/npm/node_modules/@jackice/pi-subagents/bundle/index.js') : path.resolve(repo, '../pi-subagents/bundle/index.js'));
  if (!existsSync(subagentsBundle)) throw new Error(`subagents bundle missing: ${subagentsBundle}`);
  const logFile = path.join(outDir, 'packed-events.jsonl');
  writeFileSync(logFile, '');
  const responses = [
    'NATIVE_PACKED_OK',
    { calls: [{ name: 'workflow', args: { action: 'submit', content: { body: 'packed investigation report', coverage: ['README.md'], evidenceRefs: ['README.md'] } } }] },
    'INVESTIGATION_PACKED_DONE',
  ];
  const child = spawn(piBin, [
    '--mode', 'rpc', '--agent-dir', agentDir, '--session-dir', sessions, '--no-extensions',
    '-e', path.join(repo, 'probes/v320-h0-driver.mjs'), '-e', subagentsBundle, '-e', bundle,
    '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--tools', 'workflow,read,grep,find,ls', '--model', 'v320-faux/h0',
  ], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, V320_LOG: logFile, V320_PI_AI: piAi, V320_RESPONSES: JSON.stringify(responses), PI_OFFLINE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  const rpc = new Rpc(child);
  await sleep(1000);
  const failures = [];
  try {
    const native = await rpc.command('prompt', { message: 'ordinary native question' }, 60000);
    if (native?.success !== true) failures.push('native prompt failed');
    await sleep(1200);
    const logAfterNative = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    const runsBefore = path.join(agentDir, 'workflows/v3/runs');
    const nativeRunCount = existsSync(runsBefore) ? readdirSync(runsBefore).length : 0;
    result.checks.nativeNoWorkflowRun = !logAfterNative.includes('"event":"projection_v2"') && nativeRunCount === 0;
    const inspect = await rpc.command('prompt', { message: '/workflow inspect writing' }, 30000);
    if (inspect?.success !== true) failures.push('inspect command failed');
    await sleep(200);
    result.checks.inspectWriting = rpc.notes.some((n) => n.includes('"id":"writing"') && n.includes('"execution":"managed"'));
    const use = await rpc.command('prompt', { message: '/workflow use investigation' }, 30000);
    if (use?.success !== true) failures.push('use command failed');
    await sleep(200);
    const runsRoot = path.join(agentDir, 'workflows/v3/runs');
    const beforeIds = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
    const prompt = await rpc.command('prompt', { message: 'investigate README claims and submit the evidence report' }, 120000);
    if (prompt?.success !== true) failures.push('investigation prompt failed');
    let finalState;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const ids = existsSync(runsRoot) ? readdirSync(runsRoot).filter((id) => !beforeIds.includes(id)) : [];
      for (const id of ids) {
        try {
          const state = JSON.parse(readFileSync(path.join(runsRoot, id, 'state.json'), 'utf8')).state;
          finalState = state;
          if (state.status === 'completed' || state.status === 'blocked' || state.status === 'cancelled') break;
        } catch { /* mid-write */ }
      }
      if (finalState !== undefined && (finalState.status === 'completed' || finalState.status === 'blocked' || finalState.status === 'cancelled')) break;
      await sleep(150);
    }
    await sleep(300);
    await rpc.command('abort', {}, 15000).catch(() => undefined);
    const log = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return {}; } }) : [];
    const projections = log.filter((event) => event.event === 'projection_v2');
    result.workflow = { runId: finalState?.id, status: finalState?.status, cursor: finalState?.cursor, projectionCount: projections.length, notifications: rpc.notes.slice(-8) };
    result.checks.workflowStarted = finalState !== undefined;
    result.checks.workflowCompleted = finalState?.status === 'completed';
    result.checks.projectionEmitted = projections.length > 0;
    result.checks.noUsageError = !rpc.notes.some((n) => /usage: \/workflow|Error:/u.test(n));
    result.checks.noProcessCrash = child.exitCode === null || child.exitCode === 0;
  } finally {
    child.kill('SIGTERM');
    await sleep(200);
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    writeFileSync(path.join(outDir, 'packed-rpc-notes.json'), JSON.stringify({ notes: rpc.notes, failures, stderrTail: rpc.stderr.slice(-2000) }, null, 2));
  }
  const checkValues = Object.values(result.checks);
  result.ok = checkValues.length > 0 && checkValues.every((value) => value === true);
  result.passedChecks = checkValues.filter((value) => value === true).length;
  result.totalChecks = checkValues.length;
  writeFileSync(path.join(outDir, 'packed.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  result.error = String(error?.stderr ?? error?.message ?? error);
  writeFileSync(path.join(outDir, 'packed.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.error(result.error);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (!result.ok) process.exitCode = 1;
