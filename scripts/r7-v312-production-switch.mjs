import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const manifestDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312');
const evidenceDir = path.join(manifestDir, 'probes');
const production = path.join(homedir(), '.pi/agent');
const realProduction = realpathSync(production);
const tarball = path.join(manifestDir, 'preflight', 'pack', 'jackice-pi-workflow-3.1.2.tgz');
const expectedTarballSha = '49a0eecd2ef47ebcd3b2ccdce1af90ee51e94d1727e03266ca9c1a93969ae1bc';
const expectedBundleSha = 'a9ed8f216edfaab94441bff732464f5e5138a78180951e9adad1979a222b1a06';
const expectedWorkflowVersion = '3.1.2';
const expectedSubagentsVersion = '0.3.17';
const expectedGateSha = '3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b';
const expectedTodoSha = '227b1cb85c14159018e037da876bd285b8e6aea60211ad1fb2ad221d4a18b832';
const authorization = 'user 2026-12-28: 按冻结的 3.1.2 tarball 执行生产安装、smoke 和回滚演练，生成 production 证据后再复审';

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const stamp = (() => {
  const now = new Date();
  const pad = (v) => String(v).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
})();

if (!existsSync(tarball)) throw new Error(`missing frozen tarball: ${tarball}`);
if (sha256(tarball) !== expectedTarballSha) throw new Error('frozen tarball sha256 mismatch');

const backupDir = path.join(production, 'backups', `r7-pre-v312-${stamp}`);
const backupItems = [
  'settings.json',
  'auth.json',
  'models.json',
  'models-store.json',
  'npm/package.json',
  'npm/package-lock.json',
  'npm/node_modules/.package-lock.json',
  'workflows',
  'subagents',
  'skills',
  'extensions',
  'sessions',
  'trust.json',
  'npm/node_modules/@jackice/pi-workflow',
];
mkdirSync(backupDir, { recursive: true });
const copied = [];
for (const relative of backupItems) {
  const source = path.join(realProduction, relative);
  if (!existsSync(source)) continue;
  const target = path.join(backupDir, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true, dereference: false, preserveTimestamps: false });
  copied.push(relative);
}
const walk = (dir, root = dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, root, out);
    else if (entry.isFile()) out.push({ path: path.relative(root, full).split(path.sep).join('/'), size: statSync(full).size, sha256: sha256(full) });
  }
  return out;
};
const files = walk(backupDir).filter((entry) => entry.path !== 'backup-manifest.json').sort((a, b) => a.path.localeCompare(b.path));
const backupManifest = {
  version: 1,
  generatedAt: new Date().toISOString(),
  backupDir,
  agentDir: production,
  realAgentDir: realProduction,
  copied,
  files,
};
const backupManifestPath = path.join(backupDir, 'backup-manifest.json');
writeFileSync(backupManifestPath, `${JSON.stringify(backupManifest, null, 2)}\n`);
const backupManifestSha256 = sha256(backupManifestPath);

const packagePath = path.join(production, 'npm/node_modules/@jackice/pi-workflow');
const settingsPath = path.join(production, 'settings.json');
const subagentsPath = path.join(production, 'npm/node_modules/@jackice/pi-subagents');
const gatePath = path.join(production, 'npm/node_modules/@jackice/pi-approval-gate/index.ts');
const todoPath = path.join(production, 'npm/node_modules/@jackice/pi-session-todo/index.ts');
const workflowBundlePath = path.join(packagePath, 'bundle/index.js');
const subagentsBundlePath = path.join(subagentsPath, 'bundle/index.js');
const packageJson = (root) => readJson(path.join(root, 'package.json'));
const packageHashes = () => ({
  workflowBundle: sha256(workflowBundlePath),
  subagentsBundle: sha256(subagentsBundlePath),
  gate: sha256(gatePath),
  todo: sha256(todoPath),
});
const beforeHashes = packageHashes();
const settingsShaBefore = sha256(settingsPath);
const workflowStateFiles = existsSync(path.join(production, 'workflows/v3/runs'))
  ? readdirSync(path.join(production, 'workflows/v3/runs')).sort()
  : [];
const settingsTextBefore = readFileSync(settingsPath, 'utf8');
const oldSettingsSpec = '"npm:@jackice/pi-workflow@3.1.1"';
const newSettingsSpec = '"npm:@jackice/pi-workflow@3.1.2"';
if (!settingsTextBefore.includes(oldSettingsSpec)) throw new Error('settings missing expected pi-workflow 3.1.1 entry');

