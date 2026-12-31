import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type AgentPort, type ManagedRun, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}
function coverageFor(input: { target: string; changedPaths: readonly string[] }): string[] {
  return [...new Set([...input.changedPaths, ...input.target.split('@').slice(0, 1), 'spec', 'plan'])];
}
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 't08-complex-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'test'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't08@example.test'); git('config', 'user.name', 'T08');
  writeFileSync(path.join(project, 'README.md'), 't08\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  const check = (id: string, phase: 'red-green' | 'integration') => ({
    id, argv: ['node', `test/${id}.mjs`], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0],
    ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure: `${id} adds broken`, testInputs: [`test/${id}.mjs`] } } : {}),
    purpose: 'local-test', phase, dispatchInputs: [`test/${id}.mjs`],
    report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase: `${id} adds` },
  });
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
    task1: check('task1', 'red-green'), task2: check('task2', 'red-green'), integration: check('integration', 'integration'),
  }, null, 2));
  return { root, project, agentDir, git };
}
function tapScript(id: string, assertion = `${id} adds`): string {
  return `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';\nconst ok = (() => { try { return readFileSync(new URL('./${id}.impl', import.meta.url), 'utf8').trim() === 'ok'; } catch { return false; } })();\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/${id}.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - ${assertion}' : 'not ok 1 - ${assertion}\\n# ${assertion} broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
}
function writeTap(root: string, id: string, ok: boolean, assertion = `${id} adds`): void {
  const dir = path.join(root, 'test');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${id}.mjs`), tapScript(id, assertion));
  writeFileSync(path.join(dir, `${id}.impl`), ok ? 'ok' : 'fail');
}
const plan = { tasks: [
  { id: 't1', title: 'task1', brief: 'first task', dependencies: [], ownedPaths: ['README.md'], acceptance: ['a'], checkIds: ['task1'] },
  { id: 't2', title: 'task2', brief: 'second task', dependencies: ['t1'], ownedPaths: ['README.md'], acceptance: ['b'], checkIds: ['task2'] },
] };
function agentPort(calls: string[], options: { mutatePriorOnTask2?: boolean; mutateOwnTestOnGreen?: boolean } = {}): AgentPort {
  let mutated = false;
  let mutatedOwn = false;
  return {
    async run(input) {
      calls.push(`${input.agent}:${input.output.type}:${input.task.slice(0, 40)}`);
      if (input.output.type === 'spec') return { content: { summary: 'design', design: 'body', acceptance: ['a'], risks: [] } };
      if (input.output.type === 'plan') return { content: plan };
      if (input.agent === 'implementer') {
        const taskId = input.task.includes('[t2]') ? 't2' : 't1';
        if (input.task.includes('write failing test')) {
          const file = taskId === 't1' ? 'task1' : 'task2';
          writeTap(input.run.root, file, false);
          return { content: { body: 'red' } };
        }
        if (taskId === 't1') {
          writeTap(input.run.root, 'task1', true);
          if (options.mutateOwnTestOnGreen && !mutatedOwn) {
            mutatedOwn = true;
            const own = path.join(input.run.root, 'test', 'task1.mjs');
            writeFileSync(own, readFileSync(own, 'utf8') + '// weakened during green\n');
          }
        }
        if (taskId === 't2') {
          if (!mutated) {
            mutated = true;
            if (options.mutatePriorOnTask2) {
              const prior = path.join(input.run.root, 'test', 'task1.mjs');
              writeFileSync(prior, readFileSync(prior, 'utf8') + '// weakened assertion\n');
            }
          }
          writeTap(input.run.root, 'task2', true);
          writeTap(input.run.root, 'integration', true);
        }
        return { content: { body: 'green' } };
      }
      return { content: { body: 'ok' } };
    },
  };
}
function reviewer(options: { failStage?: string; failTimes?: number } = {}): ReviewerPort {
  let calls = 0;
  const stageCalls = new Map<string, number>();
  return {
    async review(input) {
      calls += 1;
      const targetCalls = (stageCalls.get(input.stageId) ?? 0) + 1;
      stageCalls.set(input.stageId, targetCalls);
      const failing = input.stageId === options.failStage && targetCalls <= (options.failTimes ?? 1);
      return {
        raw: { version: 1, verdict: failing ? 'fail' : 'pass', dimensions: failing ? { spec: 'fail', quality: 'fail' } : { spec: 'pass', quality: 'pass' }, summary: failing ? 'needs rework' : 'ok', findings: failing ? [{ id: 'f1', severity: 'high', message: 'rework', evidenceRefs: ['README.md'] }] : [], coverage: coverageFor(input), reviewedPackageDigest: input.packageDigest },
        attempt: { runId: 't08', attemptId: `a-${calls}` }, fresh: true,
      };
    },
  };
}
async function drive(engine: WorkflowEngine, run: ManagedRun, hooks: { beforeApprove?: (run: ManagedRun, stageId: string) => void } = {}): Promise<ManagedRun> {
  let result = await engine.advance(run);
  for (let i = 0; i < 120 && result.action !== 'completed' && result.action !== 'blocked'; i += 1) {
    const stage = result.run.stages.find((entry) => entry.id === result.run.cursor.stageId)!;
    if (result.action === 'awaiting-approval') { hooks.beforeApprove?.(result.run, stage.id); result = await engine.approve(result.run, stage.id, result.run.approvalChallenge?.challengeId); continue; }
    if (result.action === 'awaiting-delivery') {
      const artifact = [...result.run.artifacts].reverse().find((entry) => entry.type === 'report' || entry.type === 'document');
      const content = artifact?.content !== null && typeof artifact?.content === 'object' && !Array.isArray(artifact?.content)
        ? (artifact.content as Record<string, unknown>).body
        : undefined;
      const sealed = engine.recordResponseDelivery(result.run.id, { text: typeof content === 'string' ? content : 'report body', messageRef: 'test-delivery', delivered: true });
      if (sealed === undefined) throw new Error('response delivery seal failed');
      result = { run: sealed, action: sealed.status === 'completed' ? 'completed' : 'blocked', ...(sealed.blockReason === undefined ? {} : { reason: sealed.blockReason }) };
      continue;
    }
    if (result.action === 'awaiting-submit' && stage.kind === 'agent' && stage.agent === 'main') {
      const content = stage.output.type === 'requirements' ? { goal: 'g', acceptance: ['a'], scopeProposal: [] } : {};
      result = await engine.submit(result.run, { content });
      continue;
    }
    if (result.action === 'awaiting-submit' && stage.kind === 'agent' && stage.agent !== 'main') {
      result = await engine.advance(result.run);
      continue;
    }
    if (result.action === 'awaiting-submit' && stage.kind === 'task-loop' && stage.strategy === 'serial-sdd') { result = await engine.advance(result.run); continue; }
    throw new Error(`unexpected ${result.action} ${stage.id}/${result.run.cursor.step}`);
  }
  return result.run;
}

