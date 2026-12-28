import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const manifestDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312');
const probesDir = path.join(manifestDir, 'probes');
const productionDir = path.join(homedir(), '.pi/agent');
const realNpm = realpathSync(path.join(productionDir, 'npm'));
const tarballPath = path.join(manifestDir, 'preflight', 'pack', 'jackice-pi-workflow-3.1.2.tgz');
const installedPath = path.join(realNpm, 'node_modules/@jackice/pi-workflow');
const smokePath = path.join(probesDir, 'post-publish-production', 'production-smoke.json');
const outputPath = path.join(probesDir, 'post-publish-reinstall-v312.json');
const authorization = 'user 2026-12-28: 授权发布 3.1.2 并同步 production 的 npm lock 与重装验证';
const expectedTarballSha256 = '49a0eecd2ef47ebcd3b2ccdce1af90ee51e94d1727e03266ca9c1a93969ae1bc';
const expectedBundleSha256 = 'a9ed8f216edfaab94441bff732464f5e5138a78180951e9adad1979a222b1a06';
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sha512Base64 = (file) => createHash('sha512').update(readFileSync(file)).digest('base64');
const sha1Hex = (file) => createHash('sha1').update(readFileSync(file)).digest('hex');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const tarballSha256 = sha256(tarballPath);
if (tarballSha256 !== expectedTarballSha256) throw new Error('frozen tarball hash mismatch');
const registryVersion = JSON.parse(execFileSync('npm', ['view', '@jackice/pi-workflow@3.1.2', 'version', 'dist', '--json'], { cwd: repo, encoding: 'utf8' }));
const distTags = JSON.parse(execFileSync('npm', ['view', '@jackice/pi-workflow', 'dist-tags', '--json'], { cwd: repo, encoding: 'utf8' }));
const packageJson = readJson(path.join(realNpm, 'package.json'));
const packageLock = readJson(path.join(realNpm, 'package-lock.json'));
const lockEntry = packageLock.packages?.['node_modules/@jackice/pi-workflow'];
const installedPackage = readJson(path.join(installedPath, 'package.json'));
const settings = readJson(path.join(productionDir, 'settings.json'));
const backupsRoot = path.join(productionDir, 'backups');
const lockBackupName = readdirSync(backupsRoot).filter((name) => name.startsWith('r7-v312-lock-sync-')).sort().at(-1);
if (lockBackupName === undefined) throw new Error('lock sync backup not found');
const lockBackupDir = path.join(backupsRoot, lockBackupName);
const walk = (dir, root = dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, root, out);
    else if (entry.isFile()) out.push({ path: path.relative(root, full).split(path.sep).join('/'), size: statSync(full).size, sha256: sha256(full) });
  }
  return out;
};
const backupFiles = walk(lockBackupDir).filter((entry) => entry.path !== 'backup-manifest.json').sort((a, b) => a.path.localeCompare(b.path));
const backupManifestPath = path.join(lockBackupDir, 'backup-manifest.json');
writeFileSync(backupManifestPath, `${JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), backupDir: lockBackupDir, files: backupFiles }, null, 2)}\n`);
const backupManifestSha256 = sha256(backupManifestPath);
const backupPackageJson = readJson(path.join(lockBackupDir, 'npm/package.json'));
const backupPackageLock = readJson(path.join(lockBackupDir, 'npm/package-lock.json'));
const backupLockEntry = backupPackageLock.packages?.['node_modules/@jackice/pi-workflow'];

