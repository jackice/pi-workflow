import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { atomicWriteFile, ensurePrivateDir } from '../storage/atomic.ts';

export interface MigrationCandidate {
  readonly id: string;
  readonly kind: 'local-package' | 'extension' | 'legacy-artifact' | 'legacy-state';
  readonly path: string;
  readonly reason: string;
  readonly bytes: number;
}

export interface MigrationInventory {
  readonly version: 1;
  readonly schema: 'migration-inventory@1';
  readonly generatedAt: number;
  readonly agentDir: string;
  readonly settings: { readonly packages: readonly string[]; readonly installed: readonly { name: string; version: string; path: string }[] };
  readonly extensions: readonly string[];
  readonly agents: readonly string[];
  readonly skills: readonly string[];
  readonly runtime: { readonly admissions: number; readonly capacitySlots: number; readonly operationFiles: number; readonly controlFiles: number; readonly workflowRuns: number; readonly worktrees: number };
  readonly git: { readonly head: string; readonly dirty: boolean; readonly worktrees: number };
  readonly candidates: readonly MigrationCandidate[];
  readonly blockers: readonly string[];
}

function listDir(dir: string, predicate: (name: string) => boolean = () => true): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => !entry.isSymbolicLink() && predicate(entry.name)).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

function countFiles(dir: string, depth = 0): number {
  if (!existsSync(dir) || depth > 6) return 0;
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) count += countFiles(path.join(dir, entry.name), depth + 1);
    else if (entry.isFile()) count += 1;
  }
  return count;
}

function hashPath(file: string): string {
  const hash = createHash('sha256');
  const walk = (current: string, relative: string): void => {
    const stat = lstatSync(current);
    if (stat.isFile()) {
      hash.update(`F:${relative}\0`);
      hash.update(readFileSync(current));
      return;
    }
    if (stat.isDirectory()) {
      hash.update(`D:${relative}\0`);
      for (const name of readdirSync(current).sort()) walk(path.join(current, name), `${relative}/${name}`);
    }
  };
  walk(file, '');
  return hash.digest('hex');
}

function sizeOf(file: string): number {
  try {
    const stat = lstatSync(file);
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory()) return 0;
    let total = 0;
    for (const name of readdirSync(file)) total += sizeOf(path.join(file, name));
    return total;
  } catch {
    return 0;
  }
}

function git(dir: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/** 只读迁移盘点：不移动、不删除、不双写。 */
export function inventoryAgentDir(agentDir: string, now = Date.now(), projectDir?: string): MigrationInventory {
  const settingsPath = path.join(agentDir, 'settings.json');
  const packages = existsSync(settingsPath) ? ((JSON.parse(readFileSync(settingsPath, 'utf8')) as { packages?: string[] }).packages ?? []) : [];
  const installed: Array<{ name: string; version: string; path: string }> = [];
  for (const source of packages) {
    if (!source.startsWith('npm:')) continue;
    const name = source.slice(4);
    const dir = path.join(agentDir, 'npm', 'node_modules', name);
    if (!existsSync(path.join(dir, 'package.json'))) continue;
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version?: string };
    installed.push({ name, version: pkg.version ?? 'unknown', path: dir });
  }
  const extensions = listDir(path.join(agentDir, 'extensions'), (name) => !name.startsWith('.'));
  const agents = listDir(path.join(agentDir, 'agents'), (name) => name.endsWith('.md'));
  const skills = listDir(path.join(agentDir, 'skills'));
  const runtimeRoot = path.join(agentDir, 'subagents', 'runtime');
  const runtime = {
    admissions: countFiles(path.join(runtimeRoot, 'admissions')),
    capacitySlots: countFiles(path.join(runtimeRoot, 'capacity')),
    operationFiles: countFiles(path.join(agentDir, 'subagents', 'runtime-v2', 'operations')),
    controlFiles: countFiles(path.join(agentDir, 'subagents', 'runtime-v2', 'control')),
    workflowRuns: countFiles(path.join(agentDir, 'workflows', 'v2', 'runs'), 2),
    worktrees: countFiles(path.join(agentDir, 'subagents', 'worktrees'), 1),
  };
  const dotfilesRepo = path.dirname(path.dirname(agentDir));
  const head = git(dotfilesRepo, ['rev-parse', 'HEAD']);
  const dirty = git(dotfilesRepo, ['status', '--porcelain=v1']).length > 0;
  const worktreeList = git(dotfilesRepo, ['worktree', 'list', '--porcelain']);
  const candidates: MigrationCandidate[] = [];
  for (const name of listDir(path.join(agentDir, 'packages'))) {
    const candidatePath = path.join(agentDir, 'packages', name);
    candidates.push({ id: `local-package:${name}`, kind: 'local-package', path: candidatePath, reason: 'local package superseded by npm package/new runtime', bytes: sizeOf(candidatePath) });
  }
  for (const name of ['review.ts', 'todos.ts']) {
    const candidatePath = path.join(agentDir, 'extensions', name);
    if (existsSync(candidatePath)) candidates.push({ id: `extension:${name}`, kind: 'extension', path: candidatePath, reason: 'legacy review/todo entry superseded by workflow v2', bytes: sizeOf(candidatePath) });
  }
  for (const name of ['spec-reviewer.md', 'quality-reviewer.md']) {
    const candidatePath = path.join(agentDir, 'agents', name);
    if (existsSync(candidatePath)) candidates.push({ id: `agent:${name}`, kind: 'legacy-artifact', path: candidatePath, reason: 'workflow v2 uses fresh reviewer packages', bytes: sizeOf(candidatePath) });
  }
  if (projectDir !== undefined) {
    const legacyState = path.join(projectDir, '.pi', 'sdd');
    if (existsSync(legacyState)) candidates.push({ id: 'legacy-state:.pi/sdd', kind: 'legacy-state', path: legacyState, reason: 'old SDD delivery state; workflow v2 is authoritative', bytes: sizeOf(legacyState) });
  }
  const blockers: string[] = [];
  if (runtime.admissions > 0 || runtime.capacitySlots > 0) blockers.push('RUNTIME_STATE_PRESENT');
  if (runtime.workflowRuns > 0) blockers.push('WORKFLOW_RUNS_PRESENT');
  if (runtime.controlFiles > 0 || runtime.operationFiles > 0) blockers.push('RUNTIME_V2_STATE_PRESENT');
  if (dirty) blockers.push('DOTFILES_DIRTY');
  return {
    version: 1, schema: 'migration-inventory@1', generatedAt: now, agentDir,
    settings: { packages, installed }, extensions, agents, skills, runtime,
    git: { head, dirty, worktrees: worktreeList.split('\n').filter((line) => line.startsWith('worktree ')).length },
    candidates, blockers,
  };
}

