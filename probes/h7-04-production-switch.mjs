import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const docsRoot = path.join(repo, 'docs/acceptance');
const candidatePath = path.join(docsRoot, '2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const production = '/Users/jackice/.pi/agent';
const realProduction = execFileSync('realpath', [production], { encoding: 'utf8' }).trim();
const stamp = '2026-12-23-h7-04';
const evidenceRoot = path.join(docsRoot, stamp, 'production-switch');
const backupDir = path.join(process.env.HOME, 'pi-workflow-backups', stamp);
const packages = [
  { key: 'workflow', name: '@jackice/pi-workflow', bundle: 'bundle/index.js' },
  { key: 'subagents', name: '@jackice/pi-subagents', bundle: 'bundle/index.js' },
  { key: 'gate', name: '@jackice/pi-approval-gate', bundle: 'index.ts' },
  { key: 'todo', name: '@jackice/pi-session-todo', bundle: 'index.ts' },
];
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hashFile = (file) => sha(readFileSync(file));
const relative = (file) => path.relative(backupDir, file).split(path.sep).join('/');
const walk = (root) => {
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isSymbolicLink()) files.push({ path: relative(absolute), type: 'symlink', target: readlinkSync(absolute) });
      else if (entry.isFile()) { const info = statSync(absolute); files.push({ path: relative(absolute), type: 'file', size: info.size, sha256: hashFile(absolute) }); }
    }
  };
  visit(root);
  return files;
};
const copyIntoBackup = (source, destRelative) => {
  if (!existsSync(source)) return false;
  const dest = path.join(backupDir, destRelative);
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(source, dest, { recursive: true, preserveTimestamps: true, dereference: false });
  return true;
};
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const isActive = (value) => typeof value === 'string' && /^(active|unknown|pending|running|waiting_approval|waiting_subagent|verifying)$/u.test(value);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

assert(existsSync(production), 'PRODUCTION_AGENT_MISSING');
assert(!existsSync(backupDir) || readdirSync(backupDir).length === 0, `BACKUP_DIR_NOT_EMPTY:${backupDir}`);
mkdirSync(evidenceRoot, { recursive: true });
mkdirSync(backupDir, { recursive: true });

for (const pkg of packages) {
  const meta = candidate.packages[pkg.key];
  const tarball = path.join(docsRoot, '2026-12-21-h7-convergence/candidate/packages', meta.tarball);
  assert(existsSync(tarball), `TARBALL_MISSING:${meta.tarball}`);
  assert(hashFile(tarball) === meta.sha256, `TARBALL_HASH_MISMATCH:${pkg.key}`);
}

const runStates = [];
const runsRoot = path.join(production, 'workflows/v2/runs');
if (existsSync(runsRoot)) {
  for (const id of readdirSync(runsRoot).sort()) {
    const file = path.join(runsRoot, id, 'state.json');
    if (!existsSync(file)) continue;
    const state = readJson(file).state ?? {};
    runStates.push({ id, status: state.status, mode: state.mode, playbookId: state.playbookId, cursor: state.cursor });
    assert(!isActive(state.status), `ACTIVE_WORKFLOW_RUN:${id}:${String(state.status)}`);
  }
}
const runtimeRoot = path.join(production, 'subagents/runtime-v2');
const activeRuntime = [];
for (const dirName of ['owners', 'workspaces', 'admissions', 'operations/prepared']) {
  const dir = path.join(runtimeRoot, dirName);
  if (!existsSync(dir)) continue;
  const walkRuntime = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) { walkRuntime(absolute); continue; }
      if (!entry.name.endsWith('.json')) continue;
      try {
        const body = readJson(absolute);
        const state = body.state ?? body.status ?? body.phase ?? body.cleanup;
        if (isActive(state) || isActive(body.ownerState) || isActive(body.workspaceState)) activeRuntime.push({ file: path.relative(production, absolute), state, keys: Object.keys(body).slice(0, 12) });
      } catch { /* ignore non-json */ }
    }
  };
  walkRuntime(dir);
}
assert(activeRuntime.length === 0, `ACTIVE_RUNTIME_STATE:${JSON.stringify(activeRuntime)}`);

