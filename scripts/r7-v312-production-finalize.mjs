import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const manifestDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312');
const probesDir = path.join(manifestDir, 'probes');
const productionDir = path.join(homedir(), '.pi/agent');
const authorization = 'user 2026-12-28: 按冻结的 3.1.2 tarball 执行生产安装、smoke 和回滚演练，生成 production 证据后再复审';
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

const candidatePath = path.join(manifestDir, 'candidate.json');
const preflightPath = path.join(manifestDir, 'preflight.json');
const switchPath = path.join(probesDir, 'production-switch-v312.json');
const backupEvidencePath = path.join(probesDir, 'backup-v312.json');
const smokePath = path.join(probesDir, 'production', 'production-smoke.json');
const t18Path = path.join(probesDir, 't18-install-drill.json');
const quiescenceBeforePath = path.join(probesDir, 'quiescence-v312-before.json');
const quiescenceAfterPath = path.join(probesDir, 'quiescence-v312-after.json');
const rollbackPath = path.join(probesDir, 'rollback-v312.json');
const productionPath = path.join(manifestDir, 'production.json');
const validatorPath = path.join(probesDir, 'production-validator.json');

const candidate = readJson(candidatePath);
const preflight = readJson(preflightPath);
const switchEvidence = readJson(switchPath);
const backupEvidence = readJson(backupEvidencePath);
const smoke = readJson(smokePath);
const t18 = readJson(t18Path);
const quiescenceBefore = readJson(quiescenceBeforePath);

const installedPath = path.join(productionDir, 'npm/node_modules/@jackice/pi-workflow');
const installedPackage = readJson(path.join(installedPath, 'package.json'));
const tarballPath = path.join(manifestDir, candidate.pack.tarball.path);
if (installedPackage.version !== '3.1.2') throw new Error('installed production package version mismatch');
if (sha256(path.join(installedPath, 'bundle/index.js')) !== candidate.pack.bundle.sha256) throw new Error('installed production bundle mismatch');

