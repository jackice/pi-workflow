// V3.2.0 H9 生产安装后 smoke：需要 --production-authorized；只读验证已安装包与真实 Pi 生产配置加载。
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback; };
if (!args.includes('--production-authorized')) {
  console.error('PRODUCTION_AUTHORIZATION_REQUIRED: pass --production-authorized after explicit user approval for production smoke');
  process.exit(3);
}
const tarball = path.resolve(arg('--tarball', path.join(repo, 'docs/v320/h9-evidence/pack', 'jackice-pi-workflow-3.2.0.tgz')));
const model = arg('--model', undefined);
if (model === undefined) { console.error('MODEL_REQUIRED: pass --model for production smoke'); process.exit(4); }
if (/^openai-codex\//u.test(model) || model === 'gpt5-proxy/gpt-6-luna') { console.error('MODEL_PROVIDER_UNAVAILABLE: known failed provider/model in H9; pass an explicit working model'); process.exit(4); }
const outDir = path.resolve(arg('--out-dir', path.join(repo, 'docs/v320/h9-evidence/production')));
const prodAgentDir = process.env.PI_PRODUCTION_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const shaFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync(outDir, { recursive: true });
if (!existsSync(tarball)) throw new Error(`tarball missing: ${tarball}`);
const backupDir = path.join(outDir, 'backup');
mkdirSync(backupDir, { recursive: true });
for (const name of ['settings.json', 'models.json', 'models-store.json']) {
  const source = path.join(prodAgentDir, name);
  if (existsSync(source)) cpSync(source, path.join(backupDir, name));
}
const prodPkg = path.join(prodAgentDir, 'npm/node_modules/@jackice/pi-workflow/package.json');
const prodBundle = path.join(prodAgentDir, 'npm/node_modules/@jackice/pi-workflow/bundle/index.js');
const extract = mkdtempSync(path.join(tmpdir(), 'v320-prod-smoke-'));
execFileSync('tar', ['-xzf', tarball, '-C', extract]);
const tarPkg = JSON.parse(readFileSync(path.join(extract, 'package/package.json'), 'utf8'));
const tarBundle = path.join(extract, 'package/bundle/index.js');
const result = {
  schema: 'pi-workflow-v320-production-smoke@1',
  generatedAt: new Date().toISOString(),
  authorized: true,
  tarball: { path: path.relative(repo, tarball), sha256: shaFile(tarball) },
  expectedVersion: tarPkg.version,
  expectedBundleSha256: shaFile(tarBundle),
  installed: { packageExists: existsSync(prodPkg), bundleExists: existsSync(prodBundle) },
  checks: { backupCreated: false },
  model,
};
result.checks.backupCreated = existsSync(path.join(backupDir, 'settings.json'));
if (existsSync(prodPkg)) result.installed.version = JSON.parse(readFileSync(prodPkg, 'utf8')).version;
if (existsSync(prodBundle)) result.installed.bundleSha256 = shaFile(prodBundle);
result.checks.installedVersionMatches = result.installed.version === tarPkg.version;
result.checks.installedBundleMatches = result.installed.bundleSha256 === result.expectedBundleSha256;
if (!result.checks.installedVersionMatches || !result.checks.installedBundleMatches) {
  writeFileSync(path.join(outDir, 'production-smoke.json'), JSON.stringify(result, null, 2));
  console.error('PRODUCTION_SMOKE_INSTALL_MISMATCH');
  process.exit(1);
}
const sessionDir = mkdtempSync(path.join(tmpdir(), 'v320-prod-session-'));
const project = mkdtempSync(path.join(tmpdir(), 'v320-prod-cwd-'));
const child = spawn(piBin, ['--mode', 'rpc', '--agent-dir', prodAgentDir, '--session-dir', sessionDir, '--model', model], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: prodAgentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = ''; let stderr = ''; const notes = []; let settled = 0; const pending = new Map();
child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
child.stdout.on('data', (chunk) => { buffer += chunk; for (;;) { const i = buffer.indexOf('\n'); if (i < 0) break; const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); let rec; try { rec = JSON.parse(line); } catch { continue; } if (rec.type === 'response' && pending.has(rec.id)) { pending.get(rec.id)(rec); pending.delete(rec.id); } if (rec.type === 'extension_ui_request' && rec.method === 'notify') notes.push(String(rec.message ?? '')); if (rec.type === 'agent_settled') settled += 1; } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const command = (type, payload = {}, timeout = 60000) => new Promise((resolve, reject) => { const id = `p-${Math.random().toString(36).slice(2)}`; const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type}_timeout`)); }, timeout); pending.set(id, (rec) => { clearTimeout(timer); resolve(rec); }); child.stdin.write(`${JSON.stringify({ id, type, ...payload })}\n`); });
try {
  await sleep(1500);
  const inspect = await command('prompt', { message: '/workflow inspect writing' }, 30000);
  await sleep(500);
  result.checks.workflowLoaded = inspect?.success === true && notes.some((n) => n.includes('"id":"writing"'));
  const before = settled;
  const native = await command('prompt', { message: 'Reply with exactly: PRODUCTION_SMOKE_OK' }, 30000);
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline && settled === before) await sleep(150);
  result.checks.nativePromptSettled = settled > before;
  result.checks.noUsageError = !notes.some((n) => /usage: \/workflow|Error:/u.test(n));
  result.notifications = notes.slice(-10);
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
} finally {
  try { child.stdin.end(); } catch { /* ignore */ }
  await sleep(300);
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  writeFileSync(path.join(outDir, 'production-smoke.json'), `${JSON.stringify({ ...result, stderrTail: stderr.slice(-2000) }, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  if (!Object.values(result.checks).every((v) => v === true)) process.exitCode = 1;
}