const processRows = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes('/Users/jackice/.bun/bin/pi')).map((line) => line.trim());
const livePi = processRows.filter((line) => !/\btmux\b/u.test(line) && !/\bread -r start\b/u.test(line));
const staleHarness = processRows.filter((line) => /\btmux\b/u.test(line) && /\bh6pkg-/u.test(line));
assert(livePi.length === 0, `LIVE_PI_PROCESS:${livePi.join(';')}`);

const beforeHashes = Object.fromEntries(packages.map((pkg) => {
  const packageDir = path.join(production, 'npm/node_modules', pkg.name);
  const packageJson = path.join(packageDir, 'package.json');
  return [pkg.key, {
    packageJsonSha256: existsSync(packageJson) ? hashFile(packageJson) : undefined,
    bundleSha256: existsSync(path.join(packageDir, pkg.bundle)) ? hashFile(path.join(packageDir, pkg.bundle)) : undefined,
    version: existsSync(packageJson) ? readJson(packageJson).version : undefined,
  }];
}));
const settingsPath = path.join(production, 'settings.json');
const settingsSha = hashFile(settingsPath);
const packageJsonSha = hashFile(path.join(production, 'npm/package.json'));
const packageLockSha = hashFile(path.join(production, 'npm/package-lock.json'));

const backupItems = [
  'settings.json',
  'npm/package.json',
  'npm/package-lock.json',
  'npm/node_modules/.package-lock.json',
  'workflows',
  'subagents',
  'agents',
  'skills',
  'extensions',
];
for (const pkg of packages) backupItems.push(`npm/node_modules/${pkg.name}`);
if (existsSync(path.join(production, '.pi', 'sdd'))) backupItems.push('.pi/sdd');
const copied = backupItems.filter((item) => copyIntoBackup(path.join(production, item), item));
assert(copied.includes('settings.json'), 'BACKUP_SETTINGS_MISSING');
assert(hashFile(path.join(backupDir, 'settings.json')) === settingsSha, 'BACKUP_SETTINGS_HASH_MISMATCH');
const worktreeLines = [];
for (const gitRepo of ['dotfiles', 'pi-workflow', 'pi-subagents', 'pi-approval-gate', 'pi-session-todo']) {
  const repoPath = path.join('/Users/jackice/dev/src/github.com/jackice', gitRepo);
  if (!existsSync(path.join(repoPath, '.git'))) continue;
  try { worktreeLines.push(`== ${gitRepo} ==\n${execFileSync('git', ['-C', repoPath, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })}`); } catch { /* ignore */ }
}
writeFileSync(path.join(backupDir, 'git-worktrees.txt'), `${worktreeLines.join('\n')}\n`);
writeFileSync(path.join(backupDir, 'production-before.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), production, realProduction, settingsSha256: settingsSha, packageJsonSha256: packageJsonSha, packageLockSha256: packageLockSha, packages: beforeHashes, runStates, activeRuntime, livePi, staleHarness }, null, 2)}\n`);
const manifestFiles = walk(backupDir).filter((entry) => entry.path !== 'backup-manifest.json');
const manifest = { version: 1, generatedAt: new Date().toISOString(), backupDir, production, realProduction, copied, files: manifestFiles, fileCount: manifestFiles.length };
writeFileSync(path.join(backupDir, 'backup-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
const manifestSha = hashFile(path.join(backupDir, 'backup-manifest.json'));
writeFileSync(path.join(evidenceRoot, 'backup-manifest.json'), `${JSON.stringify({ path: backupDir, manifestSha256: manifestSha, fileCount: manifestFiles.length }, null, 2)}\n`);
assert(manifestFiles.some((entry) => entry.path === 'settings.json'), 'BACKUP_MANIFEST_SETTINGS_MISSING');

const extractRoot = path.join(tmpdir(), `h7-04-extract-${process.pid}-${Date.now()}`);
rmSync(extractRoot, { recursive: true, force: true });
mkdirSync(extractRoot, { recursive: true });
const extractedDirs = {};
for (const pkg of packages) {
  const meta = candidate.packages[pkg.key];
  const tarball = path.join(docsRoot, '2026-12-21-h7-convergence/candidate/packages', meta.tarball);
  const dir = path.join(extractRoot, pkg.key);
  mkdirSync(dir, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', dir]);
  const packageDir = path.join(dir, 'package');
  assert(existsSync(path.join(packageDir, 'package.json')), `EXTRACT_MISSING:${pkg.key}`);
  for (const [file, expected] of Object.entries(meta.files ?? {})) {
    const filePath = path.join(packageDir, file);
    assert(existsSync(filePath), `CANDIDATE_FILE_MISSING:${pkg.key}:${file}`);
    assert(hashFile(filePath) === expected, `CANDIDATE_FILE_HASH_MISMATCH:${pkg.key}:${file}`);
  }
  extractedDirs[pkg.key] = packageDir;
}

const stagingNames = [];
const oldNames = [];
const rollback = () => {
  for (const pkg of packages) {
    const target = path.join(production, 'npm/node_modules', pkg.name);
    const oldDir = path.join(path.dirname(target), `.h7-04-old-${pkg.key}-${process.pid}`);
    const stage = path.join(path.dirname(target), `.h7-04-stage-${pkg.key}-${process.pid}`);
    if (existsSync(oldDir)) {
      rmSync(target, { recursive: true, force: true });
      renameSync(oldDir, target);
    }
    rmSync(stage, { recursive: true, force: true });
  }
};

try {
  for (const pkg of packages) {
    const meta = candidate.packages[pkg.key];
    const base = path.dirname(path.join(production, 'npm/node_modules', pkg.name));
    const target = path.join(production, 'npm/node_modules', pkg.name);
    const stage = path.join(base, `.h7-04-stage-${pkg.key}-${process.pid}`);
    const oldDir = path.join(base, `.h7-04-old-${pkg.key}-${process.pid}`);
    rmSync(stage, { recursive: true, force: true });
    rmSync(oldDir, { recursive: true, force: true });
    mkdirSync(base, { recursive: true });
    cpSync(extractedDirs[pkg.key], stage, { recursive: true, preserveTimestamps: true, dereference: false });
    for (const [file, expected] of Object.entries(meta.files ?? {})) assert(hashFile(path.join(stage, file)) === expected, `STAGE_HASH_MISMATCH:${pkg.key}:${file}`);
    stagingNames.push(stage);
    if (existsSync(target)) renameSync(target, oldDir);
    oldNames.push(oldDir);
    renameSync(stage, target);
  }
  assert(hashFile(settingsPath) === settingsSha, 'SETTINGS_CHANGED_DURING_INSTALL');
} catch (error) {
  rollback();
  throw error;
}

const afterHashes = Object.fromEntries(packages.map((pkg) => {
  const packageDir = path.join(production, 'npm/node_modules', pkg.name);
  const packageJson = path.join(packageDir, 'package.json');
  return [pkg.key, {
    packageJsonSha256: hashFile(packageJson),
    bundleSha256: hashFile(path.join(packageDir, pkg.bundle)),
    version: readJson(packageJson).version,
    expectedPackageJsonSha256: candidate.packages[pkg.key].files['package.json'],
    expectedBundleSha256: candidate.packages[pkg.key].files[pkg.bundle],
  }];
}));
for (const pkg of packages) {
  assert(afterHashes[pkg.key].packageJsonSha256 === afterHashes[pkg.key].expectedPackageJsonSha256, `INSTALLED_PACKAGE_JSON_MISMATCH:${pkg.key}`);
  assert(afterHashes[pkg.key].bundleSha256 === afterHashes[pkg.key].expectedBundleSha256, `INSTALLED_BUNDLE_MISMATCH:${pkg.key}`);
  assert(afterHashes[pkg.key].version === candidate.packages[pkg.key].version, `INSTALLED_VERSION_MISMATCH:${pkg.key}`);
}
const piList = execFileSync('/Users/jackice/.bun/bin/pi', ['list'], { encoding: 'utf8', env: { ...process.env, PI_CODING_AGENT_DIR: production } });
writeFileSync(path.join(evidenceRoot, 'pi-list-after.txt'), piList);
const listLines = piList.split('\n');
const expectedListEntries = [
  `  npm:@jackice/pi-workflow@0.2.0`,
  `  npm:@jackice/pi-subagents`,
  `  npm:@jackice/pi-approval-gate`,
  `  npm:@jackice/pi-session-todo`,
];
const listChecks = Object.fromEntries(['pi-workflow@0.2.0', 'pi-subagents', 'pi-approval-gate', 'pi-session-todo'].map((label) => {
  const entry = expectedListEntries.find((line) => line.includes(label.split('@')[0]));
  return [label, entry !== undefined && listLines.includes(entry)];
}));
assert(Object.values(listChecks).every(Boolean), `PI_LIST_MISSING_ENTRY:${JSON.stringify(listChecks)}`);
assert(listLines.filter((line) => line.includes(`/npm/node_modules/@jackice/pi-workflow`)).length === 1, 'DUPLICATE_WORKFLOW_ENTRY');

const result = {
  version: 1,
  schema: 'h7-04-production-switch@1',
  generatedAt: new Date().toISOString(),
  authorizedBy: 'real user 2026-12-23: A1, A3-A7 approved; scheme A local frozen tarballs, no npm publish',
  candidate: {
    sourceCommit: candidate.sourceCommit,
    workflowHead: candidate.packages.workflow.gitHead,
    packages: Object.fromEntries(packages.map((pkg) => [pkg.key, {
      packageName: candidate.packages[pkg.key].packageName,
      version: candidate.packages[pkg.key].version,
      gitHead: candidate.packages[pkg.key].gitHead,
      tarball: candidate.packages[pkg.key].tarball,
      tarballSha256: candidate.packages[pkg.key].sha256,
      packageJsonSha256: candidate.packages[pkg.key].files['package.json'],
      bundleSha256: candidate.packages[pkg.key].files[pkg.bundle],
    }])),
  },
  production,
  realProduction,
  backup: { dir: backupDir, manifestPath: path.join(backupDir, 'backup-manifest.json'), manifestSha256: manifestSha, fileCount: manifestFiles.length, copied },
  before: { settingsSha256: settingsSha, packageJsonSha256: packageJsonSha, packageLockSha256: packageLockSha, packages: beforeHashes, runStates, activeRuntime, livePi, staleHarness },
  after: {
    settingsSha256: hashFile(settingsPath),
    packageJsonSha256: hashFile(path.join(production, 'npm/package.json')),
    packageLockSha256: hashFile(path.join(production, 'npm/package-lock.json')),
    packages: afterHashes,
    piListChecks: listChecks,
  },
  checks: {
    candidateTarballsVerified: true,
    productionBaselineClean: true,
    backupVerified: true,
    packagesInstalledFromLocalTarballs: Object.values(afterHashes).every((entry) => entry.bundleSha256 === entry.expectedBundleSha256),
    settingsUnchanged: hashFile(settingsPath) === settingsSha,
    npmManifestUnchanged: hashFile(path.join(production, 'npm/package.json')) === packageJsonSha && hashFile(path.join(production, 'npm/package-lock.json')) === packageLockSha,
    piListSingleEntry: Object.values(listChecks).every(Boolean),
  },
  rollback: {
    backupDir,
    steps: [
      `停止新派发并确认无 active/unknown writer`,
      `恢复 ${backupDir}/npm/node_modules/@jackice/{pi-workflow,pi-subagents,pi-approval-gate,pi-session-todo}`,
      `恢复 ${backupDir}/settings.json、npm/package.json、npm/package-lock.json（如变化）`,
      `保留 workflows/v2、subagents/runtime-v2 与用户新树，不 reset/stash/delete`,
      `运行旧包 pi list 与旧 Task/SDD smoke 验证`,
    ],
    settingsBeforeSha256: settingsSha,
    packagesBefore: beforeHashes,
  },
  allPassed: false,
};
for (const pkg of packages) {
  const oldDir = path.join(path.dirname(path.join(production, 'npm/node_modules', pkg.name)), `.h7-04-old-${pkg.key}-${process.pid}`);
  rmSync(oldDir, { recursive: true, force: true });
}
rmSync(extractRoot, { recursive: true, force: true });
const checks = result.checks;
result.allPassed = Object.values(checks).every(Boolean);
writeFileSync(path.join(evidenceRoot, 'switch-result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ checks, backupDir, realProduction, allPassed: result.allPassed }, null, 2));
if (!result.allPassed) process.exitCode = 1;
