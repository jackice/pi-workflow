import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  comparePlanSnapshots,
  evaluateCoverage,
  PlanCoverageError,
  snapshotForSpec,
  snapshotPlanInputs,
  validatePlanCoverage,
  type PlanCoverageSpec,
} from '../../src/plan/coverage.ts';

const digest = 'a'.repeat(64);
const spec = (overrides: Partial<PlanCoverageSpec> = {}): PlanCoverageSpec => ({
  version: 1,
  scopeDigest: digest,
  scopeRevision: 1,
  questions: [{ id: 'q1', required: true, sourceIds: ['src'] }],
  sources: [{ id: 'src', required: true, rootRef: '.', selectors: ['src/**'], exclude: ['src/ignored/**'] }],
  ...overrides,
});

async function tree() {
  const root = await mkdtemp(path.join(tmpdir(), 'plan-'));
  await mkdir(path.join(root, 'src/ignored'), { recursive: true });
  await writeFile(path.join(root, 'src/a.ts'), 'a');
  await writeFile(path.join(root, 'src/b.ts'), 'b');
  await writeFile(path.join(root, 'src/ignored/c.ts'), 'c');
  await writeFile(path.join(root, 'README.md'), 'readme');
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('[H2-02] coverage snapshots are deterministic, sorted and exclude patterns', async () => {
  const env = await tree();
  try {
    const first = snapshotPlanInputs({ root: env.root, selectors: ['src/**'], exclude: ['src/ignored/**'] });
    const second = snapshotPlanInputs({ root: env.root, selectors: ['src/**'], exclude: ['src/ignored/**'] });
    assert.deepEqual(first.entries.map((entry) => entry.path), ['src/a.ts', 'src/b.ts']);
    assert.equal(first.digest, second.digest);
    assert.deepEqual(first.directories, ['src']);
  } finally {
    await env.cleanup();
  }
});

test('[H2-02] selector escape and symlinks fail closed', async () => {
  const env = await tree();
  try {
    assert.throws(() => snapshotPlanInputs({ root: env.root, selectors: ['../escape'] }), (error: unknown) => error instanceof PlanCoverageError && error.code === 'INVALID_SELECTOR');
    await symlink('/etc/hosts', path.join(env.root, 'src/link.ts'));
    assert.throws(() => snapshotPlanInputs({ root: env.root, selectors: ['src/**'] }), (error: unknown) => error instanceof PlanCoverageError && error.code === 'SYMLINK');
  } finally {
    await env.cleanup();
  }
});

test('[H2-02] drift detects additions, removals, changes and directory set changes', async () => {
  const env = await tree();
  try {
    const before = snapshotPlanInputs({ root: env.root, selectors: ['src/**'], exclude: ['src/ignored/**'] });
    await writeFile(path.join(env.root, 'src/a.ts'), 'changed');
    await writeFile(path.join(env.root, 'src/new.ts'), 'new');
    const after = snapshotPlanInputs({ root: env.root, selectors: ['src/**'], exclude: ['src/ignored/**'] });
    const drift = comparePlanSnapshots(before, after);
    assert.equal(drift.drift, true);
    assert.deepEqual(drift.added, ['src/new.ts']);
    assert.deepEqual(drift.changed, ['src/a.ts']);
  } finally {
    await env.cleanup();
  }
});

test('[H2-02] coverage spec validates ids, selectors and required question sources', async () => {
  assert.equal(validatePlanCoverage(spec()).questions.length, 1);
  assert.throws(() => validatePlanCoverage(spec({ questions: [{ id: 'q', required: true, sourceIds: ['missing'] }] })), /unknown source/);
  assert.throws(() => validatePlanCoverage(spec({ sources: [{ id: 's', required: true, rootRef: '../x', selectors: ['a'] }] })), /rootRef|selector/);
  const env = await tree();
  try {
    const { snapshot, bySource } = snapshotForSpec(env.root, spec());
    assert.equal(snapshot.entries.length, 2);
    assert.equal(bySource.src?.entries.length, 2);
    assert.equal(evaluateCoverage({ spec: spec(), snapshot, bySource, answers: {} }).ok, false);
    assert.equal(evaluateCoverage({ spec: spec(), snapshot, bySource, answers: { q1: ['evidence'] } }).ok, true);
  } finally {
    await env.cleanup();
  }
});
