import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const evidence = path.resolve(process.env.H6_ROLLBACK_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-11-h6/h6-04'));
const work = `/tmp/h6-04-${process.pid}-${Date.now()}`;
const run = (cmd, args, cwdOrOptions = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...(typeof cwdOrOptions === 'string' ? { cwd: cwdOrOptions } : cwdOrOptions) });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hashFile = (file) => sha(readFileSync(file));
const packages = ['@jackice/pi-workflow', '@jackice/pi-subagents', '@jackice/pi-approval-gate', '@jackice/pi-session-todo'];
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const agentDir = path.join(work, 'agent'); const oldRoot = path.join(work, 'old'); const candidateRoot = path.join(work, 'candidate');
mkdirSync(path.join(agentDir, 'npm/node_modules/@jackice'), { recursive: true }); mkdirSync(oldRoot, { recursive: true }); mkdirSync(candidateRoot, { recursive: true });
for (const entry of execFileSync('ls', [path.join(production, 'npm/node_modules')], { encoding: 'utf8' }).trim().split('\n')) {
  const source = path.join(production, 'npm/node_modules', entry);
  if (entry === '@jackice') {
    for (const child of execFileSync('ls', [source], { encoding: 'utf8' }).trim().split('\n')) {
      if (packages.some((name) => name === `@jackice/${child}`)) continue;
      try { symlinkSync(path.join(source, child), path.join(agentDir, 'npm/node_modules/@jackice', child), 'dir'); } catch {}
    }
  } else { try { symlinkSync(source, path.join(agentDir, 'npm/node_modules', entry), 'dir'); } catch {} }
}
const productionSettings = readFileSync(path.join(production, 'settings.json'));
writeFileSync(path.join(agentDir, 'settings.json'), productionSettings);
for (const name of packages) {
  const source = path.join(production, 'npm/node_modules', name);
  const dest = path.join(agentDir, 'npm/node_modules', name);
  cpSync(source, dest, { recursive: true });
  cpSync(source, path.join(oldRoot, name), { recursive: true });
  if (existsSync(path.join(source, 'node_modules'))) { try { symlinkSync(path.join(source, 'node_modules'), path.join(dest, 'node_modules'), 'dir'); } catch {} }
}
const v2Source = path.join(production, 'workflows/v2/runs');
const v2Dest = path.join(agentDir, 'workflows/v2/runs');
mkdirSync(v2Dest, { recursive: true });
let copiedRun;
if (existsSync(v2Source)) {
  const first = execFileSync('find', [v2Source, '-mindepth', '1', '-maxdepth', '1', '-type', 'd'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)[0];
  if (first !== undefined) { copiedRun = path.basename(first); cpSync(first, path.join(v2Dest, copiedRun), { recursive: true }); }
}
mkdirSync(path.join(agentDir, 'worktrees/rollback-new'), { recursive: true });
writeFileSync(path.join(agentDir, 'worktrees/rollback-new/keep.txt'), 'new tree preserved\n');
const v2HashBefore = copiedRun === undefined ? undefined : hashFile(path.join(v2Dest, copiedRun, 'state.json'));
const newTreeHashBefore = hashFile(path.join(agentDir, 'worktrees/rollback-new/keep.txt'));
const candidateKeyByPackage = { '@jackice/pi-workflow': 'workflow', '@jackice/pi-subagents': 'subagents', '@jackice/pi-approval-gate': 'gate', '@jackice/pi-session-todo': 'todo' };
const sourceNodeModulesByPackage = { '@jackice/pi-workflow': path.join(repo, 'node_modules'), '@jackice/pi-subagents': '/Users/jackice/dev/src/github.com/jackice/pi-subagents/node_modules', '@jackice/pi-approval-gate': '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate/node_modules', '@jackice/pi-session-todo': '/Users/jackice/dev/src/github.com/jackice/pi-session-todo/node_modules' };
function pack(name) {
  const meta = candidateBundles.packages[candidateKeyByPackage[name]];
  if (meta === undefined) throw new Error(`CANDIDATE_PACKAGE_MISSING:${name}`);
  const packageDir = meta.packageDir;
  cpSync(packageDir, path.join(agentDir, 'npm/node_modules', name), { recursive: true, force: true });
  const nodeModules = sourceNodeModulesByPackage[name];
  if (existsSync(nodeModules)) { try { symlinkSync(nodeModules, path.join(agentDir, 'npm/node_modules', name, 'node_modules'), 'dir'); } catch {} }
  return { tarball: meta.tarball, sha256: meta.tarballSha, packageDir, version: JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')).version };
}
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ ...JSON.parse(productionSettings.toString('utf8')), candidateSettingsMarker: true }, null, 2));
const candidate = {
  workflow: pack('@jackice/pi-workflow', repo),
  subagents: pack('@jackice/pi-subagents', '/Users/jackice/dev/src/github.com/jackice/pi-subagents'),
  gate: pack('@jackice/pi-approval-gate', '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate', false),
  todo: pack('@jackice/pi-session-todo', '/Users/jackice/dev/src/github.com/jackice/pi-session-todo', false),
};
mkdirSync(path.join(work, 'inspect-agent'), { recursive: true });
function inspectBundle(bundlePath) {
  const script = `const { discoverAndLoadExtensions } = await import('/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js'); const result = await discoverAndLoadExtensions(['${bundlePath}'], '/tmp', '${path.join(work, 'inspect-agent')}'); const tools=result.extensions.flatMap(e=>[...(e.tools??new Map()).entries()]); const task=tools.find(([n])=>n==='task')?.[1]; const schema=task?.definition?.parameters??task?.definition?.schema??task?.parameters; console.log(JSON.stringify({errors:result.errors.length,warnings:result.warnings.length,properties:Object.keys(schema?.properties??{}).sort(),errorMessages:result.errors.map(e=>typeof e==='string'?e:(e?.message??JSON.stringify(e))),warningsMessages:result.warnings.map(e=>typeof e==='string'?e:(e?.message??JSON.stringify(e)))}));`;
  return JSON.parse(run('node', ['--input-type=module', '-e', script], repo));
}
const candidateInspect = inspectBundle(path.join(agentDir, 'npm/node_modules/@jackice/pi-subagents/bundle/index.js'));
// rollback
for (const name of packages) {
  rmSync(path.join(agentDir, 'npm/node_modules', name), { recursive: true, force: true });
  cpSync(path.join(oldRoot, name), path.join(agentDir, 'npm/node_modules', name), { recursive: true });
  const source = path.join(production, 'npm/node_modules', name);
  if (existsSync(path.join(source, 'node_modules'))) { try { symlinkSync(path.join(source, 'node_modules'), path.join(agentDir, 'npm/node_modules', name, 'node_modules'), 'dir'); } catch {} }
}
writeFileSync(path.join(agentDir, 'settings.json'), productionSettings);
const oldInspect = inspectBundle(path.join(agentDir, 'npm/node_modules/@jackice/pi-subagents/bundle/index.js'));
const v2HashAfter = copiedRun === undefined ? undefined : hashFile(path.join(v2Dest, copiedRun, 'state.json'));
const newTreeHashAfter = hashFile(path.join(agentDir, 'worktrees/rollback-new/keep.txt'));
const checks = {
  candidateHasNoLegacyFields: !candidateInspect.properties.includes('deliveryId') && !candidateInspect.properties.includes('nodeId'),
  candidateLoadsClean: candidateInspect.errors === 0 && candidateInspect.warnings === 0,
  oldHasLegacyFields: oldInspect.properties.includes('deliveryId') || oldInspect.properties.includes('nodeId'),
  oldLoadsClean: oldInspect.errors === 0 && oldInspect.warnings === 0,
  v2DataPreserved: v2HashBefore !== undefined && v2HashBefore === v2HashAfter,
  newTreePreserved: newTreeHashBefore === newTreeHashAfter,
  settingsRestored: hashFile(path.join(agentDir, 'settings.json')) === sha(productionSettings),
};
const result = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), production, candidate: Object.fromEntries(Object.entries(candidate).map(([name, value]) => [name, { version: value.version, sha256: value.sha256, tarball: path.basename(value.tarball) }])), candidateInspect, oldInspect, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
rmSync(work, { recursive: true, force: true });
if (!result.allPassed) process.exitCode = 1;
