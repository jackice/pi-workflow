import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ManagedRun, type ReviewerPort } from '../../src/workflow/engine.ts';
import { analyzeRevision } from '../../src/workflow/revision.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';
import { makeTestHost } from '../e2e/host-helpers.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function passReviewer(): ReviewerPort {
  let calls = 0;
  return {
    async review(input) {
      calls += 1;
      return {
        raw: {
          version: 1,
          verdict: 'pass',
          dimensions: { spec: 'pass', quality: 'pass' },
          summary: 'ok',
          findings: [],
          coverage: [input.target.split('@')[0] ?? input.target, ...input.changedPaths],
          reviewedPackageDigest: input.packageDigest,
        },
        attempt: { runId: 'h6-review', attemptId: `r-${calls}` },
        fresh: true,
      };
    },
  };
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h6-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'h6@example.test');
  git('config', 'user.name', 'H6');
  writeFileSync(path.join(project, 'README.md'), 'h6 fixture\n');
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  return { root, project, agentDir };
}

test('[H6-1] analyzeRevision conservatively reuses unchanged snapshots and invalidates changed scope/target/risk/definition/goal', () => {
  const base = { goal: 'write article', target: 'response', allowedPaths: ['docs/**'], risk: 'simple', definitionDigest: 'd'.repeat(64) };
  const artifacts = [
    { id: 'req', type: 'requirements', epoch: 1 },
    { id: 'draft', type: 'document', epoch: 1, inputDigests: { req: 'a'.repeat(64) } },
    { id: 'report', type: 'report', epoch: 1 },
  ];
  const unchanged = analyzeRevision({ old: base, next: {}, artifacts });
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.requiresG0, false);
  assert.equal(unchanged.reuseIds.length, 3);
  assert.equal(unchanged.checksDecision, 'reuse');

  for (const next of [
    { target: 'project-file' },
    { allowedPaths: ['docs/**', 'src/**'] },
    { risk: 'complex' },
    { definitionDigest: 'e'.repeat(64) },
  ]) {
    const impact = analyzeRevision({ old: base, next, artifacts });
    assert.equal(impact.changed, true);
    assert.equal(impact.requiresG0, true);
    assert.equal(impact.approvalsDecision, 'invalidated');
    assert.equal(impact.reviewsDecision, 'invalidated');
    assert.equal(impact.invalidatedIds.length, 3);
    assert.equal(impact.reuseIds.length, 0);
  }

  const goalOnly = analyzeRevision({ old: base, next: { goal: 'rewrite article' }, artifacts });
  assert.equal(goalOnly.changed, true);
  assert.equal(goalOnly.requiresG0, false);
  assert.deepEqual([...goalOnly.invalidatedIds].sort(), ['report', 'req']);
  assert.deepEqual(goalOnly.replayRequiredIds, ['draft']);
  assert.equal(goalOnly.checksDecision, 'replayRequired');
});