export interface ArchiveResult {
  readonly backupDir: string;
  readonly archived: readonly { readonly id: string; readonly from: string; readonly to: string; readonly bytes: number }[];
  readonly manifest: string;
}

function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** 显式归档：只移动指定候选；不自动清理，不删除未选择项。 */
export function archiveCandidates(input: { inventory: MigrationInventory; ids: readonly string[]; backupDir: string }): ArchiveResult {
  if (input.ids.length === 0) throw new Error('ARCHIVE_IDS_REQUIRED');
  if (inside(input.inventory.agentDir, input.backupDir)) throw new Error('BACKUP_DIR_INSIDE_AGENT_DIR');
  const selected = input.ids.map((id) => {
    const candidate = input.inventory.candidates.find((item) => item.id === id);
    if (candidate === undefined) throw new Error(`UNKNOWN_CANDIDATE:${id}`);
    return candidate;
  });
  ensurePrivateDir(input.backupDir);
  const manifest = path.join(input.backupDir, 'archive.json');
  const existingArchive = existsSync(manifest)
    ? (JSON.parse(readFileSync(manifest, 'utf8')) as { archived?: Array<{ id: string; from: string; to: string; bytes: number; digest?: string }> })
    : { archived: [] };
  const archived: Array<{ id: string; from: string; to: string; bytes: number; digest?: string }> = [...(existingArchive.archived ?? [])];
  for (const candidate of selected) {
    if (!existsSync(candidate.path)) throw new Error(`CANDIDATE_MISSING:${candidate.id}`);
    const to = path.join(input.backupDir, candidate.id.replace(/[^A-Za-z0-9._-]+/gu, '_'));
    const sourceDigest = hashPath(candidate.path);
    cpSync(candidate.path, to, { recursive: true, preserveTimestamps: true });
    const copiedDigest = hashPath(to);
    if (copiedDigest !== sourceDigest) throw new Error(`ARCHIVE_COPY_MISMATCH:${candidate.id}`);
    atomicWriteFile(`${to}.manifest.json`, `${JSON.stringify({ version: 1, id: candidate.id, from: candidate.path, digest: sourceDigest, archivedAt: Date.now() }, null, 2)}\n`);
    const entry = { id: candidate.id, from: candidate.path, to, bytes: candidate.bytes, digest: sourceDigest };
    const position = archived.findIndex((item) => item.id === candidate.id);
    if (position >= 0) archived[position] = entry; else archived.push(entry);
    // 索引先于删除落盘：崩溃后最多是备份+原文件并存，restore 会拒绝覆盖。
    atomicWriteFile(manifest, `${JSON.stringify({ version: 1, archived, createdAt: Date.now() }, null, 2)}\n`);
    rmSync(candidate.path, { recursive: true, force: true });
  }
  return { backupDir: input.backupDir, archived: archived.map(({ id, from, to, bytes }) => ({ id, from, to, bytes })), manifest };
}

export function restoreArchive(input: { backupDir: string; id: string }): { id: string; restoredTo: string } {
  const record = JSON.parse(readFileSync(input.backupDir + '/archive.json', 'utf8')) as { archived: Array<{ id: string; from: string; to: string }> };
  const item = record.archived.find((entry) => entry.id === input.id) as (typeof record.archived)[number] & { digest?: string } | undefined;
  if (item === undefined) throw new Error(`ARCHIVE_NOT_FOUND:${input.id}`);
  if (item.digest !== undefined && hashPath(item.to) !== item.digest) throw new Error(`ARCHIVE_CORRUPT:${input.id}`);
  if (existsSync(item.from)) throw new Error(`RESTORE_TARGET_EXISTS:${item.from}`);
  mkdirSync(path.dirname(item.from), { recursive: true });
  cpSync(item.to, item.from, { recursive: true, preserveTimestamps: true });
  return { id: item.id, restoredTo: item.from };
}