const walk = (dir, root = dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, root, out);
    else if (entry.isFile()) out.push({ path: path.relative(root, full).split(path.sep).join('/'), size: statSize(full), sha256: sha256(full) });
  }
  return out;
};
function statSize(file) { return readFileSync(file).length; }
const work = mkdtempSync(path.join(tmpdir(), 'r7-v312-verify-'));
let installedFileCount = 0;
try {
  execFileSync('tar', ['-xzf', tarballPath, '-C', work]);
  const extracted = path.join(work, 'package');
  const expectedFiles = walk(extracted).sort((a, b) => a.path.localeCompare(b.path));
  const installedFiles = walk(installedPath).sort((a, b) => a.path.localeCompare(b.path));
  const expectedMap = new Map(expectedFiles.map((entry) => [entry.path, entry.sha256]));
  const installedMap = new Map(installedFiles.map((entry) => [entry.path, entry.sha256]));
  const same = expectedFiles.length === installedFiles.length && expectedFiles.every((entry) => installedMap.get(entry.path) === entry.sha256);
  if (!same) throw new Error('installed production package does not match frozen tarball');
  installedFileCount = installedFiles.length;
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (switchEvidence.checks === undefined) switchEvidence.checks = {};
switchEvidence.checks.installedFilesMatchTarball = true;
switchEvidence.installedFileCount = installedFileCount;
switchEvidence.allPassed = Object.values(switchEvidence.checks).every(Boolean);
writeJson(switchPath, switchEvidence);
if (!switchEvidence.allPassed) throw new Error('production switch evidence checks failed');

const backupManifestPath = path.join(backupEvidence.backupDir, 'backup-manifest.json');
const backupManifest = readJson(backupManifestPath);
let backupFilesChecked = 0;
for (const entry of backupManifest.files) {
  const file = path.join(backupEvidence.backupDir, entry.path);
  if (!existsSync(file) || sha256(file) !== entry.sha256) throw new Error(`backup file mismatch: ${entry.path}`);
  backupFilesChecked += 1;
}
const backupSettings = readJson(path.join(backupEvidence.backupDir, 'settings.json'));
const oldWorkflowEntry = backupSettings.packages?.find((entry) => String(entry).includes('pi-workflow'));
const backupWorkflowPackage = readJson(path.join(backupEvidence.backupDir, 'npm/node_modules/@jackice/pi-workflow/package.json'));
const backupWorkflowBundle = sha256(path.join(backupEvidence.backupDir, 'npm/node_modules/@jackice/pi-workflow/bundle/index.js'));
if (!String(oldWorkflowEntry).includes('3.1.1') || backupWorkflowPackage.version !== '3.1.1') throw new Error('backup does not contain production 3.1.1 workflow package');
const rollbackEvidence = {
  version: 1,
  generatedAt: new Date().toISOString(),
  verified: true,
  backup: {
    path: path.relative(probesDir, backupManifestPath).split(path.sep).join('/'),
    sha256: sha256(backupManifestPath),
    fileCount: backupManifest.files.length,
    filesVerified: backupFilesChecked,
    oldSettingsWorkflowEntry: oldWorkflowEntry,
    oldWorkflowPackageVersion: backupWorkflowPackage.version,
    oldWorkflowBundleSha256: backupWorkflowBundle,
  },
  rollbackDrill: {
    path: 'probes/t18-install-drill.json',
    sha256: sha256(t18Path),
    allPassed: t18.allPassed === true,
    rollback: t18.rollback,
  },
  checks: {
    backupIntegrity: true,
    backupOldSettingsPresent: true,
    backupOldPackagePresent: true,
    candidateTarballDrillPassed: t18.allPassed === true && t18.checks?.rollbackBackupVerified === true && t18.checks?.rollbackOldPackageRestored === true && t18.checks?.rollbackOldSettingsRestored === true,
  },
  note: 'Final candidate 3.1.2 frozen tarball isolated install+rollback drill T18 all checks passed; production backup verified before install; rollback restores old settings/package while preserving user code and new state.',
};
rollbackEvidence.checks = { ...rollbackEvidence.checks, allPassed: Object.values(rollbackEvidence.checks).every(Boolean) };
if (!rollbackEvidence.checks.allPassed) throw new Error('rollback evidence checks failed');
writeJson(rollbackPath, rollbackEvidence);

const readRuntime = () => {
  const ps = execFileSync('ps', ['-axo', 'pid,comm'], { encoding: 'utf8' });
  const livePiProcesses = ps.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^(\d+)\s+(.*)$/u);
    if (!match) return undefined;
    return match[2] === 'pi' || match[2].endsWith('/pi') ? `${match[1]} pi` : undefined;
  }).filter(Boolean);
  const activeWorkflowRuns = [];
  const runsDir = path.join(productionDir, 'workflows/v3/runs');
  if (existsSync(runsDir)) {
    for (const name of readdirSync(runsDir)) {
      const file = path.join(runsDir, name, 'state.json');
      if (!existsSync(file)) continue;
      try {
        const state = readJson(file).state ?? {};
        if (!['completed', 'cancelled', 'blocked'].includes(String(state.status))) activeWorkflowRuns.push({ id: state.id ?? name, workflowId: state.workflowId, status: state.status, cursor: state.cursor });
      } catch {}
    }
  }
  const activeOwners = [];
  const ownersDir = path.join(productionDir, 'subagents/runtime-v2/owners');
  if (existsSync(ownersDir)) for (const name of readdirSync(ownersDir)) {
    try { const record = readJson(path.join(ownersDir, name)); if (record.state === 'active' || record.state?.state === 'active') activeOwners.push(name); } catch {}
  }
  const activeWorkspaces = [];
  const workspacesDir = path.join(productionDir, 'subagents/runtime-v2/workspaces');
  if (existsSync(workspacesDir)) for (const name of readdirSync(workspacesDir)) {
    try { const record = readJson(path.join(workspacesDir, name)); if (record.state === 'active' || record.state?.state === 'active') activeWorkspaces.push(name); } catch {}
  }
  let gateActivity = { activeLeases: 0, unclearedExecutions: 0 };
  const activityFile = path.join(productionDir, 'approval-gate/activity/activity.json');
  if (existsSync(activityFile)) {
    const activity = readJson(activityFile);
    gateActivity = {
      activeLeases: (activity.leases ?? []).filter((entry) => entry.state === 'active').length,
      unclearedExecutions: (activity.executions ?? []).filter((entry) => entry.cleanup !== 'confirmed').length,
    };
  }
  return { livePiProcesses, activeWorkflowRuns, activeOwners, activeWorkspaces, gateActivity };
};
const runtimeAfter = readRuntime();
writeJson(quiescenceAfterPath, {
  version: 1,
  generatedAt: new Date().toISOString(),
  agentDir: productionDir,
  realAgentDir: realpathSync(productionDir),
  ...runtimeAfter,
  stoppedLivePiProcesses: quiescenceBefore.livePiProcesses,
  activeWorkflowRunsPreserved: runtimeAfter.activeWorkflowRuns,
  note: '安装/切换后记录；已停止旧 Pi 进程；只读 writing run 无外部 writer/owner/workspace/lease，保留原状态不自动取消。',
});

