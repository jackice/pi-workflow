import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContextSummary, displayWidth, projectRun, ProjectionState, renderProjectionLines, wrapLine } from '../../src/workflow/projection.ts';
import type { ManagedRun } from '../../src/workflow/engine.ts';

function runFixture(): ManagedRun {
  return {
    version: 3, id: 'run-1', sessionId: 's1', workflowId: 'feature', definitionDigest: '0'.repeat(64),
    variant: 'complex', risk: 'complex', strategy: 'serial-sdd', delivery: 'code', target: 'project-file', goal: 'go',
    root: '/tmp/p', originRoot: '/tmp/p', allowedPaths: [], stages: [{ id: 'approve-spec', kind: 'approval', target: 'spec' }] as ManagedRun['stages'],
    checks: {}, base: { head: null, digest: '0'.repeat(64), statusZ: '', changedPaths: [] },
    status: 'running', cursor: { stageId: 'approve-spec', step: 'await-approval', round: 1, taskIndex: 2 },
    artifacts: [{ id: 'spec', type: 'spec', digest: 'a'.repeat(64), content: {}, stageId: 'spec' }],
    checkRecords: [], reviews: [], rejectedReviewAttempts: [], approvals: [], taskBindings: [], repairs: 0, maxRepairs: 3, delegations: 0, maxDelegations: 16, maxParallel: 4,
    createdAt: 1, updatedAt: 2,
  };
}

test('[T14/UI] projection is read-only, shape-stable, ignores stale generations and has no idle work', () => {
  const run = runFixture();
  const projection = projectRun(run, 3);
  assert.equal(projection.version, 2);
  assert.equal(projection.runId, 'run-1');
  assert.equal(projection.stageId, 'approve-spec');
  assert.equal(projection.approval?.target, 'spec');
  assert.equal(projection.approval?.digest, 'a'.repeat(64));
  const state = new ProjectionState();
  assert.equal(state.apply(projection, 2), true);
  const newer = { ...projection, revision: 4, status: 'completed' };
  assert.equal(state.apply(newer, 2), true);
  assert.equal(state.apply({ ...projection, revision: 5 }, 1), false);
  assert.equal(state.snapshot()?.revision, 4);
  assert.equal(state.apply({ ...projection, revision: 1 }, 2), false);
  assert.deepEqual(renderProjectionLines(undefined, 40), []);
});

test('[T14/UI] width-safe renderer covers 40/64/80/120/240 with CJK/emoji and no ANSI colors', () => {
  const run = runFixture();
  const withGoal: ManagedRun = { ...run, goal: '中文目标 🚀 emoji width check' };
  const projection = projectRun({ ...withGoal, cursor: { ...withGoal.cursor, stageId: '中文阶段🚀' } }, 0);
  for (const width of [40, 64, 80, 120, 240]) {
    const lines = renderProjectionLines(projection, width);
    assert.ok(lines.length > 0);
    for (const line of lines) {
      assert.ok(displayWidth(line) <= width, `${displayWidth(line)} <= ${width}: ${line}`);
      assert.equal(/\u001b\[/u.test(line), false, 'no hardcoded ANSI');
    }
  }
  const wrapped = wrapLine('中文ab🚀cd'.repeat(20), 12);
  assert.ok(wrapped.every((line) => displayWidth(line) <= 12));
});

test('[T14/UI] projection includes goal/tasks/gate fields and context summary is byte bounded', () => {
  const run = runFixture();
  const projection = projectRun(run, 2, { selection: 'auto', executionConstraint: 'default', definitionSource: 'feature' });
  assert.equal(projection.goal, 'go');
  assert.equal(projection.selection, 'auto');
  assert.equal(projection.executionConstraint, 'default');
  assert.equal(projection.definitionSource, 'feature');
  assert.equal(projection.gate, 'approval:approve-spec');
  assert.deepEqual(projection.tasks, { completed: 0, current: 2 });
  const summary = buildContextSummary(run, 64, 40);
  assert.ok(summary.bytes <= 64);
  assert.ok(summary.lines.every((line) => displayWidth(line) <= 40));
});

test('[H5/Q14] context summary re-injects bounded goal, acceptance, evidence and pending findings', () => {
  const run = {
    ...runFixture(),
    goal: 'compaction goal',
    artifacts: [{ id: 'requirements', type: 'requirements', digest: 'b'.repeat(64), content: { goal: 'compaction goal', acceptance: ['A1', 'A2'] }, stageId: 'discover' }],
    checkRecords: [{ id: 'c1', checkId: 'unit', phase: 'red', stageId: 'implement', evidence: { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 1, stderr: '' }, passed: true }],
    reviews: [{ id: 'r1', stageId: 'final-review', target: 'changeset', attempt: { runId: 'rv', attemptId: 'a1' }, fresh: true, packageDigest: 'd'.repeat(64), report: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [{ id: 'f1', severity: 'high', message: 'needs fix', evidenceRefs: ['x'] }], coverage: ['x'], reviewedPackageDigest: 'd'.repeat(64) } }],
  } as unknown as ManagedRun;
  const summary = buildContextSummary(run, 8192, 200);
  assert.match(summary.text, /goal=compaction goal/u);
  assert.match(summary.text, /acceptance=A1,A2/u);
  assert.match(summary.text, /evidence=red:unit:pass/u);
  assert.match(summary.text, /findings=f1:high:needs fix/u);

  const longGoalRun = { ...run, goal: 'very long goal '.repeat(300) } as unknown as ManagedRun;
  const longSummary = buildContextSummary(longGoalRun, 4096, 120);
  assert.ok(longSummary.bytes <= 4096);
  assert.match(longSummary.text, /acceptance=A1,A2/u);
  assert.match(longSummary.text, /evidence=red:unit:pass/u);
  assert.match(longSummary.text, /findings=f1:high:needs fix/u);
  assert.equal(longSummary.text.includes('very long goal '.repeat(30)), false);
});
