import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type ReviewerPort, type AgentPort } from '../../src/workflow/engine.ts';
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

    const unknownSpec = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['b']) });
    let run = unknownSpec.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    run = (await unknownSpec.advance(run)).run;
    const req = await unknownSpec.submit(run, { content: { goal: 'goal', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(req.action, 'blocked');
    assert.match(req.run.blockReason ?? '', /INVALID_ARTIFACT:spec acceptance missing a/u);

    const uncovered = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agents(['a'], [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: ['README.md'], acceptance: [], checkIds: ['unit'] }]) });
    let u = uncovered.create({ sessionId: 's', goal: 'goal', loaded: { id: 'feature', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let step = await uncovered.advance(u);
    step = await uncovered.submit(step.run, { content: { goal: 'goal', acceptance: ['a'], scopeProposal: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval', JSON.stringify(step));
    step = await uncovered.approve(step.run, 'spec-approve');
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
    step = await engine.approve(step.run, 'spec-approve');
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
    step = await engine.submit(step.run, { content: { body: 'report', coverage: [], evidenceRefs: [] } });
    assert.equal(step.action, 'completed');
    const revised = await engine.reviseGoal(step.run, { goal: 'changed' });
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