const listLivePiProcesses = () => {
  const out = execFileSync('ps', ['-axo', 'pid,comm'], { encoding: 'utf8' });
  return out.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^(\d+)\s+(.*)$/u);
    if (!match) return undefined;
    const comm = match[2];
    if (comm === 'pi' || comm.endsWith('/pi')) return `${match[1]} pi`;
    return undefined;
  }).filter(Boolean);
};
const listRuntimeLists = () => {
  const readActive = (dir, active) => {
    if (!existsSync(dir)) return [];
    const ids = [];
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name, 'state.json');
      if (!existsSync(file)) continue;
      try {
        const record = readJson(file);
        const state = record.state ?? record;
        if (active(state)) ids.push({ id: state.id ?? name, status: state.status ?? state.state ?? 'unknown' });
      } catch {}
    }
    return ids;
  };
  const activeWorkflowRuns = readActive(path.join(production, 'workflows/v3/runs'), (state) => !['completed', 'cancelled', 'blocked'].includes(String(state.status)));
  const activeOwners = [];
  const ownersDir = path.join(production, 'subagents/runtime-v2/owners');
  if (existsSync(ownersDir)) {
    for (const name of readdirSync(ownersDir)) {
      const file = path.join(ownersDir, name);
      try {
        const record = readJson(file);
        if (record.state === 'active' || record.state?.state === 'active') activeOwners.push(name);
      } catch {}
    }
  }
  const activeWorkspaces = [];
  const workspacesDir = path.join(production, 'subagents/runtime-v2/workspaces');
  if (existsSync(workspacesDir)) {
    for (const name of readdirSync(workspacesDir)) {
      const file = path.join(workspacesDir, name);
      try {
        const record = readJson(file);
        if (record.state === 'active' || record.state?.state === 'active') activeWorkspaces.push(name);
      } catch {}
    }
  }
  let gateActivity = { activeLeases: 0, unclearedExecutions: 0 };
  const activityFile = path.join(production, 'approval-gate/activity/activity.json');
  if (existsSync(activityFile)) {
    const activity = readJson(activityFile);
    gateActivity = {
      activeLeases: (activity.leases ?? []).filter((entry) => entry.state === 'active').length,
      unclearedExecutions: (activity.executions ?? []).filter((entry) => entry.cleanup !== 'confirmed').length,
    };
  }
  return { livePiProcesses: listLivePiProcesses(), activeWorkflowRuns, activeOwners, activeWorkspaces, gateActivity };
};
const quiescenceBefore = listRuntimeLists();
if (quiescenceBefore.livePiProcesses.length > 0) {
  throw new Error(`live Pi processes must be stopped before production install: ${quiescenceBefore.livePiProcesses.join(', ')}`);
}
if (quiescenceBefore.activeOwners.length > 0 || quiescenceBefore.activeWorkspaces.length > 0 || quiescenceBefore.gateActivity.activeLeases > 0 || quiescenceBefore.gateActivity.unclearedExecutions > 0) {
  throw new Error(`active runtime resources must be closed before production install: ${JSON.stringify(quiescenceBefore)}`);
}
writeJson(path.join(evidenceDir, 'quiescence-v312-before.json'), {
  version: 1,
  generatedAt: new Date().toISOString(),
  agentDir: production,
  realAgentDir: realProduction,
  ...quiescenceBefore,
  activeWorkflowRunsBefore: workflowStateFiles,
  note: '生产安装前记录；只读 writing run 无外部 writer/owner/workspace/lease，保留原状态不自动取消。',
});
writeJson(path.join(evidenceDir, 'backup-v312.json'), {
  version: 1,
  generatedAt: new Date().toISOString(),
  backupDir,
  manifestSha256: backupManifestSha256,
  fileCount: files.length,
  settingsSha256: settingsShaBefore,
  packages: {
    'pi-workflow': { version: packageJson(packagePath).version, bundleSha256: beforeHashes.workflowBundle },
    'pi-subagents': { version: packageJson(subagentsPath).version, bundleSha256: beforeHashes.subagentsBundle },
    'pi-approval-gate': { version: packageJson(path.dirname(gatePath)).version, bundleSha256: beforeHashes.gate },
    'pi-session-todo': { version: packageJson(path.dirname(todoPath)).version, bundleSha256: beforeHashes.todo },
  },
  copied,
});

