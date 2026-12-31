import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type AgentPort, type ReviewerPort, type ManagedRun } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition, type Risk } from '../../src/workflow/schema.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function projectFixture(checks: Record<string, unknown>) {
  const root = mkdtempSync(path.join(tmpdir(), 'r4-wf-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'test'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r4@example.test'); git('config', 'user.name', 'R4');
  writeFileSync(path.join(project, 'README.md'), 'r4 fixture\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify(checks, null, 2));
  return { root, project, agentDir };
}

function scriptCheck(id: string, phase: 'red-green' | 'integration', expectedCase: string, expectedFailure?: string) {
  return {
    id, argv: ['node', `test/${id}.mjs`], cwd: '.', timeoutMs: 10000,
    expectedExitCodes: [0],
    ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure: expectedFailure ?? `${expectedCase} broken`, testInputs: [`test/${id}.mjs`] } } : {}),
    purpose: 'local-test', phase, dispatchInputs: [`test/${id}.mjs`],
    report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase },
  };
}

function tapScript(id: string, caseName: string): string {
  return `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';\nconst ok = (() => { try { return readFileSync(new URL('./${id}.impl', import.meta.url), 'utf8').trim() === 'ok'; } catch { return false; } })();\nconsole.log('noise-' + Date.now());\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/${id}.tap', 'TAP version 13\\n# generated-' + Date.now() + '\\n' + (ok ? 'ok 1 - ${caseName}' : 'not ok 1 - ${caseName}\\n# ${caseName} broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
}
function writeTapCheck(root: string, id: string, caseName: string, ok: boolean): void {
  const dir = path.join(root, 'test');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${id}.mjs`), tapScript(id, caseName));
  writeFileSync(path.join(dir, `${id}.impl`), ok ? 'ok' : 'fail');
}
function writeBenchmarkCheck(root: string, id: string, value = 0.5): void {
  const dir = path.join(root, 'test');
  mkdirSync(dir, { recursive: true });
  const script = `import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/${id}.json', JSON.stringify({ metrics: { p95: ${value} }, cases: [{ name: '${id} benchmark', status: 'passed' }] }));\n`;
  writeFileSync(path.join(dir, `${id}.mjs`), script);
}


function reviewCoverage(input: { target: string; changedPaths: readonly string[] }): string[] {
  return [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target])];
}

function passReviewer(): ReviewerPort {
  let calls = 0;
  return {
    async review(input) {
      calls += 1;
      return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'review-run', attemptId: `review-${calls}` }, fresh: true };
    },
  };
}

async function drive(engine: WorkflowEngine, run: ManagedRun, contentFor: (stage: any, run: ManagedRun) => unknown): Promise<ManagedRun> {
  let result = await engine.advance(run);
  for (let step = 0; step < 80 && result.action !== 'completed' && result.action !== 'blocked'; step += 1) {
    const stage = result.run.stages.find((entry) => entry.id === result.run.cursor.stageId)!;
    if (result.action === 'awaiting-delivery') {
      const artifact = [...result.run.artifacts].reverse().find((entry) => entry.id === 'final-copy' && entry.type === 'document')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type === 'document')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type === 'report')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type !== 'review' && entry.type !== 'findings');
      const content = artifact?.content !== null && typeof artifact?.content === 'object' && !Array.isArray(artifact?.content)
        ? (artifact.content as Record<string, unknown>).body
        : undefined;
      const sealed = engine.recordResponseDelivery(result.run.id, { text: typeof content === 'string' ? content : 'response body', messageRef: 'test-delivery', delivered: true });
      if (sealed === undefined) throw new Error('response delivery seal failed');
      result = { run: sealed, action: sealed.status === 'completed' ? 'completed' : 'blocked', ...(sealed.blockReason === undefined ? {} : { reason: sealed.blockReason }) };
      continue;
    }
    if (result.action === 'awaiting-approval') {
      result = await engine.approve(result.run, stage.id, result.run.approvalChallenge?.challengeId);
      continue;
    }
    if (result.action === 'awaiting-submit') {
      if (stage.kind === 'agent' && stage.agent === 'main') {
        result = await engine.submit(result.run, { content: contentFor(stage, result.run) });
        continue;
      }
      if (stage.kind === 'task-loop' && stage.strategy === 'inline') {
        contentFor(stage, result.run);
        result = await engine.submit(result.run, { phase: result.run.cursor.step === 'red' ? 'red' : 'green' });
        continue;
      }
      if (stage.kind === 'task-loop' && stage.strategy === 'serial-sdd') {
        result = await engine.advance(result.run);
        continue;
      }
    }
    throw new Error(`unexpected engine state ${result.action} at ${stage.id}/${result.run.cursor.step}`);
  }
  return result.run;
}

