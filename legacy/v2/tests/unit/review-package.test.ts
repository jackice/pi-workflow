import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildReviewPackage, ReviewPackageError, verifyReviewPackage } from '../../src/evidence/review-package.ts';

function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'review-pkg-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'h2@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'H2'], { cwd: dir });
  writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  return { dir, base };
}

test('[H2-04] review package binds diff, files, brief and checks with a verifiable digest', async () => {
  const { dir, base } = repo();
  const evidenceRoot = mkdtempSync(path.join(tmpdir(), 'review-evidence-'));
  try {
    writeFileSync(path.join(dir, 'a.ts'), 'export const a = 2;\n');
    writeFileSync(path.join(dir, 'b.ts'), 'export const b = 3;\n');
    const built = await buildReviewPackage({
      root: dir, evidenceRoot, runId: 'run-1', taskId: 'task-1', round: 1, baseOid: base,
      briefRef: 'brief.md', briefDigest: 'b'.repeat(64), acceptance: ['a is 2', 'b is 3'],
      checks: [{ id: 'c1', checkId: 'unit', exitCode: 0, stdoutHash: 's'.repeat(64), stderrHash: 'e'.repeat(64), cleanup: 'confirmed' }],
      scopePaths: ['a.ts', 'b.ts'],
    });
    assert.match(built.digest, /^[0-9a-f]{64}$/);
    const manifest = JSON.parse(readFileSync(path.join(built.dir, 'manifest.json'), 'utf8')) as { version: number; baseOid: string; files: Array<{ path: string; sha256: string }> };
    assert.equal(manifest.version, 1);
    assert.equal(manifest.baseOid, base);
    assert.deepEqual(manifest.files.map((file) => file.path), ['a.ts', 'b.ts']);
    assert.equal(readFileSync(path.join(built.dir, 'files/a.ts'), 'utf8'), 'export const a = 2;\n');
    assert.match(readFileSync(path.join(built.dir, 'diff.patch'), 'utf8'), /a = 2/);
    assert.equal((await verifyReviewPackage(built.dir, built.digest)).valid, true);
    writeFileSync(path.join(built.dir, 'files/a.ts'), 'tampered');
    assert.equal((await verifyReviewPackage(built.dir, built.digest)).valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(evidenceRoot, { recursive: true, force: true });
  }
});

test('[H2-04] review package rejects symlinks and scope escapes', async () => {
  const { dir, base } = repo();
  const evidenceRoot = mkdtempSync(path.join(tmpdir(), 'review-evidence-'));
  try {
    symlinkSync('/etc/hosts', path.join(dir, 'link.ts'));
    await assert.rejects(buildReviewPackage({
      root: dir, evidenceRoot, runId: 'run-1', round: 1, baseOid: base, briefRef: 'b', briefDigest: 'b'.repeat(64),
      acceptance: [], checks: [], scopePaths: ['link.ts'],
    }), (error: unknown) => error instanceof ReviewPackageError);
    writeFileSync(path.join(dir, 'outside.ts'), 'x');
    await assert.rejects(buildReviewPackage({
      root: dir, evidenceRoot, runId: 'run-1', round: 1, baseOid: base, briefRef: 'b', briefDigest: 'b'.repeat(64),
      acceptance: [], checks: [], scopePaths: ['a.ts'],
    }), (error: unknown) => error instanceof ReviewPackageError && error.code === 'SCOPE_VIOLATION');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(evidenceRoot, { recursive: true, force: true });
  }
});