const work = mkdtempSync(path.join(tmpdir(), 'r7-v312-install-'));
try {
  execFileSync('tar', ['-xzf', tarball, '-C', work]);
  const extracted = path.join(work, 'package');
  if (packageJson(extracted).version !== expectedWorkflowVersion) throw new Error('tarball package version mismatch');
  if (sha256(path.join(extracted, 'bundle/index.js')) !== expectedBundleSha) throw new Error('tarball bundle mismatch');
  cpSync(extracted, packagePath, { recursive: true, force: true, dereference: false });
  const installedFiles = walk(extracted).map((entry) => ({
    path: entry.path,
    expectedSha256: entry.sha256,
    installedSha256: sha256(path.join(packagePath, entry.path)),
  }));
  if (installedFiles.some((entry) => entry.expectedSha256 !== entry.installedSha256)) throw new Error('installed files mismatch tarball');
} finally {
  rmSync(work, { recursive: true, force: true });
}

const settingsTextAfter = settingsTextBefore.replace(oldSettingsSpec, newSettingsSpec);
writeFileSync(settingsPath, settingsTextAfter);
const settingsShaAfter = sha256(settingsPath);
const afterHashes = packageHashes();
const workflowStateAfterFiles = existsSync(path.join(production, 'workflows/v3/runs'))
  ? readdirSync(path.join(production, 'workflows/v3/runs')).sort()
  : [];
const checks = {
  settingsUpdated: settingsTextAfter.includes(newSettingsSpec) && settingsShaAfter !== settingsShaBefore,
  workflowVersion: packageJson(packagePath).version === expectedWorkflowVersion,
  workflowBundle: afterHashes.workflowBundle === expectedBundleSha,
  subagentsBundle: afterHashes.subagentsBundle === beforeHashes.subagentsBundle,
  subagentsVersion: packageJson(subagentsPath).version === expectedSubagentsVersion,
  gateUnchanged: afterHashes.gate === expectedGateSha && beforeHashes.gate === expectedGateSha,
  todoUnchanged: afterHashes.todo === expectedTodoSha && beforeHashes.todo === expectedTodoSha,
  workflowStatePreserved: JSON.stringify(workflowStateAfterFiles) === JSON.stringify(workflowStateFiles),
};
const switchEvidence = {
  version: 1,
  generatedAt: new Date().toISOString(),
  attempt: 1,
  authorizedBy: authorization,
  backupDir,
  backupManifestSha256,
  settingsShaBefore,
  settingsShaAfter,
  before: {
    workflow: { installed: true, version: '3.1.1', bundleSha256: beforeHashes.workflowBundle },
    subagents: { version: packageJson(subagentsPath).version, bundleSha256: beforeHashes.subagentsBundle },
    gate: { indexSha256: beforeHashes.gate },
    todo: { indexSha256: beforeHashes.todo },
  },
  after: {
    workflow: { version: expectedWorkflowVersion, bundleSha256: afterHashes.workflowBundle, packageJsonSha256: sha256(path.join(packagePath, 'package.json')) },
    subagents: { version: packageJson(subagentsPath).version, bundleSha256: afterHashes.subagentsBundle },
    gate: { indexSha256: afterHashes.gate },
    todo: { indexSha256: afterHashes.todo },
  },
  expected: {
    workflow: { name: '@jackice/pi-workflow', version: expectedWorkflowVersion, tarballSha256: expectedTarballSha, bundleSha256: expectedBundleSha },
    subagents: { name: '@jackice/pi-subagents', version: expectedSubagentsVersion, bundleSha256: beforeHashes.subagentsBundle },
  },
  settingsPackages: readJson(settingsPath).packages?.filter((entry) => String(entry).includes('pi-workflow') || String(entry).includes('pi-subagents')),
  installMethod: { kind: 'frozen-tarball', tarball: 'docs/acceptance/2026-12-28-h7-v312/preflight/pack/jackice-pi-workflow-3.1.2.tgz', tarballSha256: expectedTarballSha, target: packagePath, packageJsonLockNote: 'production npm package.json/package-lock remain prior 3.1.1 registry state until npm publication' },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeJson(path.join(evidenceDir, 'production-switch-v312.json'), switchEvidence);
if (!switchEvidence.allPassed) throw new Error(`production switch checks failed: ${JSON.stringify(checks)}`);
console.log(JSON.stringify({ backupDir, backupManifestSha256, backupFileCount: files.length, settingsShaBefore, settingsShaAfter, beforeHashes, afterHashes, checks, quiescenceBefore }, null, 2));
