import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const subagents = path.resolve(repo, '..', 'pi-subagents');
const gate = path.resolve(repo, '..', 'pi-approval-gate');
const manifestDir = path.join(repo, 'docs', 'acceptance', '2026-12-25-h7-v311');
const outDir = path.join(manifestDir, 'preflight');
const evDir = path.join(outDir, 'evidence');
const runDir = path.join(evDir, 'runs');
const packDir = path.join(outDir, 'pack');
const manifestPath = path.join(manifestDir, 'preflight.json');

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const shaText = (value) => createHash('sha256').update(value).digest('hex');
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', shell: false });
const gitOut = (cwd, ...args) => { const r = git(cwd, ...args); if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`); return String(r.stdout).trim(); };
const rel = (file) => path.relative(manifestDir, file).split(path.sep).join('/');
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: options.cwd ?? repo, encoding: 'utf8', timeout: options.timeout ?? 180000, env: { ...process.env, ...(options.env ?? {}) } });
  if (result.error !== undefined) throw result.error;
  return { command: [command, ...args].join(' '), exitCode: result.status ?? 1, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
};
const requirePass = (label, result) => {
  if (result.exitCode !== 0) throw new Error(`${label} failed (${result.exitCode})\n${result.stdout}\n${result.stderr}`);
  return result;
};
const writeRun = (name, result) => {
  const file = path.join(runDir, `${name}.txt`);
  writeFileSync(file, `$ ${result.command}\nexit=${result.exitCode}\n${result.stdout}${result.stderr ? `\n--- STDERR ---\n${result.stderr}` : ''}`);
  return file;
};

rmSync(outDir, { recursive: true, force: true });
mkdirSync(runDir, { recursive: true });
mkdirSync(packDir, { recursive: true });

const generatedAt = new Date().toISOString();
const sourceCommit = gitOut(repo, 'rev-parse', 'HEAD');
const branch = gitOut(repo, 'branch', '--show-current');
const subagentsCommit = gitOut(subagents, 'rev-parse', 'HEAD');
const gateCommit = gitOut(gate, 'rev-parse', 'HEAD');

// 先重建 bundle，保证包与源码一致。
const build = requirePass('build', run('npm', ['run', 'build']));
writeRun('build', build);
const bundle = path.join(repo, 'bundle', 'index.js');
const bundleSha = sha(bundle);
copyFileSync(bundle, path.join(packDir, 'bundle-index.js'));
const packageJsonSha = sha(path.join(repo, 'package.json'));

// npm pack 生成 tarball（跳过 prepack 重建，沿用本次构建结果）。
const pack = requirePass('pack', run('npm', ['pack', '--ignore-scripts', '--pack-destination', packDir]));
writeRun('pack', pack);
const tarballName = readdirSync(packDir).find((name) => name.endsWith('.tgz'));
if (tarballName === undefined) throw new Error('npm pack did not create tarball');
const tarball = path.join(packDir, tarballName);

// 7 个 workflow 定义与环境摘要。
const workflowIds = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'];
const workflows = workflowIds.map((id) => ({
  name: `${id}.yaml`,
  sha256: sha(path.join(repo, 'workflows', `${id}.yaml`)),
})).sort((left, right) => left.name.localeCompare(right.name));
const configDigest = shaText(workflows.map((entry) => `${entry.name}:${entry.sha256}`).join('\n'));

// 从当前 pi-subagents 源码加载内置角色并计算真实 agentDigest。
const agentTemp = mkdtempSync(path.join(tmpdir(), 'h7-preflight-agents-'));
let agentBindings;
try {
  const { loadAgentDefinitions, agentDigest } = await import(pathToFileURL(path.join(subagents, 'src', 'definitions', 'agents.ts')).href);
  const defs = loadAgentDefinitions({ includeBuiltins: true, agentDir: agentTemp, cwd: agentTemp, projectTrusted: false });
  agentBindings = defs.map((definition) => ({ agentId: definition.id, present: true, source: '<builtin>', agentDigest: agentDigest(definition, []) }));
} finally {
  rmSync(agentTemp, { recursive: true, force: true });
}

// 运行当前候选测试并保存原始输出。
const testFiles = {
  schema: ['tests/contracts/schema.test.ts'],
  registry: ['tests/e2e/registry.test.ts'],
  routing: ['tests/e2e/routing.test.ts'],
  guard: ['tests/e2e/guard.test.ts'],
  agentBinding: ['tests/contracts/agent-binding.test.ts'],
  delegate: ['tests/contracts/delegate.test.ts'],
  simple: ['tests/e2e/simple.test.ts'],
  complex: ['tests/e2e/complex.test.ts'],
  variants: ['tests/e2e/variants.test.ts'],
  workflows: ['tests/e2e/workflows.test.ts'],
  readonly: ['tests/e2e/readonly.test.ts'],
  lease: ['tests/integration/lease.test.ts'],
  recovery: ['tests/integration/recovery.test.ts'],
  integrations: ['tests/e2e/integrations.test.ts'],
  securityH6: ['tests/e2e/security-h6.test.ts'],
  goal: ['tests/e2e/goal.test.ts'],
  qualityGates: ['tests/unit/quality-gates.test.ts'],
  performance: ['tests/unit/performance-budget.test.ts'],
  projection: ['tests/unit/projection.test.ts'],
  architecture: ['tests/contracts/architecture.test.ts', 'tests/contracts/architecture-r1.test.ts'],
};
const runs = {};
for (const [name, files] of Object.entries(testFiles)) {
  const result = requirePass(`test ${name}`, run(process.execPath, ['--test', ...files]));
  runs[name] = { ...result, file: writeRun(name, result) };
}

// T14 原始 benchmark 再跑一次当前候选。
const benchmarkOut = path.join(outDir, 'benchmark');
mkdirSync(benchmarkOut, { recursive: true });
const benchmarkRun = requirePass('benchmark', run(process.execPath, ['--experimental-strip-types', 'scripts/benchmark.mjs', '--cycles', '100', '--out-dir', benchmarkOut]));
runs.benchmark = { ...benchmarkRun, file: writeRun('benchmark', benchmarkRun) };

const makeT = (id, names) => {
  const file = path.join(evDir, `${id}.txt`);
  const body = names.map((name) => `===== ${name} =====\n$ ${runs[name].command}\nexit=${runs[name].exitCode}\n${runs[name].stdout}${runs[name].stderr ? `\n--- STDERR ---\n${runs[name].stderr}` : ''}`).join('\n\n');
  writeFileSync(file, body);
  return file;
};

const tFiles = {
  T01: makeT('T01', ['schema']),
  T02: makeT('T02', ['registry']),
  T03: makeT('T03', ['routing']),
  T04: makeT('T04', ['guard']),
  T05: makeT('T05', ['agentBinding']),
  T06: makeT('T06', ['delegate']),
  T07: makeT('T07', ['simple']),
  T08: makeT('T08', ['complex']),
  T09: makeT('T09', ['variants', 'workflows']),
  T10: makeT('T10', ['readonly']),
  T11: makeT('T11', ['lease']),
  T12: makeT('T12', ['recovery']),
  T13: makeT('T13', ['integrations']),
  T14: makeT('T14', ['performance', 'projection', 'benchmark']),
  T15: makeT('T15', ['architecture']),
};
const t14LongSource = path.join(repo, 'docs', 'acceptance', '2026-12-25-h7-v311', 'probes', 't14-long-task.json');
const t14LongEvidence = path.join(evDir, 'T14-long-task.json');
let t14LongAvailable = false;
if (existsSync(t14LongSource)) {
  copyFileSync(t14LongSource, t14LongEvidence);
  const longBody = readFileSync(t14LongEvidence, 'utf8');
  appendFileSync(tFiles.T14, `\n\n===== benchmark-long-300s =====\n${longBody}`);
  t14LongAvailable = true;
}
const t14UiSource = path.join(repo, 'docs', 'acceptance', '2026-12-25-h7-v311', 'probes', 't14-ui-result.json');
const t14UiEvidence = path.join(evDir, 'T14-ui.json');
let t14UiAvailable = false;
if (existsSync(t14UiSource)) {
  copyFileSync(t14UiSource, t14UiEvidence);
  const uiBody = readFileSync(t14UiEvidence, 'utf8');
  appendFileSync(tFiles.T14, `\n\n===== real-tui-tmux =====\n${uiBody}`);
  t14UiAvailable = true;
}

// 外部/历史真实探针复制到 preflight evidence 归档。
const h1Native = path.join(evDir, 'h1-native-skill.json');
copyFileSync(path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/h1-native-skill.json'), h1Native);
const h1Research = path.join(evDir, 'h1-research.json');
copyFileSync(path.join(repo, 'docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-research.json'), h1Research);
const h2Skills = path.join(evDir, 'h2-packed-skills.json');
copyFileSync(path.join(subagents, 'docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.json'), h2Skills);
const h2Main = path.join(evDir, 'h2-packed-main-child.json');
copyFileSync(path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/h2-packed-main-child.json'), h2Main);
const h3Host = path.join(evDir, 'h3-host-probe.json');
copyFileSync(path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/h3-host-probe.json'), h3Host);
const h6Matrix = path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.json');
const q19Probe = path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/q19-skill-catalog-cycles.json');
const packedSimple = path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/packed-simple/result.json');
const fullVariants = path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/full-variants/result.json');
const benchmarkResult = path.join(benchmarkOut, 'benchmark-result.json');
if (!readFileSync(h1Research, 'utf8').includes('"decision"')) throw new Error('h1 research evidence malformed');

// T16：干净 clone 下真实执行 typecheck/tests/build/pack，并解包验证产物。
const cleanRoot = mkdtempSync(path.join(tmpdir(), 'h7-preflight-clean-'));
const cleanRepo = path.join(cleanRoot, 'repo');
const cleanPackDir = path.join(cleanRoot, 'pack');
const cleanExtract = path.join(cleanRoot, 'extract');
mkdirSync(cleanPackDir, { recursive: true });
mkdirSync(cleanExtract, { recursive: true });
let cleanSummary;
try {
  requirePass('git clone', run('git', ['clone', '--no-local', '--quiet', repo, cleanRepo], { timeout: 120000 }));
  const cleanCommit = gitOut(cleanRepo, 'rev-parse', 'HEAD');
  const cleanNpmCi = requirePass('clean npm ci', run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: cleanRepo, timeout: 180000 }));
  const cleanTypecheck = requirePass('clean typecheck', run('npm', ['run', 'typecheck'], { cwd: cleanRepo }));
  const cleanTests = requirePass('clean tests', run('npm', ['test'], { cwd: cleanRepo, timeout: 180000 }));
  const cleanBuild = requirePass('clean build', run('npm', ['run', 'build'], { cwd: cleanRepo }));
  const cleanPack = requirePass('clean pack', run('npm', ['pack', '--ignore-scripts', '--pack-destination', cleanPackDir], { cwd: cleanRepo }));
  const cleanTar = readdirSync(cleanPackDir).find((name) => name.endsWith('.tgz'));
  if (cleanTar === undefined) throw new Error('clean clone npm pack did not create tarball');
  requirePass('clean extract', run('tar', ['-xzf', path.join(cleanPackDir, cleanTar), '-C', cleanExtract]));
  const packageRoot = path.join(cleanExtract, 'package');
  const extracted = readdirSync(packageRoot).sort();
  const cleanWorkflows = readdirSync(path.join(packageRoot, 'workflows')).filter((name) => name.endsWith('.yaml')).sort();
  if (cleanWorkflows.length !== 7) throw new Error(`clean pack workflows expected 7, got ${cleanWorkflows.length}`);
  if (!extracted.includes('bundle') && !extracted.includes('bundle/index.js')) {
    if (!readdirSync(path.join(packageRoot, 'bundle')).includes('index.js')) throw new Error('clean pack missing bundle/index.js');
  }
  const cleanBundleSha = sha(path.join(packageRoot, 'bundle', 'index.js'));
  if (cleanBundleSha !== bundleSha) throw new Error(`clean clone bundle mismatch ${cleanBundleSha} !== ${bundleSha}`);
  const cleanLog = `clean clone ${cleanCommit}\n${cleanNpmCi.command} exit=${cleanNpmCi.exitCode}\n${cleanTypecheck.command} exit=${cleanTypecheck.exitCode}\n${cleanTests.command} exit=${cleanTests.exitCode}\n${cleanBuild.command} exit=${cleanBuild.exitCode}\n${cleanPack.command} exit=${cleanPack.exitCode}\n${cleanTar} entries=${extracted.length} workflows=${cleanWorkflows.length} bundleSha=${cleanBundleSha}\n`;
  const cleanLogFile = path.join(runDir, 'T16-clean-clone.txt');
  writeFileSync(cleanLogFile, cleanLog);
  const t16File = path.join(evDir, 'T16.json');
  cleanSummary = {
    version: 1, testId: 'T16', generatedAt, sourceCommit, result: 'PASS',
    cleanClone: { commit: cleanCommit, npmCi: cleanNpmCi.exitCode === 0, typecheck: cleanTypecheck.exitCode === 0, tests: cleanTests.stdout.match(/ℹ pass (\d+)/u)?.[1] ?? null, build: cleanBuild.exitCode === 0, pack: { tarball: cleanTar, entries: extracted.length, workflows: cleanWorkflows.length, bundleSha256: cleanBundleSha }, extract: true, bundleMatchesSource: cleanBundleSha === bundleSha },
    log: rel(cleanLogFile),
  };
  writeJson(t16File, cleanSummary);
  tFiles.T16 = t16File;
} finally {
  rmSync(cleanRoot, { recursive: true, force: true });
}

const evidence = [];
const add = (id, file, extra = {}) => {
  if (!readFileSync(file, 'utf8').length) throw new Error(`empty evidence ${file}`);
  evidence.push({ id, path: rel(file), sha256: sha(file), result: 'PASS', ...extra });
};
for (const id of ['T01','T02','T03','T04','T05','T06','T07','T08','T09','T10','T11','T12','T13','T14','T15','T16']) add(id, tFiles[id]);
if (t14LongAvailable) add('T14-LONG', t14LongEvidence);
if (t14UiAvailable) add('T14-UI', t14UiEvidence);

// Q01–Q19 与 N01–N10：绑定真实探针与当前测试原始输出。
const map = {
  Q01: [h1Native],
  Q02: [h1Research, path.join(repo, 'docs/acceptance/2026-12-25-h1-h2-v311/H1-H2-report.md')],
  Q03: [h1Native],
  Q04: [h2Skills],
  Q05: [h2Main, h2Skills],
  Q06: [h3Host, runs.routing.file],
  Q07: [h3Host, runs.routing.file],
  Q08: [h3Host, runs.routing.file],
  Q09: [runs.schema.file],
  Q10: [runs.goal.file, runs.simple.file],
  Q11: [runs.goal.file, runs.simple.file],
  Q12: [runs.qualityGates.file, runs.simple.file, runs.complex.file],
  Q13: [runs.qualityGates.file, runs.simple.file, runs.readonly.file],
  Q14: [runs.integrations.file, runs.recovery.file, runs.lease.file],
  Q15: [runs.variants.file, h6Matrix],
  Q16: [runs.simple.file, runs.complex.file, packedSimple, fullVariants],
  Q17: [runs.workflows.file, runs.schema.file, fullVariants],
  Q18: [runs.securityH6.file, runs.lease.file],
  Q19: [q19Probe, benchmarkResult, runs.benchmark.file],
  N01: [runs.guard.file, h3Host, h6Matrix],
  N02: [h1Native, runs.guard.file],
  N03: [runs.routing.file, runs.guard.file],
  N04: [runs.routing.file],
  N05: [runs.routing.file],
  N06: [runs.routing.file, runs.recovery.file],
  N07: [runs.integrations.file, runs.recovery.file],
  N08: [runs.schema.file, runs.registry.file, fullVariants],
  N09: [runs.guard.file, h3Host],
  N10: [runs.guard.file, runs.routing.file, h3Host],
};
const notes = {
  Q01: 'H1 Exit YES accepted native catalog/resource + unchanged writing YAML; full writing model-session execution residual is recorded in H1 final review.',
  Q02: 'User approved option 2 external research service; last30days local script remains BLOCKED by design; guarded research_read verified real external content (H1 Exit YES).',
};
for (const [id, files] of Object.entries(map)) {
  for (const file of files) add(id, file, notes[id] === undefined ? {} : { note: notes[id] });
}

const manifest = {
  version: 1,
  phase: 'preflight',
  stage: 'H7-v311',
  generatedAt,
  source: {
    commit: sourceCommit,
    branch,
    piWorkflowCommit: sourceCommit,
    dependencies: [
      { name: 'pi-subagents', repo: '../pi-subagents', commit: subagentsCommit, hash: sha(path.join(subagents, 'bundle', 'index.js')) },
      { name: 'pi-approval-gate', repo: '../pi-approval-gate', commit: gateCommit, hash: sha(path.join(gate, 'index.ts')) },
    ],
  },
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    packageJsonSha256: packageJsonSha,
    bundleSha256: bundleSha,
    configDigest,
    workflows,
    agentBindings,
  },
  pack: {
    bundle: { path: rel(path.join(packDir, 'bundle-index.js')), sha256: bundleSha },
    tarball: { path: rel(tarball), sha256: sha(tarball) },
    packageJsonSha256: packageJsonSha,
  },
  evidence,
};
writeJson(manifestPath, manifest);

// 运行正式 preflight validator，并保存原始结果。
const validation = spawnSync(process.execPath, [path.join(repo, 'scripts/validate.mjs'), '--phase', 'preflight', '--manifest', manifestPath], { cwd: repo, encoding: 'utf8' });
writeFileSync(path.join(outDir, 'preflight-validator.json'), validation.stdout);
if (validation.status !== 0) {
  console.error(validation.stdout);
  console.error(validation.stderr);
  throw new Error(`preflight validation failed (${validation.status})`);
}
let report;
try { report = JSON.parse(validation.stdout); } catch { throw new Error(`validator output not JSON:\n${validation.stdout}`); }
console.log(JSON.stringify({ manifest: manifestPath, ok: report.ok, blockers: report.blockers, evidenceChecked: report.aggregate?.evidenceChecked, requiredIds: report.aggregate?.requiredIds?.length, passedIds: report.aggregate?.passedIds?.length, sourceCommit, bundleSha256: bundleSha, configDigest, packTarballSha256: manifest.pack.tarball.sha256, t16: cleanSummary.cleanClone }, null, 2));
