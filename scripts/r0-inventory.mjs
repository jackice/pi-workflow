// R0 基线盘点：环境、四个核心包、Pi 公开 API、配置/角色/Skill、生产状态与旧证据统计。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const workflowRepo = path.resolve(here, '..');
const root = path.resolve(workflowRepo, '..');
const production = path.join(homedir(), '.pi/agent');
const realProduction = existsSync(production) ? execFileSync('realpath', [production], { encoding: 'utf8' }).trim() : null;
const output = path.join(workflowRepo, 'docs/acceptance/2026-12-23-r0/inventory.json');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hashFile = (file) => sha(readFileSync(file));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const safe = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
const cmd = (argv, cwd = workflowRepo) => safe(() => execFileSync(argv[0], argv.slice(1), { cwd, encoding: 'utf8' }).trim(), null);
const repoInfo = (dir) => {
  const absolute = path.join(root, dir);
  return {
    path: absolute,
    head: cmd(['git', '-C', absolute, 'rev-parse', 'HEAD']),
    branch: cmd(['git', '-C', absolute, 'branch', '--show-current']),
    dirty: (cmd(['git', '-C', absolute, 'status', '--porcelain']) ?? '').split('\n').filter(Boolean).length,
    package: safe(() => readJson(path.join(absolute, 'package.json')), null),
  };
};
const piPackageRoot = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent';
const piAiRoot = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai';
const piModule = await import(path.join(piPackageRoot, 'dist/index.js'));
const piPkg = readJson(path.join(piPackageRoot, 'package.json'));
const piExports = Object.keys(piModule).sort();
const piVersion = piModule.VERSION ?? piPkg.version;
const packageNames = ['@jackice/pi-workflow', '@jackice/pi-subagents', '@jackice/pi-approval-gate', '@jackice/pi-session-todo', '@jackice/pi-ui', '@jackice/pi-tool-ui'];
const productionPackages = Object.fromEntries(packageNames.map((name) => {
  const dir = path.join(realProduction ?? production, 'npm/node_modules', name);
  const pkgFile = path.join(dir, 'package.json');
  if (!existsSync(pkgFile)) return [name, { present: false, path: dir }];
  const pkg = readJson(pkgFile);
  const entry = name === '@jackice/pi-workflow' ? 'bundle/index.js' : name === '@jackice/pi-subagents' ? 'bundle/index.js' : name === '@jackice/pi-approval-gate' ? 'index.ts' : name === '@jackice/pi-session-todo' ? 'index.ts' : 'dist/index.js';
  const entryPath = path.join(dir, entry);
  return [name, { present: true, version: pkg.version, path: dir, entry, entrySha256: existsSync(entryPath) ? hashFile(entryPath) : null }];
}));
const listNames = (dir) => safe(() => readdirSync(dir).sort(), []);
const skillsRoot = path.join(realProduction ?? production, 'skills');
const agentsRoot = path.join(realProduction ?? production, 'agents');
const projectSkills = path.join(workflowRepo, '.pi/skills');
const projectAgents = path.join(workflowRepo, '.pi/agents');
const settingsFile = path.join(realProduction ?? production, 'settings.json');
const npmPackageFile = path.join(realProduction ?? production, 'npm/package.json');
const lockFile = path.join(realProduction ?? production, 'npm/package-lock.json');
const runsRoot = path.join(realProduction ?? production, 'workflows/v2/runs');
const runs = safe(() => readdirSync(runsRoot).sort().map((id) => {
  const file = path.join(runsRoot, id, 'state.json');
  if (!existsSync(file)) return { id, missingState: true };
  const state = readJson(file).state ?? {};
  return { id, status: state.status, mode: state.mode, playbookId: state.playbookId };
}), []);
const runtimeRoot = path.join(realProduction ?? production, 'subagents/runtime-v2');
const activeStates = /^(active|unknown|pending|running|waiting_approval|waiting_subagent|verifying)$/u;
const runtimeActive = [];
for (const sub of ['owners', 'workspaces', 'admissions', 'operations/prepared']) {
  const dir = path.join(runtimeRoot, sub);
  if (!existsSync(dir)) continue;
  for (const file of listNames(dir)) {
    const full = path.join(dir, file);
    if (!file.endsWith('.json')) continue;
    const body = safe(() => readJson(full));
    const state = body?.state ?? body?.status ?? '';
    if (activeStates.test(String(state))) runtimeActive.push({ kind: sub, file, state });
  }
}
const gateActivityFile = path.join(realProduction ?? production, 'approval-gate/activity/activity.json');
const gateActivity = safe(() => readJson(gateActivityFile), null);
const livePi = (cmd(['ps', '-axo', 'pid=,ppid=,command=']) ?? '').split('\n').filter((line) => line.includes('/Users/jackice/.bun/bin/pi') && !line.includes('grep'));
const acceptanceFiles = safe(() => {
  const files = [];
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, entry.name); if (entry.isDirectory()) walk(p); else if (entry.isFile()) files.push(p); } };
  walk(path.join(workflowRepo, 'docs/acceptance'));
  return files;
}, []);
const acceptanceBytes = acceptanceFiles.reduce((sum, file) => sum + safe(() => statSync(file).size, 0), 0);
const trackedAcceptance = (cmd(['git', '-C', workflowRepo, 'ls-files', 'docs/acceptance']) ?? '').split('\n').filter(Boolean);
const manifestPath = path.join(workflowRepo, 'docs/acceptance/2026-12-11-h7/expected-evidence.json');
const oldManifest = existsSync(manifestPath) ? readJson(manifestPath) : null;
const oldValidator = safe(() => cmd(['node', '--experimental-strip-types', 'src/validate-cli.ts', '--phase', 'candidate', '--manifest', manifestPath, '--docs-root', path.join(workflowRepo, 'docs/acceptance')]));
const inventory = {
  version: 1,
  schema: 'r0-baseline-inventory@1',
  generatedAt: new Date().toISOString(),
  repositories: {
    'pi-workflow': repoInfo('pi-workflow'),
    'pi-subagents': repoInfo('pi-subagents'),
    'pi-approval-gate': repoInfo('pi-approval-gate'),
    dotfiles: repoInfo('dotfiles'),
  },
  environment: {
    node: process.version,
    bun: cmd(['/opt/homebrew/bin/bun', '--version']),
    pi: piVersion,
    piPackageRoot,
    piPackageVersion: piPkg.version,
    piAiPackageRoot: piAiRoot,
    piExports,
    piExportsCount: piExports.length,
    git: cmd(['git', '--version']),
    tmux: cmd(['tmux', '-V']),
    python: cmd(['python3', '--version']),
    go: cmd(['go', 'version']),
    cargo: cmd(['cargo', '--version']),
    java: cmd(['java', '-version']),
  },
  corePackages: {
    local: {
      'pi-workflow': safe(() => readJson(path.join(root, 'pi-workflow/package.json'))),
      'pi-subagents': safe(() => readJson(path.join(root, 'pi-subagents/package.json'))),
      'pi-approval-gate': safe(() => readJson(path.join(root, 'pi-approval-gate/package.json'))),
    },
    production: {
      path: realProduction,
      settingsSha256: existsSync(settingsFile) ? hashFile(settingsFile) : null,
      npmPackageSha256: existsSync(npmPackageFile) ? hashFile(npmPackageFile) : null,
      packageLockSha256: existsSync(lockFile) ? hashFile(lockFile) : null,
      packages: productionPackages,
    },
  },
  resolution: {
    agents: { production: listNames(agentsRoot), project: listNames(projectAgents) },
    skills: { production: listNames(skillsRoot), project: listNames(projectSkills) },
    builtinRuntimeAgents: safe(() => readJson(path.join(workflowRepo, 'docs/acceptance/2026-12-23-r0/probes/runtime/result.json')).agents, []),
    runtimeProtocol: safe(() => readJson(path.join(workflowRepo, 'docs/acceptance/2026-12-23-r0/probes/runtime/result.json')).hello, null),
  },
  productionState: {
    runs,
    activeRuns: runs.filter((entry) => activeStates.test(String(entry.status))),
    runtimeActive,
    gateActivity: { present: gateActivity !== null, activeLeases: gateActivity?.leases?.filter((lease) => lease.state === 'active')?.length ?? 0, executions: gateActivity?.executions?.length ?? 0 },
    livePiProcesses: livePi,
  },
  oldEvidence: {
    trackedFiles: trackedAcceptance.length,
    filesOnDisk: acceptanceFiles.length,
    bytesOnDisk: acceptanceBytes,
    manifest: oldManifest === null ? null : { items: oldManifest.items?.length, path: 'docs/acceptance/2026-12-11-h7/expected-evidence.json' },
    validatorExit: oldValidator === null ? null : (() => { try { return 0; } catch { return 1; } })(),
    note: '旧 H7 证据仅作历史基线，不作为 v3 候选证据；完整旧证据将在归档后退出 tracked 目录。',
  },
  r0Probes: {
    host: safe(() => readJson(path.join(workflowRepo, 'docs/acceptance/2026-12-23-r0/probes/host/summary.json')), null),
    gateLease: safe(() => readJson(path.join(workflowRepo, 'docs/acceptance/2026-12-23-r0/probes/gate-lease/result.json')), null),
    runtime: safe(() => readJson(path.join(workflowRepo, 'docs/acceptance/2026-12-23-r0/probes/runtime/result.json')), null),
  },
};
// 校验旧 validator 结果并纳入摘要。
if (oldValidator !== null) {
  const parsed = safe(() => JSON.parse(oldValidator));
  inventory.oldEvidence.validator = parsed === null ? null : { ok: parsed.ok, counts: parsed.counts, blockers: parsed.blockers };
  inventory.oldEvidence.validatorExit = parsed === null ? 1 : (parsed.ok ? 0 : 1);
}
inventory.r0Probes.hostSummary = inventory.r0Probes.host === null ? null : { passed: inventory.r0Probes.host.filter((entry) => entry.ok === true).length, total: inventory.r0Probes.host.length };

await import('node:fs').then(({ mkdirSync, writeFileSync }) => {
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(inventory, null, 2)}\n`);
});
console.log(JSON.stringify({
  output,
  repos: Object.fromEntries(Object.entries(inventory.repositories).map(([name, info]) => [name, { head: info.head, branch: info.branch, dirty: info.dirty }])),
  environment: { node: inventory.environment.node, pi: inventory.environment.pi, git: inventory.environment.git },
  production: { settingsSha256: inventory.corePackages.production.settingsSha256, packages: Object.fromEntries(Object.entries(productionPackages).map(([n, p]) => [n, p.present ? p.version : 'MISSING'])) },
  probes: { host: inventory.r0Probes.hostSummary, gateLease: inventory.r0Probes.gateLease?.allPassed, runtime: inventory.r0Probes.runtime?.allPassed },
  oldEvidence: { files: inventory.oldEvidence.filesOnDisk, bytes: inventory.oldEvidence.bytesOnDisk, validator: inventory.oldEvidence.validator?.counts },
}, null, 2));
