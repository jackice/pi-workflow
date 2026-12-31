import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ReviewerPort, type AgentPort } from '../../src/workflow/engine.ts';
import { Journal } from '../../src/workflow/journal.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';
import { makeTestHost } from './host-helpers.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function fixture(withChecks = true) {
  const root = mkdtempSync(path.join(tmpdir(), 'goal-contract-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'test'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'goal@example.test'); git('config', 'user.name', 'Goal');
  writeFileSync(path.join(project, 'README.md'), 'goal fixture\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  if (withChecks) {
    writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: { id: 'unit', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'goal-reg', expectedFailure: 'x', testInputs: ['README.md'] } },
      integration: { id: 'integration', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: [] },
    }));
  }
  return { root, project, agentDir };
}

function reviewer(): ReviewerPort {
  let calls = 0;
  return {
    async review(input) {
      calls += 1;
      return {
        raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target])], reviewedPackageDigest: input.packageDigest },
        attempt: { runId: 'goal-review', attemptId: `r-${calls}` }, fresh: true,
      };
    },
  };
}

function agents(specAcceptance: unknown, planTasks?: unknown): AgentPort {
  return {
    async run(input) {
      if (input.output.type === 'spec') return { content: { summary: 's', design: 'd', acceptance: specAcceptance, risks: [] } };
      if (input.output.type === 'plan') return { content: { tasks: planTasks ?? [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: ['README.md'], acceptance: ['a'], checkIds: ['unit'] }] } };
      return { content: { body: 'doc', coverage: [], evidenceRefs: [] } };
    },
  };
}