test('[T08] spec-review and plan-review failures return to their producers without invoking writers or premature approvals', async () => {
  const f = fixture();
  try {
    const specCalls: string[] = [];
    const specEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer({ failStage: 'spec-review' }), agentPort: agentPort(specCalls) });
    const specRun = await drive(specEngine, specEngine.create({ sessionId: 's', goal: 'spec fail', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] }));
    assert.equal(specRun.status, 'completed', specRun.blockReason);
    assert.equal(specCalls.filter((entry) => entry.startsWith('architect:')).length, 2);
    assert.ok(specCalls.filter((entry) => entry.startsWith('implementer:')).length >= 4);

    const planCalls: string[] = [];
    const planEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer({ failStage: 'plan-review' }), agentPort: agentPort(planCalls) });
    const planRun = await drive(planEngine, planEngine.create({ sessionId: 's', goal: 'plan fail', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] }));
    assert.equal(planRun.status, 'completed', planRun.blockReason);
    assert.equal(planCalls.filter((entry) => entry.startsWith('planner:')).length, 2);
    assert.equal(planRun.approvals.filter((entry) => entry.target === 'plan').length, 1);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T08] post-approval artifact mutation blocks and custom approval reject routes through artifact producer', async () => {
  const f = fixture();
  try {
    const calls: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agentPort(calls) });
    const run = engine.create({ sessionId: 's', goal: 'tamper', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] });
    let result = await engine.advance(run);
    result = await engine.submit(result.run, { content: { goal: 'tamper', acceptance: ['a'], scopeProposal: [] } });
    result = await engine.approve(result.run, 'spec-approve', result.run.approvalChallenge?.challengeId);
    assert.equal(result.action, 'awaiting-approval', JSON.stringify({ action: result.action, stage: result.run.cursor, reason: result.reason }));
    const specArtifact = result.run.artifacts.find((entry) => entry.id === 'spec')!;
    (specArtifact as { content: unknown }).content = { summary: 'tampered', design: 'body', acceptance: ['a'], risks: [] };
    result = await engine.approve(result.run, 'plan-approve', result.run.approvalChallenge?.challengeId);
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /APPROVAL_ARTIFACT_TAMPERED/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  const custom = fixture();
  try {
    const yaml = `version: 3\nid: custom-approval\nname: Custom\ndescription: custom\nexecution: managed\naccess: write\ndelivery: code\nrisk: { minimum: complex }\nvariants:\n  complex:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: spec, kind: agent, agent: architect, task: spec, output: { id: spec, type: spec }, inputs: [req] }\n      - { id: spec-review, kind: review, agent: reviewer, target: spec }\n      - { id: approve-spec, kind: approval, target: spec }\n      - { id: plan, kind: agent, agent: planner, task: plan, output: { id: plan, type: plan }, inputs: [spec] }\n      - { id: plan-review, kind: review, agent: reviewer, target: plan }\n      - { id: approve-plan, kind: approval, target: plan }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n`;
    const definition = validateWorkflowDefinition(parseWorkflowYaml(yaml)) as ManagedDefinition;
    const calls: string[] = [];
    const engine = new WorkflowEngine({ agentDir: custom.agentDir, reviewer: reviewer(), agentPort: agentPort(calls) });
    const run = engine.create({ sessionId: 's', goal: 'reject', loaded: { id: 'custom-approval', definition }, risk: 'complex', root: custom.project, allowedPaths: ['README.md', 'test/**'] });
    let result = await engine.advance(run);
    result = await engine.submit(result.run, { content: { goal: 'reject', acceptance: ['a'], scopeProposal: [] } });
    assert.equal(result.action, 'awaiting-approval', JSON.stringify({ action: result.action, stage: result.run.cursor, reason: result.reason }));
    const rejected = await engine.reject(result.run, 'approve-spec');
    assert.equal(rejected.action, 'awaiting-submit');
    assert.equal(rejected.run.cursor.stageId, 'spec');
  } finally { rmSync(custom.root, { recursive: true, force: true }); }
});