const work = mkdtempSync(path.join(tmpdir(), 'r7-v312-published-verify-'));
let installedFileCount = 0;
let installedFilesMatch = false;
try {
  execFileSync('tar', ['-xzf', tarballPath, '-C', work]);
  const extracted = path.join(work, 'package');
  const expected = walk(extracted).sort((a, b) => a.path.localeCompare(b.path));
  const installed = walk(installedPath).sort((a, b) => a.path.localeCompare(b.path));
  const expectedMap = new Map(expected.map((entry) => [entry.path, entry.sha256]));
  const installedMap = new Map(installed.map((entry) => [entry.path, entry.sha256]));
  installedFilesMatch = expected.length === installed.length && expected.every((entry) => installedMap.get(entry.path) === entry.sha256);
  installedFileCount = installed.length;
} finally {
  rmSync(work, { recursive: true, force: true });
}
const npmLsRaw = execFileSync('npm', ['ls', '--prefix', realNpm, '@jackice/pi-workflow', '--depth=0', '--json'], { cwd: repo, encoding: 'utf8' });
const npmLs = JSON.parse(npmLsRaw);
const smoke = readJson(smokePath);
const checks = {
  registryVersion: registryVersion.version === '3.1.2',
  registryLatestTag: distTags.latest === '3.1.2',
  registryTarballMatchesFrozen: registryVersion.dist?.shasum === sha1Hex(tarballPath) && registryVersion.dist?.integrity === `sha512-${sha512Base64(tarballPath)}`,
  productionSettingsPinned: Array.isArray(settings.packages) && settings.packages.includes('npm:@jackice/pi-workflow@3.1.2'),
  productionPackageJsonSynced: packageJson.dependencies?.['@jackice/pi-workflow'] === '^3.1.2',
  productionRootLockSynced: packageLock.packages?.['']?.dependencies?.['@jackice/pi-workflow'] === '^3.1.2',
  productionPackageLockSynced: lockEntry?.version === '3.1.2'
    && lockEntry?.resolved === registryVersion.dist?.tarball
    && lockEntry?.integrity === registryVersion.dist?.integrity,
  productionNpmLsSynced: npmLs.dependencies?.['@jackice/pi-workflow']?.version === '3.1.2',
  installedPackageVersion: installedPackage.version === '3.1.2',
  installedBundleHash: sha256(path.join(installedPath, 'bundle/index.js')) === expectedBundleSha256,
  installedFilesMatchFrozenTarball: installedFilesMatch,
  postPublishSmokePassed: smoke.allPassed === true && smoke.installedVersion === '3.1.2' && smoke.packageHashes?.workflowBundle === expectedBundleSha256 && smoke.checks?.ownershipClosed === true && smoke.productionState?.activeOwners === 0 && smoke.productionState?.activeWorkspaces === 0 && smoke.productionState?.activeGate === 0,
};
const allPassed = Object.values(checks).every(Boolean);
const evidence = {
  version: 1,
  generatedAt: new Date().toISOString(),
  authorizedBy: authorization,
  checks,
  allPassed,
  npm: {
    name: '@jackice/pi-workflow',
    version: registryVersion.version,
    distTags,
    dist: registryVersion.dist,
    frozenTarballPath: 'docs/acceptance/2026-12-28-h7-v312/preflight/pack/jackice-pi-workflow-3.1.2.tgz',
    frozenTarballSha256: tarballSha256,
    registryTarballShasum: registryVersion.dist?.shasum,
    registryTarballIntegrity: registryVersion.dist?.integrity,
  },
  production: {
    npmRoot: realNpm,
    installedPath,
    before: {
      packageJsonSha256: sha256(path.join(lockBackupDir, 'npm/package.json')),
      packageLockSha256: sha256(path.join(lockBackupDir, 'npm/package-lock.json')),
      dependency: backupPackageJson.dependencies?.['@jackice/pi-workflow'],
      lockVersion: backupLockEntry?.version,
      lockResolved: backupLockEntry?.resolved,
      installedVersionBefore: '3.1.2',
    },
    after: {
      packageJsonSha256: sha256(path.join(realNpm, 'package.json')),
      packageLockSha256: sha256(path.join(realNpm, 'package-lock.json')),
      dependency: packageJson.dependencies?.['@jackice/pi-workflow'],
      lockVersion: lockEntry?.version,
      lockResolved: lockEntry?.resolved,
      lockIntegrity: lockEntry?.integrity,
      installedVersion: installedPackage.version,
      installedBundleSha256: sha256(path.join(installedPath, 'bundle/index.js')),
      installedFileCount,
      npmLs: npmLs.dependencies?.['@jackice/pi-workflow'],
      settingsEntry: settings.packages?.filter((entry) => String(entry).includes('pi-workflow')),
    },
    lockSyncBackup: {
      dir: lockBackupDir,
      manifestSha256: backupManifestSha256,
      fileCount: backupFiles.length,
      filesVerified: backupFiles.length,
    },
  },
  postPublishSmoke: {
    path: 'probes/post-publish-production/production-smoke.json',
    sha256: sha256(smokePath),
    installedVersion: smoke.installedVersion,
    allPassed: smoke.allPassed,
    checks: smoke.checks,
    productionState: smoke.productionState,
    workflowRunId: smoke.workflow?.runId,
    taskChildRuns: smoke.task?.childRuns?.length,
  },
};
writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify({ outputPath, allPassed, checks, backupManifestSha256, installedFileCount }, null, 2));
if (!allPassed) process.exit(1);