test('[H6-1/H6-2] engine revision advances epoch/revision, records impact, reapplies target/scope and treats repeated request as no-op', async () => {
  const f = fixture();
  try {
    const def = definitionOf('writing');
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'write article', loaded: { id: 'writing', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'response' });
    assert.equal(run.epoch, 1);
    assert.equal(run.revision, 1);
    const revised = await engine.reviseGoal(run, { goal: 'write html article to docs/article.html', target: 'project-file', allowedPaths: ['docs/**', 'assets/**'], reason: 'user_revision' });
    assert.equal(revised.run.epoch, 2);
    assert.equal(revised.run.revision, 2);
    assert.equal(revised.run.goalRevision, 2);
    assert.equal(revised.run.target, 'project-file');
    assert.deepEqual(revised.run.allowedPaths, ['docs/**', 'assets/**']);
    assert.deepEqual(revised.run.requestedPaths, ['docs/article.html']);
    assert.equal(revised.action, 'awaiting-submit', revised.reason);
    assert.equal(revised.run.revisions?.length, 1);
    assert.equal(revised.run.revisions?.[0]?.decision.changes.target, true);
    assert.equal(revised.run.revisions?.[0]?.decision.changes.scope, true);
    assert.equal(revised.run.revisions?.[0]?.decision.requiresG0, true);
    assert.equal(revised.run.artifacts.length, 0);

    const noop = await engine.reviseGoal(revised.run, { goal: 'write html article to docs/article.html', target: 'project-file', allowedPaths: ['docs/**', 'assets/**'], reason: 'repeat' });
    assert.equal(noop.run.epoch, 2);
    assert.equal(noop.run.revision, 2);
    assert.equal(noop.run.revisions?.length, 1);
    assert.match(noop.prompt ?? '', /no revision changes/u);

    const next = await engine.reviseGoal(noop.run, { goal: 'write html article to docs/article.html', target: 'response', reason: 'switch_target' });
    assert.equal(next.run.epoch, 3);
    assert.equal(next.run.revision, 3);
    assert.equal(next.run.target, 'response');
    assert.deepEqual(next.run.requestedPaths, []);
    assert.equal(next.run.revisions?.length, 2);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H6-2] target revision rebuilds baseline and does not misreport pre-existing ignored files', async () => {
  const f = fixture();
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', f.project, ...args], { encoding: 'utf8' });
    writeFileSync(path.join(f.project, '.gitignore'), 'ignored.log\n');
    git('add', '.gitignore');
    git('commit', '-q', '-m', 'ignore');
    writeFileSync(path.join(f.project, 'ignored.log'), 'preexisting ignored content\n');
    const def = definitionOf('writing');
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const responseRun = engine.create({ sessionId: 's1', goal: 'write article', loaded: { id: 'writing', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'response' });
    const toFile = await engine.reviseGoal(responseRun, { goal: 'write html article to docs/article.html', target: 'project-file', allowedPaths: ['docs/**'], requestedPaths: ['docs/article.html'], reason: 'target' });
    assert.notEqual(toFile.action, 'blocked', toFile.run.blockReason);
    assert.equal(toFile.run.target, 'project-file');
    assert.deepEqual(toFile.run.requestedPaths, ['docs/article.html']);
    assert.equal(toFile.run.base.kind, 'git');

    const fileRun = engine.create({ sessionId: 's2', goal: 'write html article to docs/article.html', loaded: { id: 'writing', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'project-file', requestedPaths: ['docs/article.html'] });
    const toResponse = await engine.reviseGoal(fileRun, { goal: 'write article', target: 'response', reason: 'target' });
    assert.notEqual(toResponse.action, 'blocked', toResponse.run.blockReason);
    assert.equal(toResponse.run.target, 'response');
    assert.deepEqual(toResponse.run.requestedPaths, []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H6-1/A16] bidirectional goal revision reuses valid pre-review artifacts in new epoch', async () => {
  const f = fixture();
  try {
    const def = definitionOf('writing');
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer() });
    let run = engine.create({ sessionId: 's1', goal: 'write article A', loaded: { id: 'writing', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'response' });
    let result = await engine.advance(run);
    assert.equal(result.action, 'awaiting-submit');
    result = await engine.submit(result.run, { content: { body: 'research', coverage: [], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-submit');
    result = await engine.submit(result.run, { content: { body: 'outline', coverage: [], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-submit');
    result = await engine.submit(result.run, { content: { body: 'draft body', coverage: [], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-submit', result.run.blockReason);
    assert.ok(result.run.artifacts.some((artifact) => artifact.id === 'draft'));

    const away = await engine.reviseGoal(result.run, { goal: 'write article B', reason: 'change_topic' });
    assert.equal(away.run.epoch, 2);
    assert.equal(away.run.artifacts.length, 0);

    const back = await engine.reviseGoal(away.run, { goal: 'write article A', reason: 'revert_topic' });
    assert.equal(back.run.epoch, 3);
    assert.notEqual(back.action, 'blocked', back.run.blockReason);
    const reused = back.run.artifacts.map((artifact) => artifact.id);
    assert.ok(reused.includes('research') && reused.includes('outline') && reused.includes('draft'));
    for (const artifact of back.run.artifacts.filter((entry) => reused.includes(entry.id) && ['research', 'outline', 'draft'].includes(entry.id))) {
      assert.equal(artifact.epoch, 3);
      assert.equal(artifact.reusedFromEpoch, 1);
    }
    const decision = back.run.revisions?.at(-1)?.decision;
    assert.ok(decision?.reuseIds.includes('draft'));
    assert.equal(back.action, 'awaiting-submit', back.run.blockReason);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H6-4] Host session switch/fork drops previous active run and authorization state', async () => {
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: '', allowedPaths: ['README.md'], maxRisk: 'simple' }] },
  });
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h6@example.test'); git('config', 'user.name', 'H6');
  writeFileSync(path.join(host.project, 'README.md'), 'h6\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'simple' }] }));
  try {
    host.start(true, host.project);
    await host.command('use', 'investigation');
    host.input('rpc', 'investigate');
    const injected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(injected.systemPrompt), /Workflow: investigation/u);
    // 新 session（fork/switch）不得接管旧 session active run 与授权
    host.ctx.sessionManager = { getSessionId: () => 'fork-session', getLeafId: () => 'fork-leaf' };
    await host.start(true, host.project);
    host.input('rpc', 'hello in fork');
    const forkInjected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.equal(forkInjected, undefined);
    assert.equal(host.activeTools().includes('workflow'), false);
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});

test('[H6-3] inflight running run cannot advance or submit before reconcile and repeats block', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const def = definitionOf('investigation');
    const engine = new WorkflowEngine({
      agentDir: f.agentDir,
      agentPort: {
        async run() {
          calls += 1;
          return { content: { body: 'report', coverage: [], evidenceRefs: [] } };
        },
      },
    });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: def }, risk: 'simple', root: f.project, allowedPaths: [] });
    run.status = 'running';
    run.inflight = { kind: 'agent', operationId: 'op-h6-crash', stageId: run.cursor.stageId, startedAt: Date.now() };
    const advanced = await engine.advance(run);
    assert.equal(advanced.action, 'blocked');
    assert.match(advanced.run.blockReason ?? '', /RECONCILE_REQUIRED:agent:op-h6-crash/u);
    assert.equal(calls, 0);
    const submitted = await engine.submit(advanced.run, { content: { body: 'late', coverage: [], evidenceRefs: [] } });
    assert.equal(submitted.action, 'blocked');
    assert.equal(calls, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H6-2/A16] response->project-file revision completes delivery with newly resolved requestedPaths', async () => {
  const f = fixture();
  try {
    const def = definitionOf('writing');
    mkdirSync(path.join(f.project, 'docs'), { recursive: true });
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer() });
    const run = engine.create({ sessionId: 's1', goal: 'write article', loaded: { id: 'writing', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'response' });
    let result = await engine.reviseGoal(run, { goal: 'write html article to docs/article.html', target: 'project-file', allowedPaths: ['docs/**'], reason: 'user_revision' });
    assert.equal(result.action, 'awaiting-submit', result.run.blockReason);
    const html = '<html><body><h1>H6</h1><p>delivered</p></body></html>';
    for (let step = 0; step < 20 && result.action !== 'completed' && result.action !== 'blocked'; step += 1) {
      const stage = result.run.stages.find((entry) => entry.id === result.run.cursor.stageId);
      assert.ok(stage);
      if (stage.kind === 'task-loop') {
        writeFileSync(path.join(f.project, 'docs', 'article.html'), html);
        result = await engine.submit(result.run, { phase: 'green' });
        continue;
      }
      if (result.action === 'awaiting-submit') {
        const outputType = 'output' in stage ? stage.output?.type : undefined;
        result = await engine.submit(result.run, { content: outputType === 'document' ? { body: html, coverage: [], evidenceRefs: [] } : { body: 'report', coverage: [], evidenceRefs: [] } });
        continue;
      }
      result = await engine.advance(result.run);
    }
    assert.equal(result.run.status, 'completed', result.run.blockReason);
    assert.equal(result.run.target, 'project-file');
    assert.deepEqual(result.run.requestedPaths, ['docs/article.html']);
    assert.equal(readFileSync(path.join(f.project, 'docs', 'article.html'), 'utf8'), html);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H6-1/A16] reuse across goal revision does not skip required approval gate', async () => {
  const f = fixture();
  try {
    const def = definitionOf('writing');
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer() });
    let result = await engine.advance(engine.create({ sessionId: 's1', goal: 'write standard A', loaded: { id: 'writing', definition: def }, risk: 'standard', root: f.project, allowedPaths: ['docs/**'], target: 'response' }));
    result = await engine.submit(result.run, { content: { body: 'research', coverage: [], evidenceRefs: [] } });
    result = await engine.submit(result.run, { content: { body: 'outline', coverage: [], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-approval');
    assert.equal(result.run.cursor.stageId, 'outline-approval');
    result = await engine.approve(result.run, 'outline-approval', result.run.approvalChallenge?.challengeId);
    result = await engine.submit(result.run, { content: { body: 'draft body', coverage: [], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-submit', result.run.blockReason);
    assert.ok(result.run.artifacts.some((artifact) => artifact.id === 'draft'));

    const away = await engine.reviseGoal(result.run, { goal: 'write standard B', reason: 'topic' });
    const back = await engine.reviseGoal(away.run, { goal: 'write standard A', reason: 'revert' });
    assert.equal(back.run.epoch, 3);
    assert.equal(back.action, 'awaiting-approval', back.run.blockReason);
    assert.equal(back.run.cursor.stageId, 'outline-approval');
    assert.equal(back.run.approvals.length, 0);
    const approved = await engine.approve(back.run, 'outline-approval', back.run.approvalChallenge?.challengeId);
    assert.equal(approved.action, 'awaiting-submit', approved.run.blockReason);
    assert.equal(approved.run.cursor.stageId, 'polish');
    assert.equal(approved.run.approvals.length, 1);
    assert.equal(approved.run.approvals[0]?.epoch, 3);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