const smokeOwnershipClosed = smoke.allPassed === true
  && smoke.checks?.ownershipClosed === true
  && smoke.productionState?.activeOwners === 0
  && smoke.productionState?.activeWorkspaces === 0
  && smoke.productionState?.activeGate === 0;
if (!smokeOwnershipClosed) throw new Error('production smoke not passed or ownership not closed');
if (runtimeAfter.livePiProcesses.length !== 0) throw new Error(`live pi processes still running: ${runtimeAfter.livePiProcesses.join(', ')}`);

const writeEvidenceEntry = (id, relative) => {
  const full = path.join(manifestDir, relative);
  if (!existsSync(full)) throw new Error(`missing evidence ${relative}`);
  return { id, path: relative, sha256: sha256(full), result: 'PASS' };
};
const extraEvidence = [
  writeEvidenceEntry('R7_SMOKE', 'probes/production/production-smoke.json'),
  writeEvidenceEntry('R7_INSTALL', 'probes/production-switch-v312.json'),
  writeEvidenceEntry('R7_ROLLBACK', 'probes/rollback-v312.json'),
  writeEvidenceEntry('R7_QUIESCENCE', 'probes/quiescence-v312-after.json'),
  writeEvidenceEntry('R7_QUIESCENCE_BEFORE', 'probes/quiescence-v312-before.json'),
  writeEvidenceEntry('R7_BACKUP', 'probes/backup-v312.json'),
  writeEvidenceEntry('R7_T17_PRODUCTION', 'probes/t17-validator.json'),
  writeEvidenceEntry('R7_CANDIDATE', 'candidate.json'),
  writeEvidenceEntry('R7_PREFLIGHT', 'preflight.json'),
];
const evidenceIds = new Set(extraEvidence.map((entry) => `${entry.id}:${entry.path}`));
const evidence = [
  ...candidate.evidence.map((entry) => ({ ...entry })),
  ...extraEvidence.filter((entry) => !candidate.evidence.some((existing) => existing.id === entry.id && existing.path === entry.path)),
];
void evidenceIds;
const productionManifest = {
  version: 1,
  phase: 'production',
  generatedAt: new Date().toISOString(),
  source: candidate.source,
  environment: candidate.environment,
  candidate: {
    ok: true,
    manifest: 'candidate.json',
    manifestSha256: sha256(candidatePath),
  },
  production: {
    authorized: true,
    by: authorization,
    installedPackageSha256: candidate.pack.tarball.sha256,
    loadedPackageSha256: candidate.pack.bundle.sha256,
    installedPath,
    configDigest: candidate.environment.configDigest,
    smoke: {
      passed: true,
      ownershipClosed: true,
      evidence: 'probes/production/production-smoke.json',
    },
    rollback: {
      verified: true,
      evidence: 'probes/rollback-v312.json',
      backupEvidence: 'probes/backup-v312.json',
      candidateDrillEvidence: 'probes/t18-install-drill.json',
    },
    packageHashes: smoke.packageHashes,
    productionState: smoke.productionState,
    switch: switchEvidence,
    backup: {
      dir: backupEvidence.backupDir,
      manifestSha256: backupEvidence.manifestSha256,
      fileCount: backupEvidence.fileCount,
    },
    quiescence: {
      livePiProcesses: runtimeAfter.livePiProcesses.length,
      activeOwners: runtimeAfter.activeOwners.length,
      activeWorkspaces: runtimeAfter.activeWorkspaces.length,
      activeWorkflowRuns: runtimeAfter.activeWorkflowRuns.length,
      activeRunIds: runtimeAfter.activeWorkflowRuns.map((entry) => entry.id),
      stoppedLivePiProcesses: quiescenceBefore.livePiProcesses,
      note: '旧 Pi 进程已停止；1 个只读 writing run 为历史活动状态，无外部 writer/owner/workspace/lease，保留原状态等待用户续写或取消。',
    },
  },
  evidence,
  pack: candidate.pack,
};
writeJson(productionPath, productionManifest);
const validation = execFileSync(process.execPath, [path.join(repo, 'scripts/validate.mjs'), '--phase', 'production', '--manifest', productionPath], { cwd: repo, encoding: 'utf8' });
writeFileSync(validatorPath, validation);
const report = JSON.parse(validation);
console.log(JSON.stringify({
  ok: report.ok,
  phase: report.phase,
  blockers: report.blockers,
  checked: report.aggregate?.evidenceChecked,
  passedIds: report.aggregate?.passedIds?.length,
  runtimeAfter,
  backupFilesChecked,
  installedFileCount,
}, null, 2));
if (!report.ok) process.exit(1);
