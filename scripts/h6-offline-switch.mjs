#!/usr/bin/env node
// H6-03 生产换包/离线窗口演练：只操作隔离 agentDir，绝不修改源生产目录。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
if (!args.includes('--offline-confirm')) {
  console.error('OFFLINE_CONFIRM_REQUIRED: pass --offline-confirm; this rehearsal is isolated and never mutates the source');
  process.exit(3);
}
const source = path.resolve(value('--source-agent-dir') ?? path.join(process.env.HOME ?? '', '.pi', 'agent'));
const work = value('--work-dir') ?? mkdtempSync(path.join(tmpdir(), 'h6-switch-'));
const startedAt = Date.now();
if (!existsSync(path.join(source, 'settings.json'))) {
  console.error(`source agentDir has no settings.json: ${source}`);
  process.exit(2);
}
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sourceSettings = readFileSync(path.join(source, 'settings.json'), 'utf8');
const sourceSettingsHash = sha(sourceSettings);

function packageInventory(agentDir) {
  const settings = JSON.parse(readFileSync(path.join(agentDir, 'settings.json'), 'utf8'));
  return (settings.packages ?? []).filter((entry) => entry.startsWith('npm:')).map((entry) => {
    const name = entry.slice(4);
    const file = path.join(agentDir, 'npm', 'node_modules', name, 'package.json');
    if (!existsSync(file)) return { name, version: null };
    return { name, version: JSON.parse(readFileSync(file, 'utf8')).version ?? null };
  });
}

function linkPackages(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const sourcePath = path.join(from, entry.name);
    if (entry.name.startsWith('@')) {
      mkdirSync(path.join(to, entry.name), { recursive: true });
      for (const child of readdirSync(sourcePath, { withFileTypes: true })) {
        if (child.isDirectory()) symlinkSync(path.join(sourcePath, child.name), path.join(to, entry.name, child.name));
      }
    } else {
      symlinkSync(sourcePath, path.join(to, entry.name));
    }
  }
}

function resolveEntries(agentDir) {
  const settings = JSON.parse(readFileSync(path.join(agentDir, 'settings.json'), 'utf8'));
  const entries = [];
  for (const source of settings.packages ?? []) {
    if (!source.startsWith('npm:')) continue;
    const dir = path.join(agentDir, 'npm', 'node_modules', source.slice(4));
    if (!existsSync(path.join(dir, 'package.json'))) continue;
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    for (const entry of pkg.pi?.extensions ?? []) entries.push(path.join(dir, entry));
  }
  return entries;
}

async function load(entries, agentDir) {
  const piEntry = path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'index.js');
  const { discoverAndLoadExtensions } = await import(pathToFileURL(piEntry).href);
  return discoverAndLoadExtensions(entries, process.cwd(), agentDir);
}

const before = packageInventory(source);
const agent = path.join(work, 'agent');
mkdirSync(agent, { recursive: true });
cpSync(path.join(source, 'settings.json'), path.join(agent, 'settings.json'));
const isolatedSettings = JSON.parse(readFileSync(path.join(agent, 'settings.json'), 'utf8'));
const baselineSettings = JSON.stringify(isolatedSettings, null, 2);
mkdirSync(path.join(agent, 'npm', 'node_modules'), { recursive: true });
linkPackages(path.join(source, 'npm', 'node_modules'), path.join(agent, 'npm', 'node_modules'));

// Build + pack candidate workflow package (local only).
execFileSync('bun', ['run', 'build'], { cwd: process.cwd(), stdio: 'ignore' });
const packDir = path.join(work, 'pack');
mkdirSync(packDir, { recursive: true });
const packed = execFileSync('npm', ['pack', '--pack-destination', packDir, '--silent'], { cwd: process.cwd(), encoding: 'utf8' }).trim().split('\n').at(-1);
const tarball = path.join(packDir, packed);
execFileSync('tar', ['-xzf', tarball, '-C', packDir]);
cpSync(path.join(packDir, 'package'), path.join(agent, 'npm', 'node_modules', 'pi-workflow'), { recursive: true });
isolatedSettings.packages = [...(isolatedSettings.packages ?? []), 'npm:pi-workflow'];
writeFileSync(path.join(agent, 'settings.json'), `${JSON.stringify(isolatedSettings, null, 2)}\n`);

const entries = resolveEntries(agent);
const smoke = await load(entries, agent);
const tools = smoke.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).keys()]);
const commands = smoke.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]);
const afterSourceSettings = readFileSync(path.join(source, 'settings.json'), 'utf8');
const sourceUnchanged = sha(afterSourceSettings) === sourceSettingsHash;

// Rollback rehearsal: remove candidate and load the old package set again.
rmSync(path.join(agent, 'npm', 'node_modules', 'pi-workflow'), { recursive: true, force: true });
writeFileSync(path.join(agent, 'settings.json'), baselineSettings);
const rolledBack = await load(resolveEntries(agent), agent);
const rollbackTools = rolledBack.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).keys()]);
const rollbackCommands = rolledBack.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]);
const rollbackClean = !rollbackTools.includes('workflow') && !rollbackCommands.includes('h2-e2e') && rolledBack.errors.length === 0;

const report = {
  version: 1,
  schema: 'h6-offline-switch@1',
  mode: 'isolated-rehearsal',
  sourceAgentDir: source,
  workDir: work,
  offlineConfirmed: true,
  networkUsed: false,
  sourceSettingsUnchanged: sourceUnchanged,
  packagesBefore: before,
  candidate: { name: 'pi-workflow', tarball: path.basename(tarball), packageDir: path.join(agent, 'npm', 'node_modules', 'pi-workflow') },
  smoke: { errors: smoke.errors, warnings: smoke.warnings, workflowTool: tools.includes('workflow'), workflowCommand: commands.includes('workflow'), h2e2e: commands.includes('h2-e2e'), tools: tools.length, commands: commands.length },
  rollback: { errors: rolledBack.errors, warnings: rolledBack.warnings, workflowAbsent: !rollbackTools.includes('workflow'), h2e2eAbsent: !rollbackCommands.includes('h2-e2e'), clean: rollbackClean },
  durationMs: Date.now() - startedAt,
};
const ok = sourceUnchanged && smoke.errors.length === 0 && smoke.warnings.length === 0 && tools.includes('workflow') && commands.includes('workflow') && rollbackClean;
report.ok = ok;
console.log(JSON.stringify(report, null, 2));
process.exit(ok ? 0 : 1);