function mainContent(stage: any, _run: ManagedRun, planTasks?: unknown): unknown {
  if (stage.output.type === 'requirements') return { goal: 'goal', acceptance: ['acceptance'], scopeProposal: ['README.md'] };
  if (stage.output.type === 'spec') return { summary: 'spec', design: 'design', acceptance: ['acceptance'], risks: [] };
  if (stage.output.type === 'plan') return { tasks: planTasks ?? [{ id: 't1', title: 'task 1', brief: 'do task 1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['task1'] }] };
  if (stage.output.type === 'report') {
    const ids = _run.artifacts.flatMap((artifact) => {
      if (artifact.type === 'findings' && artifact.content !== null && typeof artifact.content === 'object') {
        const content = artifact.content as { confirmedIds?: unknown; globalIds?: unknown };
        const values = Array.isArray(content.confirmedIds) ? content.confirmedIds : (Array.isArray(content.globalIds) ? content.globalIds : []);
        return values.filter((value): value is string => typeof value === 'string');
      }
      if (artifact.type === 'review' && artifact.content !== null && typeof artifact.content === 'object') {
        const content = artifact.content as { findings?: unknown };
        const findingIds = Array.isArray(content.findings) ? content.findings.flatMap((item) => item !== null && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string' ? [(item as { id: string }).id] : []) : [];
        return [artifact.id, ...findingIds];
      }
      return [];
    });
    return { body: 'report body m0:f1 m1:f1', coverage: ['covered', ...ids], evidenceRefs: ['README.md'] };
  }
  if (stage.output.type === 'document') return { body: 'document body', coverage: [], evidenceRefs: [] };
  return {};
}

test('[R4] Complex Feature: spec/plan review+approval, two-task serial SDD in managed worktree, integration and final review', async () => {
  const checks = {
    task1: scriptCheck('task1', 'red-green', 'task1 adds'),
    task2: scriptCheck('task2', 'red-green', 'task2 adds'),
    integration: scriptCheck('integration', 'integration', 'integration adds'),
  };
  const f = projectFixture(checks);
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', f.project, ...args], { encoding: 'utf8' });
    writeFileSync(path.join(f.project, '.gitignore'), 'node_modules\n');
    git('add', '.gitignore');
    git('commit', '-q', '-m', 'ignore node_modules');
    mkdirSync(path.join(f.project, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(path.join(f.project, 'node_modules', 'pkg', 'index.js'), 'ignored origin file\n');
    const tasks = [
      { id: 't1', title: 'task1', brief: 'first task', checkIds: ['task1'], dependencies: [], ownedPaths: ['README.md'], acceptance: ['a'] },
      { id: 't2', title: 'task2', brief: 'second task', checkIds: ['task2'], dependencies: ['t1'], ownedPaths: ['README.md'], acceptance: ['b'] },
    ];
    let agentCalls = 0;
    const agentPort: AgentPort = {
      async run(input) {
        agentCalls += 1;
        const wrapped = (content: unknown) => ({
          content,
          attempt: { runId: 'complex-agent-run', attemptId: `attempt-${agentCalls}` },
          role: input.agent,
          epoch: 1,
          agentDigest: 'd'.repeat(64),
          state: 'succeeded' as const,
        });
        mkdirSync(path.join(input.run.root, 'node_modules', 'cache'), { recursive: true });
        writeFileSync(path.join(input.run.root, 'node_modules', 'cache', 'state.json'), `${agentCalls}`);
        if (input.task.includes('spec:') || input.output.type === 'spec') return wrapped({ summary: 'design', design: 'design body', acceptance: ['a'], risks: [] });
        if (input.task.includes('plan') || input.output.type === 'plan') return wrapped({ tasks });
        for (const taskId of ['t1', 't2']) {
          const checkId = `task${taskId.slice(1)}`;
          if (input.task.includes(`[${taskId}] write failing test`)) {
            writeTapCheck(input.run.root, checkId, `${checkId} adds`, false);
            return wrapped({ body: 'red ready' });
          }
          if (input.task.includes(`[${taskId}] implement green`)) {
            writeTapCheck(input.run.root, checkId, `${checkId} adds`, true);
            if (taskId === 't2') writeTapCheck(input.run.root, 'integration', 'integration adds', true);
            return wrapped({ body: 'green ready' });
          }
        }
        return wrapped({ body: 'agent ok' });
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort });
    const run = engine.create({ sessionId: 's1', goal: 'complex feature', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    assert.equal(run.strategy, 'serial-sdd');
    assert.ok(run.worktree?.path.includes('worktrees'));
    assert.notEqual(run.root, f.project);
    const result = await drive(engine, run, (stage, current) => {
      if (stage.output.type === 'requirements') return { goal: 'complex feature', acceptance: ['a'], scopeProposal: ['README.md'] };
      if (stage.output.type === 'plan') return { tasks };
      return mainContent(stage, current, tasks);
    });
    if (result.status !== 'completed') console.log('COMPLEX_DEBUG', result.status, result.blockReason, result.cursor, result.artifacts.map(a=>a.type), result.checks && Object.keys(result.checks));
    assert.equal(result.status, 'completed', result.blockReason);
    assert.equal(result.approvals.length, 2);
    assert.ok(result.reviews.length >= 4);
    for (const taskId of ['t1', 't2']) {
      const passes = result.reviews.filter((entry) => entry.target === `changeset@${taskId}` && entry.fresh && entry.report.verdict === 'pass');
      assert.ok(passes.length >= 2, `complex task ${taskId} requires dual-pass review`);
    }
    assert.ok(result.checkRecords.filter((r) => r.phase === 'red' && r.passed).length >= 2);
    assert.equal(readFileSync(path.join(f.project, 'README.md'), 'utf8'), 'r4 fixture\n');
    assert.equal(existsSync(path.join(f.project, 'test', 't1.mjs')), false);
    assert.equal(agentCalls >= 6, true);
    assert.equal(result.taskBindings.length, 2);
    for (const binding of result.taskBindings) {
      assert.equal(binding.role, 'implementer');
      assert.equal(binding.epoch, 1);
      assert.equal(binding.agentDigest, 'd'.repeat(64));
      assert.match(binding.attempt?.attemptId ?? '', /^attempt-\d+$/u);
    }
    assert.ok((result.taskReceipts?.length ?? 0) >= 6);
    assert.ok(result.taskReceipts?.every((receipt) => receipt.state === 'succeeded' && receipt.epoch === 1 && receipt.agentDigest === 'd'.repeat(64)));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] Investigation simple/standard/fanout Complex and Review dual-pass readonly workflows', async () => {
  const f = projectFixture({ integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const makeAgent = (): AgentPort => ({
      async run(input) {
        if (input.task.startsWith('verify findings')) {
          const ids = input.task.replace('verify findings ', '').split(',').map((item) => item.trim()).filter(Boolean);
          return { content: { results: ids.map((globalId) => ({ globalId, status: 'confirmed' })) } };
        }
        if (input.output.type === 'findings') return { content: { findings: [{ id: 'f1', severity: 'low', message: 'finding' }] } };
        if (input.stageId === 'synthesize') return { content: { body: 'investigation body m0:f1 m1:f1', coverage: ['scope', 'm0:f1', 'm1:f1'], evidenceRefs: ['README.md'] } };
        if (input.output.type === 'report') return { content: { body: 'investigation body', coverage: ['scope'], evidenceRefs: ['README.md'] } };
        return { content: { body: 'ok' } };
      },
    });
    const content = (stage: any, run: ManagedRun) => {
      if (stage.output.type === 'requirements') return { goal: 'investigate', acceptance: ['a'], scopeProposal: [] };
      return mainContent(stage, run);
    };
    for (const [id, risk] of [['investigation', 'simple'], ['investigation', 'standard'], ['investigation', 'complex'], ['review', 'simple'], ['review', 'standard'], ['review', 'complex']] as [string, Risk][]) {
      const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: makeAgent() });
      const run = engine.create({ sessionId: 's1', goal: `${id} ${risk}`, loaded: { id, definition: definitionOf(id) }, risk, root: f.project, allowedPaths: ['README.md'] });
      const result = await drive(engine, run, content);
      assert.equal(result.status, 'completed', `${id}/${risk}: ${result.blockReason}`);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] Writing response variants complete without project-file stages', async () => {
  const f = projectFixture({ integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 'spec', design: 'design', acceptance: ['acceptance'], risks: [] } : { body: 'draft', coverage: [], evidenceRefs: [] } }; } } });
    for (const risk of ['simple', 'standard', 'complex'] as Risk[]) {
      const run = engine.create({ sessionId: 's1', goal: 'write doc', loaded: { id: 'writing', definition: definitionOf('writing') }, risk, root: f.project, allowedPaths: ['README.md'], target: 'response' });
      const result = await drive(engine, run, (stage, current) => stage.output.type === 'document' ? { body: 'final doc', coverage: ['src'], evidenceRefs: ['README.md'] } : mainContent(stage, current));
      assert.equal(result.status, 'completed', `${risk}: ${result.blockReason}`);
      assert.equal(result.checkRecords.length, 0);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] approval blocks progress until explicit approve and reset plan/scope data cannot bypass', async () => {
  const f = projectFixture({ task1: scriptCheck('task1', 'red-green', 'task1 adds') });
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 's', design: 'd', acceptance: ['a'], risks: [] } : { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['task1'] }] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'approval', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['test/**'] });
    let result = await engine.advance(run);
    result = await engine.submit(result.run, { content: { goal: 'approval', acceptance: ['a'], scopeProposal: [] } });
    assert.equal(result.action, 'awaiting-approval');
    const wrong = await engine.approve(result.run, 'plan-approve', result.run.approvalChallenge?.challengeId);
    assert.equal(wrong.action, 'blocked');
    const approved = await engine.approve(result.run, 'spec-approve', result.run.approvalChallenge?.challengeId);
    assert.equal(approved.action, 'awaiting-approval');
    assert.equal(approved.run.approvals.length, 1);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] bug-fix, refactoring, and performance default variants compile and run', async () => {
  const checks = {
    unit: scriptCheck('unit', 'red-green', 'calc adds'),
    integration: scriptCheck('integration', 'integration', 'integration adds'),
  };
  const f = projectFixture(checks);
  try {
    let currentWorkflowId = 'bug-fix';
    const agentPort: AgentPort = {
      async run(input) {
        if (input.output.type === 'spec') return { content: { summary: 's', design: 'd', acceptance: ['a'], risks: [] } };
        if (input.output.type === 'plan') return { content: { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['unit'] }] } };
        for (const taskId of ['t1']) {
          if (input.task.includes(`[${taskId}] write failing test`)) {
            writeTapCheck(input.run.root, 'unit', 'calc adds', false);
            if (currentWorkflowId === 'performance') writeBenchmarkCheck(input.run.root, 'integration', 0.5);
            else writeTapCheck(input.run.root, 'integration', 'integration adds', true);
            return { content: { body: 'red' } };
          }
          if (input.task.includes(`[${taskId}] implement green`)) {
            writeTapCheck(input.run.root, 'unit', 'calc adds', true);
            return { content: { body: 'green' } };
          }
        }
        return { content: { body: 'ok' } };
      },
    };
    for (const id of ['bug-fix', 'refactoring', 'performance']) {
      currentWorkflowId = id;
      const scopedChecks = id === 'performance'
        ? {
            unit: checks.unit,
            integration: {
              id: 'integration', argv: ['node', 'test/integration.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0],
              purpose: 'benchmark', phase: 'integration', dispatchInputs: ['test/integration.mjs'],
              report: { format: 'json', path: '.test-output/integration.json' },
              benchmark: { metric: 'p95', unit: 'ms', direction: 'lower', threshold: 1 },
            },
          }
        : checks;
      writeFileSync(path.join(f.agentDir, 'workflows', 'checks.json'), JSON.stringify(scopedChecks, null, 2));
      for (const risk of ['simple', 'standard', 'complex'] as Risk[]) {
        rmSync(path.join(f.project, '.test-output'), { recursive: true, force: true });
        const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort });
        const run = engine.create({ sessionId: 's1', goal: `${id} ${risk}`, loaded: { id, definition: definitionOf(id) }, risk, root: f.project, allowedPaths: ['README.md', 'test/**'] });
        const writeIntegration = (root: string, ok: boolean): void => {
          if (id === 'performance') writeBenchmarkCheck(root, 'integration', ok ? 0.5 : 2);
          else writeTapCheck(root, 'integration', 'integration adds', ok);
        };
        const result = await drive(engine, run, (stage, current) => {
          if (stage.output === undefined) {
            if (current.cursor.step === 'red') {
              writeTapCheck(current.root, 'unit', 'calc adds', false);
              writeIntegration(current.root, true);
            } else if (current.cursor.step === 'green') {
              writeTapCheck(current.root, 'unit', 'calc adds', true);
            }
            return undefined;
          }
          if (stage.output.type === 'requirements') return { goal: `${id} ${risk}`, acceptance: ['a'], scopeProposal: ['README.md'] };
          if (stage.output.type === 'plan') return { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['unit'] }] };
          if (current.cursor.stageId === 'implement' && current.cursor.step === 'red') {
            writeTapCheck(current.root, 'unit', 'calc adds', false);
            writeIntegration(current.root, true);
            return mainContent(stage, current);
          }
          if (current.cursor.stageId === 'implement' && current.cursor.step === 'green') {
            writeTapCheck(current.root, 'unit', 'calc adds', true);
            return mainContent(stage, current);
          }
          return mainContent(stage, current);
        });
        assert.equal(result.status, 'completed', `${id}/${risk}: ${result.blockReason}`);
      }
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H4/Q10/P2-3] spec acceptance is canonical without requirements and plan coverage is enforced', async () => {
  const f = projectFixture({});
  try {
    const yaml = `version: 3
id: spec-plan-check
name: Spec Plan Check
description: spec plan acceptance check
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: spec, kind: agent, agent: architect, task: spec, output: { id: spec, type: spec } }
      - { id: plan, kind: agent, agent: planner, task: plan, output: { id: plan, type: plan }, inputs: [spec] }
      - { id: done, kind: complete }
`;
    const def = validateWorkflowDefinition(parseWorkflowYaml(yaml)) as ManagedDefinition;
    const makeAgent = (acceptance: string[]): AgentPort => ({
      async run(input) {
        if (input.output.type === 'spec') return { content: { summary: 's', design: 'd', acceptance: ['A1', 'A2'], risks: [] } };
        return { content: { tasks: [{ id: 't1', title: 't1', brief: 'b', dependencies: [], ownedPaths: [], acceptance, checkIds: ['unit'] }] } };
      },
    });
    const create = (acceptance: string[]) => {
      const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: makeAgent(acceptance) });
      return engine.create({ sessionId: 's1', goal: 'spec acceptance', loaded: { id: 'spec-plan-check', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    };
    const partialEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: makeAgent(['A1']) });
    const partial = await drive(partialEngine, create(['A1']), () => ({}));
    assert.equal(partial.status, 'blocked');
    assert.match(partial.blockReason ?? '', /ACCEPTANCE_UNCOVERED:A2/u);
    const fullEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: makeAgent(['A1', 'A2']) });
    const complete = await drive(fullEngine, create(['A1', 'A2']), () => ({}));
    assert.equal(complete.status, 'completed', complete.blockReason);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[P1-03] report workflow acceptance without review or approval cannot self-certify', async () => {
  const f = projectFixture({});
  try {
    const yaml = `version: 3
id: report-acceptance
name: Report Acceptance
description: report acceptance negative
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: spec, kind: agent, agent: architect, task: spec, output: { id: spec, type: spec } }
      - { id: done, kind: complete }
`;
    const def = validateWorkflowDefinition(parseWorkflowYaml(yaml)) as ManagedDefinition;
    const engine = new WorkflowEngine({
      agentDir: f.agentDir,
      reviewer: passReviewer(),
      agentPort: { async run() { return { content: { summary: 's', design: 'd', acceptance: ['A1'], risks: [] } }; } },
    });
    const run = engine.create({ sessionId: 's1', goal: 'report acceptance', loaded: { id: 'report-acceptance', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const result = await drive(engine, run, () => ({}));
    assert.equal(result.status, 'blocked');
    assert.match(result.blockReason ?? '', /ACCEPTANCE_EVIDENCE_MISSING_REVIEW:A1/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] custom workflow and role switch changes actual executor/order without engine changes', async () => {
  const f = projectFixture({ integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const yaml = `version: 3
id: custom-check
name: Custom Check
description: custom readonly workflow
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: gather, kind: agent, agent: custom-reader, task: gather custom evidence, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;
    writeFileSync(path.join(f.agentDir, 'workflows', 'custom-check.yaml'), yaml);
    let seenAgent = '';
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { seenAgent = input.agent; return { content: { body: 'custom result', coverage: [], evidenceRefs: [] } }; } } });
    const def = validateWorkflowDefinition(parseWorkflowYaml(yaml)) as ManagedDefinition;
    const run = engine.create({ sessionId: 's1', goal: 'custom', loaded: { id: 'custom-check', definition: def }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const result = await engine.advance(run);
    assert.equal(result.action, 'awaiting-delivery', result.reason);
    const delivered = engine.recordResponseDelivery(result.run.id, { text: 'custom result', messageRef: 'test-delivery', delivered: true });
    assert.equal(delivered?.status, 'completed');
    assert.equal(seenAgent, 'custom-reader');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] Writing project-file branch executes inline save, verify and final review', async () => {
  const checks = {
    unit: scriptCheck('unit', 'red-green', 'unit adds'),
    integration: scriptCheck('integration', 'integration', 'integration adds'),
  };
  const f = projectFixture(checks);
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { if (input.output.type === 'plan') return { content: { tasks: [{ id: 'docs', title: 'docs', brief: 'docs', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['integration'] }] } }; return { content: { body: 'draft', coverage: [], evidenceRefs: [] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'save doc to docs/article.md', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'simple', root: f.project, allowedPaths: ['README.md', 'docs/**', 'test/**'], target: 'project-file', requestedPaths: ['docs/article.md'] });
    const result = await drive(engine, run, (stage, current) => {
      if (stage?.output?.type === 'report') return { body: 'research report', coverage: ['README.md'], evidenceRefs: ['README.md'] };
      if (stage?.output?.type === 'document') return { body: 'document body', coverage: ['README.md'], evidenceRefs: ['README.md'] };
      if (current.cursor.stageId === 'deliver-file' && current.cursor.step === 'green') {
        mkdirSync(path.join(current.root, 'docs'), { recursive: true });
        writeFileSync(path.join(current.root, 'docs', 'article.md'), 'document body');
      }
      return undefined;
    });
    assert.equal(result.status, 'completed', result.blockReason);
    assert.ok(result.stages.some((stage) => stage.kind === 'task-loop'));
    assert.equal(result.checkRecords.length, 0);
    assert.equal(result.deliveryReceipt?.kind, 'project-file');
    assert.deepEqual(result.deliveryReceipt?.files?.map((file) => file.path), ['docs/article.md']);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] fanout verifier coverage and duplicate/conflict negatives block completion', async () => {
  const f = projectFixture({ integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const runWith = async (verifierContent: unknown, memberContent: (index: number) => unknown) => {
      const agentPort: AgentPort = {
        async run(input) {
          if (input.task.startsWith('verify findings')) return { content: verifierContent };
          const index = Number(input.output.id.replace('member-', ''));
          return { content: memberContent(index) };
        },
      };
      const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort });
      const run = engine.create({ sessionId: 's1', goal: 'fanout', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
      const result = await drive(engine, run, (stage, current) => mainContent(stage, current));
      return result;
    };
    const missingCoverage = await runWith({ results: [{ globalId: 'm0:f1', status: 'confirmed' }] }, () => ({ findings: [{ id: 'f1', severity: 'low', message: 'x' }] }));
    assert.equal(missingCoverage.status, 'blocked');
    assert.match(missingCoverage.blockReason ?? '', /FANOUT_COVERAGE_INVALID|REPAIR_LIMIT/u);
    const duplicate = await runWith({ results: [] }, () => ({ findings: [{ id: 'f1', severity: 'low', message: 'x' }, { id: 'f1', severity: 'low', message: 'y' }] }));
    assert.notEqual(duplicate.status, 'completed');
    const invalid = await runWith({ results: [] }, () => ({ findings: [{ severity: 'low' }] }));
    assert.notEqual(invalid.status, 'completed');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] approval target and plan task negatives are durable', async () => {
  const f = projectFixture({ task1: scriptCheck('task1', 'red-green', 'task1 adds') });
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 's', design: 'd', acceptance: ['a'], risks: [] } : { tasks: [] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'neg', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['test/**'] });
    let result = await engine.advance(run);
    result = await engine.submit(result.run, { content: { goal: 'neg', acceptance: ['a'], scopeProposal: [] } });
    assert.equal(result.action, 'awaiting-approval');
    const wrong = await engine.approve(result.run, 'plan-approve', result.run.approvalChallenge?.challengeId);
    assert.equal(wrong.action, 'blocked');
    const approved = await engine.approve(result.run, 'spec-approve', result.run.approvalChallenge?.challengeId);
    assert.equal(approved.run.approvals.length, 1);
    // Plan agent returns tasks: [] -> storeArtifact parsePlanTasks rejects and durably blocks.
    const next = await engine.approve(approved.run, 'plan-approve', approved.run.approvalChallenge?.challengeId);
    assert.notEqual(next.action, 'completed');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] review FAIL report delivers truthfully, document not_applicable accepted, malformed artifacts and dependency errors block', async () => {
  const f = projectFixture({ unit: scriptCheck('unit', 'red-green', 'unit adds'), integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const failReviewer: ReviewerPort = {
      async review(input) {
        return { raw: { version: 1, verdict: 'fail', dimensions: { spec: 'fail', quality: 'fail' }, summary: 'fail', findings: [{ id: 'f1', severity: 'high', message: 'bad', evidenceRefs: [] }], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `fail-${Date.now()}-${Math.random()}` }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: failReviewer, agentPort: { async run() { return { content: { body: 'primary', coverage: [], evidenceRefs: [] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'review fail', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'standard', root: f.project, allowedPaths: ['README.md'] });
    const result = await drive(engine, run, (stage, current) => mainContent(stage, current));
    assert.equal(result.status, 'completed', result.blockReason);
    assert.ok(result.reviews.some((entry) => entry.report.verdict === 'fail'));

    const docReviewer: ReviewerPort = {
      async review(input) {
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: input.target === 'draft' ? 'not_applicable' : 'pass' }, summary: 'doc ok', findings: [], coverage: reviewCoverage(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'd', attemptId: `doc-${Date.now()}-${Math.random()}` }, fresh: true };
      },
    };
    const docEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: docReviewer, agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 'spec', design: 'design', acceptance: ['acceptance'], risks: [] } : { body: 'draft', coverage: [], evidenceRefs: [] } }; } } });
    const docRun = docEngine.create({ sessionId: 's1', goal: 'doc', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'], target: 'response' });
    const docResult = await drive(docEngine, docRun, (stage, current) => mainContent(stage, current));
    assert.equal(docResult.status, 'completed', docResult.blockReason);

    const badEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run() { return { content: { summary: 'only-summary' } }; } } });
    const badRun = badEngine.create({ sessionId: 's1', goal: 'bad', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let res = await badEngine.advance(badRun);
    res = await badEngine.submit(res.run, { content: { goal: 'bad', acceptance: ['a'], scopeProposal: [] } });
    assert.equal(res.action, 'blocked', JSON.stringify(res));
    assert.match(res.run.blockReason ?? '', /INVALID_ARTIFACT:spec shape/u);

    const depEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 's', design: 'd', acceptance: ['a'], risks: [] } : { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: ['missing'], ownedPaths: [], acceptance: [], checkIds: ['integration'] }] } }; } } });
    const depRun = depEngine.create({ sessionId: 's1', goal: 'dep', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let depRes = await depEngine.advance(depRun);
    depRes = await depEngine.submit(depRes.run, { content: { goal: 'dep', acceptance: ['a'], scopeProposal: [] } });
    assert.equal(depRes.action, 'awaiting-approval');
    depRes = await depEngine.approve(depRes.run, 'spec-approve', depRes.run.approvalChallenge?.challengeId);
    assert.equal(depRes.action, 'blocked', JSON.stringify(depRes));
    assert.match(depRes.run.blockReason ?? '', /TASK_DEPENDENCY_INVALID/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] review output artifacts and stage inputs are persisted and available; approval reject returns to producer', async () => {
  const f = projectFixture({ unit: scriptCheck('unit', 'red-green', 'unit adds'), integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 'spec', design: 'design', acceptance: ['acceptance'], risks: [] } : { body: 'draft', coverage: [], evidenceRefs: [] } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'review artifacts', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    const first = await engine.advance(run);
    assert.equal(first.action, 'awaiting-submit');
    const reportStage = first.run.stages.find((entry) => entry.kind === 'agent' && entry.agent === 'main');
    assert.ok(reportStage && reportStage.kind === 'agent' && reportStage.agent === 'main');
    assert.match(first.prompt ?? '', /INPUTS:/u);
    const result = await engine.submit(first.run, { content: { body: 'report body', coverage: ['c'], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-delivery', result.reason);
    const delivered = engine.recordResponseDelivery(result.run.id, { text: 'report body', messageRef: 'test-delivery', delivered: true });
    assert.equal(delivered?.status, 'completed');
    assert.ok(result.run.artifacts.some((artifact) => artifact.type === 'review'));

    const approval = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 's', design: 'd', acceptance: ['a'], risks: [] } : { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['unit'] }] } }; } } });
    const arun = approval.create({ sessionId: 's1', goal: 'reject', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let step = await approval.advance(arun);
    step = await approval.submit(step.run, { content: { goal: 'reject', acceptance: ['a'], scopeProposal: [] } });
    assert.equal(step.action, 'awaiting-approval');
    const rejected = await approval.reject(step.run, 'spec-approve');
    assert.equal(rejected.action, 'awaiting-submit');
    assert.equal(rejected.run.cursor.stageId, 'spec');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[R4] fanout report must retain confirmed finding IDs', async () => {
  const f = projectFixture({ integration: scriptCheck('integration', 'integration', 'integration adds') });
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: {
      async run(input) {
        if (input.task.startsWith('verify findings')) {
          const ids = input.task.replace('verify findings ', '').split(',').map((item) => item.trim()).filter(Boolean);
          return { content: { results: ids.map((globalId) => ({ globalId, status: 'confirmed' })) } };
        }
        return { content: { findings: [{ id: 'f1', severity: 'low', message: 'finding' }] } };
      },
    } });
    const run = engine.create({ sessionId: 's1', goal: 'retain', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    let res = await engine.advance(run);
    res = await engine.submit(res.run, { content: { body: 'report without ids', coverage: [], evidenceRefs: [] } });
    assert.equal(res.action, 'blocked');
    assert.match(res.run.blockReason ?? '', /FINDING_RETENTION_MISSING/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P1-02] benchmark requirement requires an actual benchmark-purpose check', async () => {
  const checks = {
    unit: scriptCheck('unit', 'red-green', 'calc adds'),
    integration: scriptCheck('integration', 'integration', 'integration adds'),
  };
  const f = projectFixture(checks);
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run() { return { content: { body: 'ok' } }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'performance simple', loaded: { id: 'performance', definition: definitionOf('performance') }, risk: 'simple', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    const result = await drive(engine, run, (stage, current) => {
      if (current.cursor.stageId === 'implement' && current.cursor.step === 'red') {
        writeTapCheck(current.root, 'unit', 'calc adds', false);
        writeTapCheck(current.root, 'integration', 'integration adds', true);
        return undefined;
      }
      if (current.cursor.stageId === 'implement' && current.cursor.step === 'green') {
        writeTapCheck(current.root, 'unit', 'calc adds', true);
        return undefined;
      }
      return mainContent(stage, current);
    });
    assert.equal(result.status, 'blocked');
    assert.match(result.blockReason ?? '', /REQUIREMENT_EVIDENCE_MISSING:benchmark/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
