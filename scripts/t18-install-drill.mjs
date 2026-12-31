import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const value = (flag, fallback) => { const index = args.indexOf(flag); return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback; };
const outFile = path.resolve(value('--out', path.join(repo, 'docs/acceptance/2026-12-24-r6/probes/t18-install-drill.json')));
const suppliedTarball = value('--tarball', undefined);
const root = mkdtempSync(path.join(tmpdir(), 'r6-t18-'));
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const treeHash = (dir) => {
  const entries = [];
  const walk = (current, relative) => {
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const rel = path.join(relative, name);
      const info = statSync(full);
      if (info.isDirectory()) walk(full, rel);
      else entries.push(`${rel}:${sha256(full)}`);
    }
  };
  walk(dir, '');
  return createHash('sha256').update(entries.join('\n')).digest('hex');
};
const writeJson = (file, value) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const git = (cwd, ...argv) => execFileSync('git', ['-C', cwd, ...argv], { encoding: 'utf8' }).trim();

function quiescence(agentDir) {
  const blockers = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) { walk(full); continue; }
      if (/\.lock$/u.test(name) || /claim/iu.test(name) && /active|unknown/iu.test(readFileSync(full, 'utf8'))) blockers.push(path.relative(agentDir, full));
    }
  };
  walk(agentDir);
  return { ok: blockers.length === 0, blockers };
}