test('[H4/Q10] missing/duplicate acceptance IDs, unknown spec IDs and uncovered plan IDs are rejected at G5 path', async () => {
  const f = fixture();
  try {
    const def = definitionOf('feature');
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a']) });
    const base = engine.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let res = await engine.advance(base);
    res = await engine.submit(res.run, { content: { goal: 'goal', acceptance: [], scopeProposal: ['README.md'] } });
    assert.equal(res.action, 'blocked');
    assert.match(res.run.blockReason ?? '', /INVALID_ARTIFACT:acceptance required/u);

    const duplicate = engine.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    res = await engine.advance(duplicate);
    res = await engine.submit(res.run, { content: { goal: 'goal', acceptance: ['a', 'a'], scopeProposal: ['README.md'] } });
    assert.equal(res.action, 'blocked');
    assert.match(res.run.blockReason ?? '', /INVALID_ARTIFACT:acceptance required/u);

    const unknownSpec = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a', 'b']) });
    let run = unknownSpec.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    run = (await unknownSpec.advance(run)).run;
    const req = await unknownSpec.submit(run, { content: { goal: 'goal', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(req.action, 'blocked');
    assert.match(req.run.blockReason ?? '', /INVALID_ARTIFACT:spec acceptance unknown b/u);

    const uncovered = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a'], [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: ['README.md'], acceptance: [], checkIds: ['unit'] }]) });
    let u = uncovered.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let step = await uncovered.advance(u);
    step = await uncovered.submit(step.run, { content: { goal: 'goal', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval', JSON.stringify(step));
    step = await uncovered.approve(step.run, 'spec-approve', step.run.approvalChallenge?.challengeId);
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /TASK_ACCEPTANCE_INVALID|ACCEPTANCE_UNCOVERED/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H4/Q11] user goal revision invalidates approvals/evidence and restarts from first stage; completed run rejects revision', async () => {
  const f = fixture();
  try {
    const def = definitionOf('feature');
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a']) });
    let run = engine.create({ sessionId: 's', goal: 'old goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { goal: 'old goal', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval');
    step = await engine.approve(step.run, 'spec-approve', step.run.approvalChallenge?.challengeId);
    assert.ok(step.run.approvals.length >= 1);
    const revised = await engine.reviseGoal(step.run, { goal: 'new goal', reason: 'user_revision' });
    assert.equal(revised.run.goal, 'new goal');
    assert.equal(revised.run.goalRevision, 2);
    assert.equal(revised.run.approvals.length, 0);
    assert.equal(revised.run.reviews.length, 0);
    assert.equal(revised.run.checkRecords.length, 0);
    assert.equal(revised.run.artifacts.length, 0);
    assert.equal(revised.run.cursor.stageId, 'discover');
    assert.equal(revised.action, 'awaiting-submit');
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const done = fixture(false);
  try {
    const def = definitionOf('investigation');
    const engine = new WorkflowEngine({ agentDir: done.agentDir });
    let run = engine.create({ sessionId: 's', goal: 'investigate', loaded: { id: 'investigation', definition: def }, risk: 'simple', root: done.project, allowedPaths: ['README.md'] });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { body: 'report', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(step.action, 'awaiting-delivery');
    const delivered = engine.recordResponseDelivery(step.run.id, { text: 'report', messageRef: 'test-delivery', delivered: true });
    assert.equal(delivered?.status, 'completed');
    const revised = await engine.reviseGoal(delivered!, { goal: 'changed' });
    assert.equal(revised.action, 'blocked');
    assert.match(revised.reason ?? '', /GOAL_REVISION_NOT_ALLOWED/u);
  } finally { rmSync(done.root, { recursive: true, force: true }); }
});

test('[H4/Q11] /workflow revise is a user command that updates active run goal revision', async () => {
  const host = makeTestHost();
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h4@example.test'); git('config', 'user.name', 'H4');
  writeFileSync(path.join(host.project, 'README.md'), 'h4\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }));
  try {
    host.start(true);
    await host.command('use', 'investigation');
    host.input('rpc', 'investigate');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    await host.command('revise', 'revised investigation goal');
    const notice = host.notifications.find((message) => message.includes('goal revised'));
    assert.ok(notice);
    assert.match(notice, /revision=2/u);
    const runDirs = (await import('node:fs')).readdirSync(path.join(host.agentDir, 'workflows', 'v3', 'runs'));
    const states = runDirs.map((id) => JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', id, 'state.json'), 'utf8')).state);
    assert.equal(states.some((state) => state.goal === 'revised investigation goal' && state.goalRevision === 2), true);
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});

test('[H4/Q10] plan acceptance IDs must cover all trimmed requirements and reject invalid entries', async () => {
  const f = fixture();
  try {
    const def = definitionOf('feature');
    const partial = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a', 'b'], [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: ['README.md'], acceptance: ['a'], checkIds: ['unit'] }]) });
    let run = partial.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let step = await partial.advance(run);
    step = await partial.submit(step.run, { content: { goal: 'goal', acceptance: ['a', 'b'], scopeProposal: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval');
    step = await partial.approve(step.run, 'spec-approve', step.run.approvalChallenge?.challengeId);
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /ACCEPTANCE_UNCOVERED:b/u);

    const duplicated = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['A1'], [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: ['README.md'], acceptance: ['A1', ' A1 '], checkIds: ['unit'] }]) });
    run = duplicated.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    step = await duplicated.advance(run);
    step = await duplicated.submit(step.run, { content: { goal: 'goal', acceptance: ['A1'], scopeProposal: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval');
    step = await duplicated.approve(step.run, 'spec-approve', step.run.approvalChallenge?.challengeId);
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /TASK_ACCEPTANCE_INVALID:t1: duplicate acceptance id/u);

    const normalized = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents([' A1 '], [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: ['README.md'], acceptance: [' A1 '], checkIds: ['unit'] }]) });
    run = normalized.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    step = await normalized.advance(run);
    step = await normalized.submit(step.run, { content: { goal: 'goal', acceptance: ['A1'], scopeProposal: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval');
    step = await normalized.approve(step.run, 'spec-approve', step.run.approvalChallenge?.challengeId);
    assert.equal(step.action, 'awaiting-approval', JSON.stringify(step));
    const plan = [...step.run.artifacts].reverse().find((artifact) => artifact.type === 'plan');
    assert.deepEqual((plan?.content as { tasks?: { acceptance?: string[] }[] }).tasks?.[0]?.acceptance, ['A1']);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H4/P1-01] reviseGoal rejects serial-sdd upgrade when originRoot has dirty changes', async () => {
  const f = fixture();
  try {
    const def = definitionOf('feature');
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a']) });
    const run = engine.create({ sessionId: 's', goal: 'simple fix', loaded: { id: 'feature', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    writeFileSync(path.join(f.project, 'dirty.txt'), 'uncommitted change\n');
    const revised = await engine.reviseGoal(run, { goal: '跨模块迁移认证系统，公开 API 兼容并关注并发安全', reason: 'user_revision' });
    assert.equal(revised.action, 'blocked');
    assert.match(revised.reason ?? '', /GOAL_REVISION_ORIGIN_DIRTY/u);
    assert.equal(revised.run.risk, 'simple');
    assert.equal(revised.run.worktree, undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H4/P1-01] host revise rejects inflight run before opening managed workspace', async () => {
  const host = makeTestHost({ settings: { preauthorizedScopes: [{ root: '', allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] } });
  let opened = 0;
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h4@example.test'); git('config', 'user.name', 'H4');
  mkdirSync(path.join(host.project, 'test'), { recursive: true });
  writeFileSync(path.join(host.project, 'README.md'), 'h4\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'checks.json'), JSON.stringify({
    unit: { id: 'unit', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'goal-reg', expectedFailure: 'x', testInputs: ['README.md'] } },
  }));
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] }));
  const hostWithPort = makeTestHost({ settings: { preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] }, deps: { agentDir: host.agentDir, workspacePort: { async open() { opened += 1; throw new Error('workspace must not open'); } } } });
  try {
    const engine = new WorkflowEngine({ agentDir: host.agentDir });
    const run = engine.create({ sessionId: 'session-test', goal: 'simple fix', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'simple', root: host.project, allowedPaths: ['README.md', 'test/**'] });
    run.inflight = { kind: 'agent', operationId: 'op-host', stageId: 'discover', startedAt: Date.now() };
    new Journal(path.join(host.agentDir, 'workflows', 'v3', 'runs', run.id)).append({ type: 'SIMULATE_INFLIGHT' }, run);
    hostWithPort.start(true, host.project);
    await hostWithPort.command('revise', '跨模块迁移认证系统，公开 API 兼容并关注并发安全');
    assert.equal(opened, 0);
    assert.equal(hostWithPort.notifications.some((message) => message.includes('goal revision blocked') && message.includes('GOAL_REVISION_RECONCILE_REQUIRED')), true);
    const saved = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', run.id, 'state.json'), 'utf8')).state;
    assert.equal(saved.goalRevision ?? 1, 1);
  } finally {
    rmSync(host.agentDir, { recursive: true, force: true });
    rmSync(hostWithPort.agentDir, { recursive: true, force: true });
  }
});

test('[H4/P1-01] host revise rejects dirty originRoot before opening managed workspace', async () => {
  const host = makeTestHost();
  let opened = 0;
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h4@example.test'); git('config', 'user.name', 'H4');
  mkdirSync(path.join(host.project, 'test'), { recursive: true });
  writeFileSync(path.join(host.project, 'README.md'), 'h4\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'checks.json'), JSON.stringify({
    unit: { id: 'unit', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'goal-reg', expectedFailure: 'x', testInputs: ['README.md'] } },
  }));
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] }));
  const hostWithPort = makeTestHost({ deps: { agentDir: host.agentDir, workspacePort: { async open(root, baseOid) { opened += 1; return { path: path.join(path.dirname(root), 'dirty-wt'), baseOid, workspaceRef: { workspaceId: 'ws-dirty', generation: 1 } }; } } } });
  try {
    const engine = new WorkflowEngine({ agentDir: host.agentDir });
    const run = engine.create({ sessionId: 'session-test', goal: 'simple fix', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'simple', root: host.project, allowedPaths: ['README.md', 'test/**'] });
    writeFileSync(path.join(host.project, 'dirty.txt'), 'uncommitted change\n');
    hostWithPort.start(true, host.project);
    await hostWithPort.command('revise', '跨模块迁移认证系统，公开 API 兼容并关注并发安全');
    assert.equal(opened, 0);
    assert.equal(hostWithPort.notifications.some((message) => message.includes('goal revision blocked') && message.includes('GOAL_REVISION_ORIGIN_DIRTY')), true);
    const saved = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', run.id, 'state.json'), 'utf8')).state;
    assert.equal(saved.risk, 'simple');
    assert.equal(saved.goalRevision ?? 1, 1);
  } finally {
    rmSync(host.agentDir, { recursive: true, force: true });
    rmSync(hostWithPort.agentDir, { recursive: true, force: true });
  }
});

test('[H4/P1-01] reviseGoal upgrades risk/variant and recompiles complex stages', async () => {
  const f = fixture();
  try {
    const def = definitionOf('feature');
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a']) });
    let run = engine.create({ sessionId: 's', goal: 'simple fix', loaded: { id: 'feature', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { goal: 'simple fix', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(step.run.risk, 'simple');
    const revised = await engine.reviseGoal(step.run, { goal: '跨模块迁移认证系统，公开 API 兼容并关注并发安全', reason: 'user_revision' });
    assert.equal(revised.run.goalRevision, 2);
    assert.equal(revised.run.risk, 'complex');
    assert.equal(revised.run.variant, 'complex');
    assert.equal(revised.run.strategy, 'serial-sdd');
    assert.ok(revised.run.stages.some((stage) => stage.id === 'spec'));
    assert.ok(revised.run.stages.some((stage) => stage.id === 'plan'));
    assert.equal(revised.run.approvals.length, 0);
    assert.equal(revised.run.cursor.stageId, 'discover');
    assert.notEqual(revised.action, 'blocked', revised.reason);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H4/P1-01] host revise requires G0 reauthorization when goal escalates risk', async () => {
  let openedWorkspaces = 0;
  let revisedWorktree = '';
  const host = makeTestHost({
    deps: {
      workspacePort: {
        async open(root, baseOid) {
          openedWorkspaces += 1;
          revisedWorktree = path.join(path.dirname(root), 'revise-worktree');
          execFileSync('git', ['-C', root, 'worktree', 'add', '--detach', revisedWorktree, baseOid], { stdio: 'ignore' });
          return { path: revisedWorktree, baseOid, workspaceRef: { workspaceId: 'ws-revise', generation: 1 } };
        },
      },
    },
  });
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h4@example.test'); git('config', 'user.name', 'H4');
  mkdirSync(path.join(host.project, 'test'), { recursive: true });
  writeFileSync(path.join(host.project, 'README.md'), 'h4\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'checks.json'), JSON.stringify({
    unit: { id: 'unit', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'goal-reg', expectedFailure: 'x', testInputs: ['README.md'] } },
  }));
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'simple' }] }));
  const prompts: string[] = [];
  let decision = 'reject';
  host.ctx.ui = { notify() {}, setStatus() {}, async select(title) { prompts.push(title); return decision; } };
  try {
    host.start(true);
    await host.command('use', 'feature');
    host.input('rpc', 'simple fix');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const submitted = await host.tool({ action: 'submit', content: { goal: 'simple fix', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(submitted.isError, false, JSON.stringify(submitted));
    await host.command('revise', '跨模块迁移认证系统，公开 API 兼容并关注并发安全');
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /G0 approval required/u);
    assert.match(prompts[0]!, /risk=complex/u);
    const statesAfterReject = readdirSync(path.join(host.agentDir, 'workflows', 'v3', 'runs'))
      .map((id) => JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', id, 'state.json'), 'utf8')).state as { risk?: string; goal?: string; goalRevision?: number });
    assert.equal(statesAfterReject.every((state) => state.risk === 'simple' && state.goalRevision === 1), true);
    decision = 'approve';
    await host.command('revise', '跨模块迁移认证系统，公开 API 兼容并关注并发安全');
    assert.equal(prompts.length, 2);
    const states = readdirSync(path.join(host.agentDir, 'workflows', 'v3', 'runs'))
      .map((id) => JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', id, 'state.json'), 'utf8')).state as { risk?: string; variant?: string; goalRevision?: number; stages?: { id: string }[]; root?: string; workspaceRef?: { workspaceId: string; generation: number } });
    const revised = states.find((state) => state.goalRevision === 2);
    assert.ok(revised);
    assert.equal(revised.risk, 'complex');
    assert.equal(revised.variant, 'complex');
    assert.equal(openedWorkspaces, 1);
    assert.equal(revised.root, revisedWorktree);
    assert.deepEqual(revised.workspaceRef, { workspaceId: 'ws-revise', generation: 1 });
    assert.ok(revised.stages?.some((stage) => stage.id === 'spec'));
    assert.ok(revised.stages?.some((stage) => stage.id === 'plan'));
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});

test('[H4/Q11] reviseGoal rejects cancelled and inflight/pendingLease runs without releasing protection', async () => {
  const f = fixture(false);
  try {
    const def = definitionOf('investigation');
    let leaseCalls = 0;
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: {
      async tryAcquire() { return { granted: false }; },
      async release() { return { released: false }; },
      async recoverRelease() { leaseCalls += 1; return { state: 'released' }; },
    } });
    const run = engine.create({ sessionId: 's', goal: 'investigate', loaded: { id: 'investigation', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    run.inflight = { kind: 'agent', operationId: 'op-x', stageId: 'research', startedAt: Date.now() };
    run.pendingLease = { leaseId: 'lease-1', requestId: 'req-1' };
    const result = await engine.reviseGoal(run, { goal: 'new goal' });
    assert.equal(result.action, 'blocked');
    assert.match(result.reason ?? '', /GOAL_REVISION_RECONCILE_REQUIRED:agent:op-x/u);
    assert.equal(result.run.goal, 'investigate');
    assert.equal(result.run.goalRevision, 1);
    assert.equal(result.run.inflight?.operationId, 'op-x');
    assert.equal(result.run.pendingLease?.leaseId, 'lease-1');
    assert.equal(leaseCalls, 0);

    const cancelled = engine.create({ sessionId: 's', goal: 'investigate', loaded: { id: 'investigation', definition: def }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    engine.cancel(cancelled, 'user_cancelled');
    const rejected = await engine.reviseGoal(cancelled, { goal: 'new' });
    assert.equal(rejected.action, 'blocked');
    assert.match(rejected.reason ?? '', /GOAL_REVISION_NOT_ALLOWED/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H4/Q11] host revise rejects completed run without pretending success', async () => {
  const host = makeTestHost();
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h4@example.test'); git('config', 'user.name', 'H4');
  writeFileSync(path.join(host.project, 'README.md'), 'h4\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }));
  try {
    host.start(true);
    await host.command('use', 'investigation');
    host.input('rpc', 'investigate');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const completed = await host.tool({ action: 'submit', content: { body: 'report', coverage: ['README.md'], evidenceRefs: ['README.md'] } }, host.ctx);
    assert.equal(completed.isError, false);
    assert.equal(JSON.parse(completed.content[0].text).action, 'awaiting-delivery');
    host.handlers.get('message_end')?.({ message: { role: 'assistant', id: 'm-report', content: [{ type: 'text', text: 'report' }] } }, host.ctx);
    await host.command('revise', 'new goal');
    assert.equal(host.notifications.some((message) => message.includes('goal revision blocked') && message.includes('GOAL_REVISION_NOT_ALLOWED')), true);
    assert.equal(host.notifications.some((message) => message.includes('goal revised')), false);
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});

test('[H4/Q11] reloaded blocked run can be revised from host command', async () => {
  const host = makeTestHost();
  const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h4@example.test'); git('config', 'user.name', 'H4');
  writeFileSync(path.join(host.project, 'README.md'), 'h4\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }));
  try {
    host.start(true);
    await host.command('use', 'investigation');
    host.input('rpc', 'investigate');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const blocked = await host.tool({ action: 'submit', content: {} }, host.ctx);
    assert.equal(blocked.isError, true);
    const blockedState = readdirSync(path.join(host.agentDir, 'workflows', 'v3', 'runs'))
      .map((id) => JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', id, 'state.json'), 'utf8')).state)
      .find((state) => state.status === 'blocked');
    assert.ok(blockedState);

    const reloaded = makeTestHost({ deps: { agentDir: host.agentDir } });
    reloaded.start(true, host.project);
    await reloaded.command('revise', 'reloaded blocked goal');
    assert.equal(reloaded.notifications.some((message) => message.includes('goal revised') && message.includes('revision=2')), true);
    const revised = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', blockedState.id, 'state.json'), 'utf8')).state;
    assert.equal(revised.goal, 'reloaded blocked goal');
    assert.equal(revised.goalRevision, 2);
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});
