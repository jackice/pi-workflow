// V3.2.0 统一验收 runner：执行 source/build/benchmark/packed/UI 主路径，采集日志与哈希并生成 manifest。
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback; };
const phase = arg('--phase', 'H8');
const outDir = path.resolve(arg('--out-dir', path.join(repo, 'docs/v320/h8-evidence')));
const providedTarball = arg('--tarball', undefined);
mkdirSync(outDir, { recursive: true });
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const now = () => new Date().toISOString();

const commands = [];
function run(id, cmd, argv, options = {}) {
  const startedAt = now();
  const logFile = path.join(outDir, options.log ?? `${id}.log`);
  const result = spawnSync(cmd, argv, { cwd: options.cwd ?? repo, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, timeout: options.timeout ?? 600000, maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  writeFileSync(logFile, output);
  const entry = { id, command: [cmd, ...argv].join(' '), startedAt, endedAt: now(), exitCode: result.status ?? 1, signal: result.signal ?? null, log: path.relative(outDir, logFile), logSha256: sha(logFile), ok: result.status === 0 };
  commands.push(entry);
  console.log(`[${entry.ok ? 'OK' : 'FAIL'}] ${id} exit=${entry.exitCode}`);
  return { entry, output };
}

const typecheck = run('typecheck', 'npm', ['run', 'typecheck']);
const tests = run('tests', 'npm', ['test'], { timeout: 900000 });
const build = run('build', 'npm', ['run', 'build']);
const packedSelf = run('test-packed', 'npm', ['run', 'test:packed']);
const benchmark = run('benchmark', 'npm', ['run', 'benchmark', '--', '--out-dir', path.join(outDir, 'benchmark')], { timeout: 300000 });
const uiProbe = run('h7-ui-probe', 'node', ['scripts/v320-h7-ui-probe.mjs'], { timeout: 300000 });

const packedArgs = ['scripts/v320-packed.mjs', '--out-dir', outDir];
if (providedTarball !== undefined) packedArgs.push('--tarball', path.resolve(providedTarball));
const packed = run('packed', 'node', packedArgs, { timeout: 300000 });

const packedJsonPath = path.join(outDir, 'packed.json');
const packedJson = existsSync(packedJsonPath) ? JSON.parse(readFileSync(packedJsonPath, 'utf8')) : undefined;
const probeJsonPath = path.join(repo, 'docs/v320/h7-evidence/probe.json');
const probeJson = existsSync(probeJsonPath) ? JSON.parse(readFileSync(probeJsonPath, 'utf8')) : undefined;
const benchmarkOk = benchmark.entry.ok && /"evaluation"\s*:\s*\{\s*"ok"\s*:\s*true|"ok"\s*:\s*true/u.test(benchmark.output);
const tarballPath = packedJson?.tarball?.path !== undefined ? path.resolve(repo, packedJson.tarball.path) : providedTarball !== undefined ? path.resolve(providedTarball) : undefined;
const tarballSha256 = tarballPath !== undefined && existsSync(tarballPath) ? sha(tarballPath) : null;
const version = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim().length > 0;
const piVersion = (() => { try { return execFileSync(process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi', ['--version'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
const bunVersion = (() => { try { return execFileSync('bun', ['--version'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();

const baseOk = commands.every((entry) => entry.ok);
const packedOk = packedJson?.ok === true;
const probeOk = probeJson?.available === true && Object.values(probeJson?.checks ?? {}).length > 0 && Object.values(probeJson?.checks ?? {}).every((value) => value === true);
const allSourceOk = baseOk && packedOk && probeOk && benchmarkOk;

const rel = (file) => path.relative(path.dirname(path.join(outDir, 'manifest.json')), path.resolve(file));
const ev = (file, kind, command) => ({ path: rel(file), sha256: sha(file), kind, command: command ?? null });
const logs = {
  typecheck: path.join(outDir, 'typecheck.log'),
  tests: path.join(outDir, 'tests.log'),
  build: path.join(outDir, 'build.log'),
  packedSelf: path.join(outDir, 'test-packed.log'),
  benchmark: path.join(outDir, 'benchmark.log'),
  uiProbe: path.join(outDir, 'h7-ui-probe.log'),
  packed: packedJsonPath,
};
const evidenceFor = (ids) => {
  const list = [];
  if (ids.some((id) => ['A01', 'A02', 'A04', 'A07', 'A08', 'A10', 'A11', 'A12', 'A15', 'A16', 'A17', 'A18', 'A19', 'A24'].includes(id))) list.push(ev(logs.tests, 'log', 'npm test'));
  if (ids.some((id) => ['A20', 'A21', 'A22', 'A23', 'A26'].includes(id))) {
    list.push(ev(logs.uiProbe, 'log', 'node scripts/v320-h7-ui-probe.mjs'));
    list.push(ev(probeJsonPath, 'json', 'node scripts/v320-h7-ui-probe.mjs'));
  }
  if (ids.includes('A26')) list.push(ev(logs.benchmark, 'log', 'npm run benchmark'));
  if (ids.includes('A25')) list.push(ev(logs.packed, 'json', 'node scripts/v320-packed.mjs'));
  if (ids.some((id) => ['A03', 'A05', 'A06', 'A09', 'A13', 'A14'].includes(id))) list.push(ev(logs.tests, 'log', 'npm test'));
  if (ids.includes('A26')) list.push(ev(logs.tests, 'log', 'npm test'));
  return [...new Map(list.map((entry) => [entry.path, entry])).values()];
};
const allIds = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16', 'A17', 'A18', 'A19', 'A20', 'A21', 'A22', 'A23', 'A24', 'A25', 'A26'];
const acceptance = allIds.map((id) => ({
  id,
  status: allSourceOk ? 'PASS' : 'FAIL',
  cases: [{ test: 'source-and-packed-h8', command: id === 'A25' ? 'node scripts/v320-packed.mjs' : 'npm test', outcome: allSourceOk ? 'PASS' : 'FAIL' }],
  evidence: allSourceOk ? evidenceFor([id]) : [],
  review: null,
}));
acceptance.push({ id: 'A27', status: 'PENDING', cases: [], evidence: [], review: null, note: 'H9 multi-model matrix not run in H8' });
acceptance.push({ id: 'A28', status: 'PENDING', cases: [], evidence: [], review: null, note: 'H9 independent review/candidate/production authorization pending' });

const manifest = {
  schema: 'pi-workflow-acceptance-v320',
  phase,
  generatedAt: now(),
  candidate: { version, commit, worktreeDirty: dirty, tarballSha256, tarball: tarballPath === undefined ? null : { path: rel(tarballPath), sha256: tarballSha256 } },
  environment: { platform: `${process.platform}-${process.arch}`, node: process.version, bun: bunVersion, pi: piVersion, extensions: { 'pi-workflow': version, 'pi-subagents': 'external-installed-or-workspace', 'pi-ui': JSON.parse(readFileSync(path.join(repo, 'node_modules/@jackice/pi-ui/package.json'), 'utf8')).version }, linuxTested: false },
  acceptance,
  commands,
  gate: { allSourceOk, packedOk, probeOk, benchmarkOk },
  unresolved: [
    'Linux CI/macOS 实机双平台尚未由本机 runner 执行（仅 macOS）',
    'Ghostty/Catppuccin/JetBrainsMono Nerd/CJK 实机截图与 UI11 多扩展共装留 H9/生产复核',
    'H9 多模型质量矩阵与独立终审/发布授权未执行',
  ],
  releaseAuthorization: null,
};
const manifestPath = path.join(outDir, 'manifest.json');
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ manifest: path.relative(repo, manifestPath), allSourceOk, commands: commands.map((c) => ({ id: c.id, ok: c.ok, exitCode: c.exitCode })) }, null, 2));
if (!allSourceOk) process.exitCode = 1;