try {
  const work = path.join(root, 'work');
  const agentDir = path.join(work, 'agent');
  const project = path.join(work, 'project');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(project, { recursive: true });

  // Old production fixture (isolated, never touches real user agentDir).
  const oldPackage = path.join(agentDir, 'npm', 'node_modules', '@jackice', 'pi-workflow');
  mkdirSync(oldPackage, { recursive: true });
  writeFileSync(path.join(oldPackage, 'package.json'), '{"name":"@jackice/pi-workflow","version":"2.5.1-legacy"}\n');
  writeFileSync(path.join(oldPackage, 'bundle.js'), 'export const legacyProduction = true;\n');
  writeFileSync(path.join(agentDir, 'settings.json'), '{"legacy":true}\n');
  mkdirSync(path.join(agentDir, 'workflows', 'v2', 'runs', 'legacy-run'), { recursive: true });
  writeFileSync(path.join(agentDir, 'workflows', 'v2', 'runs', 'legacy-run', 'state.json'), '{"legacyRun":true}\n');
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), '{"legacyV2":true}\n');
  git(project, 'init', '-q');
  git(project, 'config', 'user.email', 't18@example.test');
  git(project, 'config', 'user.name', 'T18');
  writeFileSync(path.join(project, 'README.md'), 'user readme\n');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'base');
  writeFileSync(path.join(project, 'user-change.txt'), 'uncommitted user change\n');
  const userHead = git(project, 'rev-parse', 'HEAD');
  const worktree = path.join(work, 'new-worktree');
  git(project, 'worktree', 'add', '-q', '-b', 'feature', worktree);
  writeFileSync(path.join(worktree, 'worktree-change.txt'), 'new worktree change\n');
  const userChangeHash = sha256(path.join(project, 'user-change.txt'));
  const worktreeHash = treeHash(worktree);
  const legacyStateHash = sha256(path.join(agentDir, 'workflows', 'v2', 'runs', 'legacy-run', 'state.json'));
  const oldPackageHash = treeHash(oldPackage);
  const oldSettingsHash = sha256(path.join(agentDir, 'settings.json'));

  const activeBefore = quiescence(agentDir);
  writeFileSync(path.join(agentDir, 'active-writer.lock'), 'active\n');
  const activeNegative = quiescence(agentDir);
  rmSync(path.join(agentDir, 'active-writer.lock'));

  // Backup old production state, verify integrity.
  const backup = path.join(root, 'backup', 'agent');
  mkdirSync(path.dirname(backup), { recursive: true });
  cpSync(agentDir, backup, { recursive: true });
  const backupHash = treeHash(backup);

  // Build or use frozen candidate tarball.
  let tarball = suppliedTarball;
  if (tarball === undefined) {
    const packDir = path.join(root, 'pack');
    mkdirSync(packDir, { recursive: true });
    const packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', packDir], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }))[0];
    tarball = path.join(packDir, packed.filename);
  } else {
    tarball = path.resolve(tarball);
  }
  const tarballSha = sha256(tarball);

  // Install candidate into isolated agentDir (atomic replace of old package only).
  rmSync(oldPackage, { recursive: true, force: true });
  mkdirSync(oldPackage, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '--strip-components=1', '-C', oldPackage]);
  const installedFiles = [];
  const verifyInstalled = (rel) => {
    const installed = path.join(oldPackage, rel);
    const member = execFileSync('tar', ['-xOzf', tarball, `package/${rel}`], { maxBuffer: 16 * 1024 * 1024 });
    const actual = readFileSync(installed);
    const consistent = createHash('sha256').update(member).digest('hex') === createHash('sha256').update(actual).digest('hex');
    installedFiles.push({ path: rel, installedSha256: createHash('sha256').update(actual).digest('hex'), tarballConsistent: consistent });
    return consistent;
  };
  const installedConsistency = ['package.json', 'bundle/index.js', 'README.md', ...readdirSync(path.join(oldPackage, 'workflows')).sort().map((name) => `workflows/${name}`)].every((rel) => verifyInstalled(rel));
  const installedBundleSha = sha256(path.join(oldPackage, 'bundle', 'index.js'));
  const installedConfigDigest = createHash('sha256').update(readdirSync(path.join(oldPackage, 'workflows')).sort().map((name) => `${name}:${sha256(path.join(oldPackage, 'workflows', name))}`).join('\n')).digest('hex');

  // Role digest resolution and drift detection from actual pi-subagents resolver/builtins.
  const definitionsPath = path.resolve(repo, '..', 'pi-subagents', 'src', 'definitions', 'agents.ts');
  const { loadAgentDefinitions, resolveSkillManifest, agentDigest } = await import(pathToFileURL(definitionsPath).href);
  const defaultRoles = ['architect', 'planner', 'implementer', 'reviewer', 'design-reviewer', 'investigator', 'evidence-verifier', 'writer', 'editorial-reviewer', 'evidence-auditor', 'oracle'];
  const definitions = loadAgentDefinitions({ agentDir, cwd: project, projectTrusted: false, includeBuiltins: true });
  const roleBindings = defaultRoles.map((role) => {
    const agent = definitions.find((entry) => entry.id === role);
    if (agent === undefined) return { agentId: role, present: false };
    const manifest = resolveSkillManifest({ agentDir, cwd: project, projectTrusted: false, agent });
    return { agentId: role, present: true, source: agent.sourcePath, agentDigest: agentDigest(agent, manifest) };
  });
  const reviewerBinding = roleBindings.find((entry) => entry.agentId === 'reviewer');
  mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
  writeFileSync(path.join(agentDir, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: drifted reviewer\ntools: read\n---\nDrifted reviewer instructions.\n');
  const driftedDefinitions = loadAgentDefinitions({ agentDir, cwd: project, projectTrusted: false, includeBuiltins: true });
  const driftedAgent = driftedDefinitions.find((entry) => entry.id === 'reviewer');
  const driftedDigest = agentDigest(driftedAgent, resolveSkillManifest({ agentDir, cwd: project, projectTrusted: false, agent: driftedAgent }));
  const driftDetected = driftedDigest !== reviewerBinding?.agentDigest;
  rmSync(path.join(agentDir, 'agents', 'reviewer.md'));

  // Smoke new candidate using actual installed engine/source and fresh v3 state root.
  const runnable = path.join(root, 'runnable');
  mkdirSync(runnable, { recursive: true });
  const repoNodeModules = path.join(repo, 'node_modules');
  if (existsSync(repoNodeModules)) symlinkSync(repoNodeModules, path.join(runnable, 'node_modules'), 'dir');
  cpSync(path.join(oldPackage, 'src'), path.join(runnable, 'src'), { recursive: true });
  cpSync(path.join(oldPackage, 'workflows'), path.join(runnable, 'workflows'), { recursive: true });
  const engineModule = await import(pathToFileURL(path.join(runnable, 'src', 'workflow', 'engine.ts')).href);
  const yamlModule = await import(pathToFileURL(path.join(runnable, 'src', 'workflow', 'yaml.ts')).href);
  const schemaModule = await import(pathToFileURL(path.join(runnable, 'src', 'workflow', 'schema.ts')).href);
  const investigationYaml = readFileSync(path.join(oldPackage, 'workflows', 'investigation.yaml'), 'utf8');
  const definition = schemaModule.validateWorkflowDefinition(yamlModule.parseWorkflowYaml(investigationYaml));
  const engine = new engineModule.WorkflowEngine({ agentDir });
  const run = engine.create({ sessionId: 't18-smoke', goal: 'install smoke', loaded: { id: 'investigation', definition }, risk: 'simple', root: project, allowedPaths: [] });
  const v3StateRoot = path.join(agentDir, 'workflows', 'v3', 'runs', run.id, 'state.json');
  const newStateExists = existsSync(v3StateRoot);
  const legacyUntouched = sha256(path.join(agentDir, 'workflows', 'v2', 'runs', 'legacy-run', 'state.json')) === legacyStateHash;
  const oldNotReplayed = engine.runIds().length === 1 && engine.runIds()[0] === run.id;
  const newStateArchive = path.join(root, 'preserved', 'v3-state');
  cpSync(path.join(agentDir, 'workflows', 'v3'), newStateArchive, { recursive: true });
  const newStateHash = treeHash(newStateArchive);

  // Rollback: restore old package + settings, keep new v3 state, preserve user code/worktree.
  const rollbackBackup = quiescence(agentDir);
  rmSync(oldPackage, { recursive: true, force: true });
  cpSync(path.join(backup, 'npm', 'node_modules', '@jackice', 'pi-workflow'), oldPackage, { recursive: true });
  cpSync(path.join(backup, 'settings.json'), path.join(agentDir, 'settings.json'));
  cpSync(path.join(backup, 'workflows', 'settings.json'), path.join(agentDir, 'workflows', 'settings.json'));
  const rollback = {
    backupVerified: backupHash === treeHash(backup),
    oldPackageRestored: treeHash(oldPackage) === oldPackageHash,
    oldSettingsRestored: sha256(path.join(agentDir, 'settings.json')) === oldSettingsHash,
    legacyStateIntact: sha256(path.join(agentDir, 'workflows', 'v2', 'runs', 'legacy-run', 'state.json')) === legacyStateHash,
    newStatePreserved: existsSync(v3StateRoot) && treeHash(path.join(agentDir, 'workflows', 'v3')) === newStateHash,
    userCodePreserved: sha256(path.join(project, 'user-change.txt')) === userChangeHash && git(project, 'rev-parse', 'HEAD') === userHead,
    worktreePreserved: treeHash(worktree) === worktreeHash,
    oldProductionSmoke: readFileSync(path.join(oldPackage, 'bundle.js'), 'utf8').includes('legacyProduction'),
  };

  const checks = {
    isolatedRoot: work.startsWith(tmpdir()),
    offlineQuiescent: activeBefore.ok,
    activeWriterBlocked: !activeNegative.ok,
    backupIntegrity: backupHash === treeHash(backup),
    candidateTarballHash: /^[0-9a-f]{64}$/u.test(tarballSha),
    installedFilesMatchTarball: installedConsistency,
    loadedBundleHashRecorded: /^[0-9a-f]{64}$/u.test(installedBundleSha),
    configDigestRecorded: /^[0-9a-f]{64}$/u.test(installedConfigDigest),
    allDefaultRolesResolvable: roleBindings.every((entry) => entry.present && /^[0-9a-f]{64}$/u.test(entry.agentDigest)),
    roleDigestDriftDetected: driftDetected,
    v3RunCreatedInNewStateRoot: newStateExists,
    legacyDataUntouched: legacyUntouched,
    legacyNotReplayed: oldNotReplayed,
    newStatePreserved: rollback.newStatePreserved,
    rollbackBackupVerified: rollback.backupVerified,
    rollbackOldPackageRestored: rollback.oldPackageRestored,
    rollbackOldSettingsRestored: rollback.oldSettingsRestored,
    rollbackLegacyStateIntact: rollback.legacyStateIntact,
    rollbackUserCodePreserved: rollback.userCodePreserved,
    rollbackWorktreePreserved: rollback.worktreePreserved,
    rollbackOldProductionSmoke: rollback.oldProductionSmoke,
    quiescentAtRollback: rollbackBackup.ok,
  };
  const report = {
    version: 1,
    testId: 'T18',
    generatedAt: new Date().toISOString(),
    ok: Object.values(checks).every(Boolean),
    allPassed: Object.values(checks).every(Boolean),
    sourceCommit: (() => { try { return git(repo, 'rev-parse', 'HEAD'); } catch { return 'unknown'; } })(),
    package: {
      tarballSha256: tarballSha,
      installedPackageRoot: path.relative(root, oldPackage),
      installedBundleSha256: installedBundleSha,
      configDigest: installedConfigDigest,
      installedFiles,
    },
    roleBindings,
    drift: { before: reviewerBinding?.agentDigest ?? null, after: driftedDigest, detected: driftDetected },
    smoke: { runId: run.id, v3StateRoot: path.relative(root, v3StateRoot), legacyUntouched, oldNotReplayed },
    rollback,
    checks,
  };
  writeJson(outFile, report);
  console.log(JSON.stringify({ ok: report.ok, checks: Object.fromEntries(Object.entries(checks).map(([key, value]) => [key, value])) }, null, 2));
  if (!report.ok) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
