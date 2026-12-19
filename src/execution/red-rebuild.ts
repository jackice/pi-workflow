import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import type { CheckDefinition } from '../evidence/check.ts';

export interface FileSnapshot {
  readonly path: string;
  readonly content: string;
}

export interface RedRebuildResult {
  readonly red: CheckRunEvidence;
  readonly tempWorktree: string;
  readonly cleanup: 'confirmed' | 'unknown';
  readonly currentTreeDigest: string;
  readonly currentTreeUnchanged: boolean;
}

export class RedRebuildError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RedRebuildError';
    this.code = code;
  }
}

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function treeDigest(root: string): string {
  const status = execFileSync('git', ['-C', root, 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { encoding: 'utf8' });
  const diff = execFileSync('git', ['-C', root, 'diff', '--binary', 'HEAD', '--'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return sha(`${status}\n${diff}`);
}

function assertSafe(relative: string): void {
  if (relative.length === 0 || relative.includes('\0') || path.isAbsolute(relative) || relative.split(/[\\/]/u).includes('..')) {
    throw new RedRebuildError('UNSAFE_PATH', `rebuild path must be relative without ..: ${JSON.stringify(relative)}`);
  }
}

/**
 * 在独立临时 worktree 恢复 base + 前置 Task 产物 + 新测试，重建真实 Red。
 * 当前交付树完全不变；临时树只用于有界检查。
 */
export async function rebuildPredecessorRed(input: {
  repoRoot: string;
  baseOid: string;
  tempWorktree: string;
  productionFiles: readonly FileSnapshot[];
  testFiles: readonly FileSnapshot[];
  check: CheckDefinition;
  checkRunner?: (definition: CheckDefinition, root: string) => Promise<CheckRunEvidence>;
}): Promise<RedRebuildResult> {
  if (existsSync(input.tempWorktree)) throw new RedRebuildError('TEMP_EXISTS', `temp worktree already exists: ${input.tempWorktree}`);
  for (const file of [...input.productionFiles, ...input.testFiles]) assertSafe(file.path);
  const before = treeDigest(input.repoRoot);
  let added = false;
  let cleanup: 'confirmed' | 'unknown' = 'unknown';
  let built: Omit<RedRebuildResult, 'cleanup'> | undefined;
  try {
    execFileSync('git', ['-C', input.repoRoot, 'worktree', 'add', '--detach', input.tempWorktree, input.baseOid], { encoding: 'utf8' });
    added = true;
    for (const file of [...input.productionFiles, ...input.testFiles]) {
      const target = path.join(input.tempWorktree, file.path);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    const red = input.checkRunner === undefined
      ? await runCheck({ definition: input.check, root: input.tempWorktree })
      : await input.checkRunner(input.check, input.tempWorktree);
    const after = treeDigest(input.repoRoot);
    if (before !== after) throw new RedRebuildError('CURRENT_TREE_CHANGED', 'current delivery tree changed during rebuild');
    if (red.cleanup !== 'confirmed') throw new RedRebuildError('RED_CLEANUP_UNKNOWN', 'rebuilt Red cleanup is unknown');
    built = { red, tempWorktree: input.tempWorktree, currentTreeDigest: before, currentTreeUnchanged: true };
  } finally {
    if (added) {
      try {
        execFileSync('git', ['-C', input.repoRoot, 'worktree', 'remove', '--force', input.tempWorktree], { encoding: 'utf8', stdio: 'ignore' });
        cleanup = 'confirmed';
      } catch {
        cleanup = 'unknown';
        rmSync(input.tempWorktree, { recursive: true, force: true });
        try { execFileSync('git', ['-C', input.repoRoot, 'worktree', 'prune'], { stdio: 'ignore' }); } catch { /* keep unknown */ }
      }
    }
  }
  if (built === undefined) throw new RedRebuildError('REBUILD_RESULT_MISSING', 'rebuild produced no result');
  return { ...built, cleanup };
}

export function readSnapshotFile(root: string, relative: string): FileSnapshot {
  assertSafe(relative);
  return { path: relative, content: readFileSync(path.join(root, relative), 'utf8') };
}


/** Serial SDD 端口适配：每次重建使用 agentDir 下的独立临时路径。 */
export function createRedRebuildPort(input: { agentDir: string; checkRunner?: (definition: CheckDefinition, root: string) => Promise<CheckRunEvidence> }) {
  return async (request: {
    repoRoot: string;
    baseOid: string;
    productionFiles: readonly FileSnapshot[];
    testFiles: readonly FileSnapshot[];
    check: CheckDefinition;
  }): Promise<{ exitCode: number | null; cleanup: 'confirmed' | 'unknown'; currentTreeUnchanged: boolean; stderr: string; evidence: CheckRunEvidence }> => {
    const temp = path.join(input.agentDir, 'red-rebuild', randomUUID());
    const result = await rebuildPredecessorRed({
      repoRoot: request.repoRoot,
      baseOid: request.baseOid,
      tempWorktree: temp,
      productionFiles: request.productionFiles,
      testFiles: request.testFiles,
      check: request.check,
      ...(input.checkRunner === undefined ? {} : { checkRunner: input.checkRunner }),
    });
    return { exitCode: result.red.exitCode, cleanup: result.cleanup, currentTreeUnchanged: result.currentTreeUnchanged, stderr: result.red.stderr, evidence: result.red };
  };
}