test('[T08/H5/Q12] serial-sdd Green input change returns to Red and completes after rebuilding baseline', async () => {
  const f = fixture();
  try {
    const calls: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agentPort(calls, { mutateOwnTestOnGreen: true }) });
    const run = await drive(engine, engine.create({ sessionId: 's', goal: 'serial regression', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] }));
    assert.equal(run.status, 'completed', run.blockReason);
    assert.ok(run.checkRecords.filter((record) => record.phase === 'red' && record.checkId === 'task1' && record.passed).length >= 2);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[P1-03] plan acceptance evidence requires current task binding instead of plan coverage only', async () => {
  const f = fixture();
  try {
    const calls: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agentPort(calls) });
    const run = await drive(engine, engine.create({ sessionId: 's', goal: 'acceptance binding', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] }));
    assert.equal(run.status, 'completed', run.blockReason);
    const state = engine.load(run.id)!;
    state.status = 'running';
    state.cursor = { ...state.cursor, step: 'enter' };
    delete state.terminal;
    delete state.acceptanceEvidence;
    state.taskBindings = [];
    const result = await engine.advance(state);
    assert.notEqual(result.action, 'completed');
    assert.match(result.run.blockReason ?? result.reason ?? '', /ACCEPTANCE_EVIDENCE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T08] later task modifying prior test inputs invalidates prior evidence and reruns Red/Green from earliest affected task', async () => {
  const f = fixture();
  try {
    const calls: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: reviewer(), agentPort: agentPort(calls, { mutatePriorOnTask2: true }) });
    const run = await drive(engine, engine.create({ sessionId: 's', goal: 'regression', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'test/**'] }));
    assert.equal(run.status, 'completed', run.blockReason);
    assert.ok(calls.filter((entry) => entry.startsWith('implementer:') && entry.includes('task1') === false && entry.includes('write failing test')).length >= 2);
    assert.ok(run.taskBindings.some((entry) => entry.taskId === 't1'));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
