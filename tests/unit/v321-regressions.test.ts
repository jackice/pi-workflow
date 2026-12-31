import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeTestHost } from '../e2e/host-helpers.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';
import { WorkflowEngine, type AgentPort, type AgentResult } from '../../src/workflow/engine.ts';
import { Journal } from '../../src/workflow/journal.ts';
import { createEventTransport } from '../../src/workflow/host.ts';

function definitionOf(id: string): ManagedDefinition {
  return validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
}
function projectFixture(): { root: string; project: string; agentDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'v321-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'v321@example.test'); git('config', 'user.name', 'V321');
  writeFileSync(path.join(project, 'README.md'), 'fixture\n');
  git('add', '.'); git('commit', '-q', '-m', 'base');
  return { root, project, agentDir };
}
function runDirs(agentDir: string): string[] {
  const dir = path.join(agentDir, 'workflows', 'v3', 'runs');
  return existsSync(dir) ? readdirSync(dir) : [];
}
const reportContent = { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] };

test('[v321 P0-01] polite code-change requests route to managed workflow instead of Native', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  for (const text of ['Can you fix the bug in src/app.ts?', '能否修复 src/app.ts 的缺陷']) {
    host.input('rpc', text);
    const result = await host.before();
    assert.match(String(result?.systemPrompt ?? ''), /Workflow Auto routing/u, text);
  }
});

test('[v321 P0-02] concurrent select admits only one run', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.ctx.ui = { notify() {}, setStatus() {}, async select() { await new Promise((resolve) => setTimeout(resolve, 30)); return 'approve'; } };
  host.start(true);
  host.input('rpc', 'investigate concurrency');
  const first = host.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate concurrency' });
  const second = host.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate concurrency' });
  const [a, b] = await Promise.all([first, second]);
  const ok = [a, b].filter((entry) => entry.isError !== true);
  assert.equal(ok.length, 1, JSON.stringify([a.content[0].text, b.content[0].text]));
  assert.equal(runDirs(host.agentDir).length, 1);
});

test('[v321 P0-02] session change during activation does not create a run in the new session', async () => {
  let currentSession = 'session-a';
  let releaseRoles!: () => void;
  const rolesGate = new Promise<void>((resolve) => { releaseRoles = resolve; });
  const host = makeTestHost({ settings: { mode: 'auto' }, deps: { roleRegistry: async () => { await rolesGate; return ['reviewer']; } } });
  host.ctx.sessionManager = { getSessionId: () => currentSession, getLeafId: () => 'leaf-1' };
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'auto', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  host.input('rpc', 'investigate session switch');
  const pending = host.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate session switch', risk: 'standard' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  currentSession = 'session-b';
  await host.handlers.get('session_start')?.({}, host.ctx);
  releaseRoles();
  const result = await pending;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /SESSION_CHANGED|REQUEST_CHANGED/u);
  assert.equal(runDirs(host.agentDir).length, 0);
});

test('[v321 P0-03] cancelling while an agent is inflight prevents the late result from completing or mutating the run', async () => {
  const f = projectFixture();
  try {
    let resolveAgent!: (value: AgentResult) => void;
    const port: AgentPort = {
      async run() {
        return await new Promise<AgentResult>((resolve) => { resolveAgent = resolve; });
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: ['README.md'] });
    const advance = engine.advance(run);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cancel = await engine.cancelWithWorkspace(run, 'user_cancel');
    assert.equal(cancel.run.cancelIntent?.reason, 'user_cancel');
    resolveAgent({ content: reportContent });
    await advance;
    const saved = engine.load(run.id)!;
    assert.equal(saved.status, 'cancelled', saved.blockReason);
    assert.equal(saved.artifacts.length, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P1-01] agent effect operationId is shared with AgentPort', async () => {
  const f = projectFixture();
  try {
    let observed: { input?: string; inflight?: string } = {};
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: {
      async run(input) {
        observed = { ...(input.operationId === undefined ? {} : { input: input.operationId }), ...(input.run.inflight === undefined ? {} : { inflight: input.run.inflight.operationId }) };
        return { content: reportContent };
      },
    } });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: ['README.md'] });
    await engine.advance(run);
    assert.ok(observed.input);
    assert.equal(observed.input, observed.inflight);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P1-02] recover refuses a run owned by another session', async () => {
  const f = projectFixture();
  try {
    const host = makeTestHost({ deps: {} });
    const engine = new WorkflowEngine({ agentDir: host.agentDir });
    const foreign = engine.create({ sessionId: 'other-session', goal: 'secret', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: host.project, allowedPaths: [] });
    host.start(true);
    await host.command('recover', foreign.id);
    assert.ok(host.notifications.some((entry) => /RUN_SESSION_MISMATCH/u.test(entry)), host.notifications.join('\n'));
    assert.equal(engine.load(foreign.id)?.goal, 'secret');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P0-04] custom independent-review requirement without review stage is rejected', () => {
  const yaml = `version: 3
id: custom-review-probe
name: Probe
description: probe
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: [independent-review]
    stages:
      - { id: analysis, kind: agent, agent: main, task: analyze, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(yaml)), /independent-review/u);
});

test('[v321 P1-03] response delivery rejects appended content and aborted messages', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step = await engine.advance(run);
    engine.recordObservedEvidence(step.run, ['README.md']);
    step = await engine.submit(step.run, { content: reportContent });
    assert.equal(step.action, 'awaiting-delivery');
    const appended = engine.recordResponseDelivery(step.run.id, { text: 'report body\ncontradictory appendix', messageRef: 'm1', delivered: true });
    assert.equal(appended?.status, 'blocked');
    assert.match(appended?.blockReason ?? '', /RESPONSE_CONTENT_MISMATCH/u);

    const run2 = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step2 = await engine.advance(run2);
    engine.recordObservedEvidence(step2.run, ['README.md']);
    step2 = await engine.submit(step2.run, { content: reportContent });
    const aborted = engine.recordResponseDelivery(step2.run.id, { text: 'report body', messageRef: 'm2', delivered: true, stopReason: 'aborted' });
    assert.equal(aborted?.status, 'blocked');
    assert.match(aborted?.blockReason ?? '', /DELIVERY_ABORTED|CONTENT_MISMATCH/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P1-04] Investigation report without coverage or evidenceRefs cannot complete', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { body: 'report body', coverage: [], evidenceRefs: [] } });
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /EVIDENCE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P1-05] role preflight checks only the compiled variant roles', async () => {
  const host = makeTestHost({ deps: { roleRegistry: ['reviewer', 'editorial-reviewer'] } });
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  await host.command('use', 'writing');
  host.input('rpc', '写一篇关于测试的文章');
  const result = await host.before();
  assert.match(String(result?.systemPrompt ?? ''), /Workflow: writing \(explicit\)/u);
});

test('[v321 P1-07] tampered checkpoint state is rejected', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v321-journal-'));
  try {
    const journal = new Journal(root);
    const state = { id: 'run-1', status: 'running' };
    journal.append({ type: 'RUN_CREATED', runId: 'run-1' }, state);
    journal.checkpoint(state, { durable: false });
    const file = path.join(root, 'state.json');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
    parsed.state.status = 'completed';
    writeFileSync(file, JSON.stringify(parsed));
    assert.throws(() => new Journal(root).restore(), /JOURNAL_CHECKPOINT_MISMATCH/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('[v321 P1-08] approval is bound to the challenge digest shown when stage entered', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'write response', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'standard', root: f.project, allowedPaths: ['.'], target: 'response' });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { body: 'research', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    step = await engine.submit(step.run, { content: { body: 'outline', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval');
    const outline = step.run.artifacts.find((entry) => entry.id === 'outline')!;
    const tamperedContent = { body: 'tampered outline', coverage: ['README.md'], evidenceRefs: ['README.md'] };
    const tamperedDigest = (await import('node:crypto')).createHash('sha256').update(JSON.stringify(tamperedContent)).digest('hex');
    // Simulate a recovered/tampered state where content and stored digest were both replaced after the prompt.
    const raw = step.run as unknown as { artifacts: Array<Record<string, unknown>> };
    const idx = raw.artifacts.findIndex((entry) => entry.id === 'outline');
    raw.artifacts[idx] = { ...raw.artifacts[idx], content: tamperedContent, digest: tamperedDigest };
    const approved = await engine.approve(step.run, 'outline-approval', step.run.approvalChallenge?.challengeId);
    assert.equal(approved.action, 'blocked');
    assert.match(approved.run.blockReason ?? '', /APPROVAL_CHALLENGE_MISMATCH|APPROVAL_ARTIFACT_DRIFT/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321 P1-09] Writing deliver-file declaration is main-executed and polish prompt is consistent', () => {
  const def = definitionOf('writing');
  for (const risk of ['standard', 'complex'] as const) {
    const deliver = def.variants[risk]!.stages.find((stage) => stage.id === 'deliver-file');
    assert.ok(deliver && deliver.kind === 'task-loop');
    assert.equal(deliver.agent, 'main', `${risk} deliver-file must match main inline document execution`);
  }
});

test('[v321 P1-06] event transport unsubscribes reply listener after request settles', async () => {
  const listeners = new Map<string, Set<(data: unknown) => unknown>>();
  const events = {
    on(name: string, handler: (data: unknown) => unknown) {
      const set = listeners.get(name) ?? new Set();
      set.add(handler);
      listeners.set(name, set);
      return () => { set.delete(handler); };
    },
    emit(name: string, data: unknown) {
      for (const handler of [...(listeners.get(name) ?? [])]) handler(data);
    },
  };
  const pi = {
    on() {}, registerCommand() {}, registerTool() {},
    events: {
      on: events.on,
      emit(name: string, data: unknown) {
        if (name === 'jackice:subagents:v2:request') {
          const envelope = data as { callId: string };
          queueMicrotask(() => events.emit(`jackice:subagents:v2:reply:${envelope.callId}`, { v: 2, callId: envelope.callId, ok: true, result: {} }));
          return;
        }
        events.emit(name, data);
      },
    },
  };
  const transport = createEventTransport(pi as never);
  assert.ok(transport);
  await transport.request('hello', {});
  assert.equal([...listeners.values()].reduce((sum, set) => sum + set.size, 0), 0);
});

test('[v321 P0-04] completion rejects a run whose required independent review evidence is missing', async () => {
  const f = projectFixture();
  try {
    const yaml = `version: 3
id: custom-review-evidence-probe
name: Probe
description: probe
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: [independent-review]
    stages:
      - { id: analysis, kind: agent, agent: main, task: analyze, output: { id: report, type: report } }
      - { id: verify, kind: review, agent: reviewer, target: report }
      - { id: done, kind: complete }
`;
    const definition = validateWorkflowDefinition(parseWorkflowYaml(yaml));
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: { async review(input) { return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['report'], reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: `a-${Date.now()}` }, fresh: true }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'analyze', loaded: { id: definition.id, definition }, risk: 'complex', root: f.project, allowedPaths: [] });
    const raw = run as unknown as { stages: unknown[] };
    raw.stages = raw.stages.filter((stage) => (stage as { kind?: string }).kind !== 'review');
    let step = await engine.advance(run);
    engine.recordObservedEvidence(step.run, ['README.md']);
    step = await engine.submit(step.run, { content: reportContent });
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /REQUIREMENT_EVIDENCE_MISSING:independent-review/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r2 P0-01] session switch while first subagent is running cannot bind run to new session', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' }, deps: { roleRegistry: ['investigator'], agentPort: { async run() { return await new Promise<AgentResult>((resolve) => { (globalThis as any).__lateAgent = resolve; }); } } } });
  writeFileSync(path.join(host.project, 'README.md'), 'fixture\n');
  let currentSession = 'session-a';
  host.ctx.sessionManager = { getSessionId: () => currentSession, getLeafId: () => 'leaf-1' };
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'auto', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  host.input('rpc', 'investigate long task');
  const pending = host.tool({ action: 'select', workflowId: 'investigation', risk: 'standard', goal: 'investigate long task' });
  await new Promise((resolve) => setTimeout(resolve, 15));
  currentSession = 'session-b';
  await host.handlers.get('session_start')?.({}, host.ctx);
  (globalThis as any).__lateAgent({ content: reportContent });
  const result = await pending;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /SESSION_CHANGED/u);
  const submit = await host.tool({ action: 'submit', content: reportContent });
  assert.equal(submit.isError, true);
  assert.match(submit.content[0].text, /no active managed workflow run/u);
  const runs = runDirs(host.agentDir);
  assert.equal(runs.length, 1);
  const engine = new WorkflowEngine({ agentDir: host.agentDir });
  assert.equal(engine.load(runs[0]!)?.sessionId, 'session-a');
});

test('[v321-r2 P0-02] stale engine instance cannot overwrite persisted cancel intent', async () => {
  const f = projectFixture();
  try {
    let resolveAgent!: (value: AgentResult) => void;
    const port: AgentPort = { async run() { return await new Promise<AgentResult>((resolve) => { resolveAgent = resolve; }); } };
    const engineA = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
    const engineB = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engineA.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: ['README.md'] });
    const advance = engineA.advance(run);
    await new Promise((resolve) => setTimeout(resolve, 15));
    const latest = engineB.load(run.id)!;
    const cancelled = await engineB.cancelWithWorkspace(latest, 'user_cancel');
    assert.ok(cancelled.run.cancelIntent);
    resolveAgent({ content: reportContent });
    await advance;
    const finalState = engineB.load(run.id)!;
    assert.notEqual(finalState.status, 'completed');
    assert.equal(finalState.cancelIntent?.reason, 'user_cancel');
    assert.equal(finalState.artifacts.length, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r2 P1-01] Auto routing handles polite question frames and Chinese request frames', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  for (const text of ['Would you fix the bug?', 'How about fixing this bug for me?', '请问能不能帮我修改代码']) {
    host.input('rpc', text);
    const result = await host.before();
    assert.match(String(result?.systemPrompt ?? ''), /Workflow Auto routing/u, text);
  }
});

test('[v321-r2 P1-04] delivery accepts host messages without id but rejects non-success stop reasons', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const prepare = async () => {
      const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
      let step = await engine.advance(run);
      engine.recordObservedEvidence(step.run, ['README.md']);
    step = await engine.submit(step.run, { content: reportContent });
      return step.run.id;
    };
    const noId = engine.recordResponseDelivery(await prepare(), { text: 'report body', messageRef: 'leaf-fallback', delivered: true });
    assert.equal(noId?.status, 'completed', noId?.blockReason);
    for (const stopReason of ['length', 'toolUse']) {
      const blocked = engine.recordResponseDelivery(await prepare(), { text: 'report body', messageRef: 'm1', delivered: true, stopReason });
      assert.equal(blocked?.status, 'blocked', stopReason);
      assert.match(blocked?.blockReason ?? '', /STOP_REASON|DELIVERY/u, stopReason);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r2 P1-05] Investigation rejects evidenceRefs that do not exist or look like bare identifiers', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { body: 'All claims verified.', coverage: ['x'], evidenceRefs: ['nonexistent-fake-source'] } });
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /EVIDENCE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r2 P1-06] legacy checkpoint with only updatedAt drift remains readable', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v321-journal-legacy-'));
  try {
    const journal = new Journal(root);
    const appended = { id: 'run-old', status: 'running', updatedAt: 1 };
    journal.append({ type: 'RUN_CREATED', runId: 'run-old' }, appended);
    journal.checkpoint({ ...appended, updatedAt: 2 }, { durable: false });
    // 模拟旧版本 checkpoint（无 stateHash）仅时间戳更新的历史格式。
    const checkpointFile = path.join(root, 'state.json');
    const legacy = JSON.parse(readFileSync(checkpointFile, 'utf8')) as Record<string, unknown>;
    delete legacy.stateHash;
    writeFileSync(checkpointFile, JSON.stringify(legacy));
    const restored = journal.restore();
    assert.equal((restored.state as { id?: string }).id, 'run-old');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('[v321-r2 P1-03] review effect operationId is shared with ReviewerPort', async () => {
  const f = projectFixture();
  try {
    let observed: { op?: string; inflight?: string } = {};
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: {
      async review(input) {
        observed = { ...(input.operationId === undefined ? {} : { op: input.operationId }), ...(input.run.inflight === undefined ? {} : { inflight: input.run.inflight.operationId }) };
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['review-input'], reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'r', attemptId: 'a1' }, fresh: true };
      },
    } });
    const run = engine.create({ sessionId: 's1', goal: 'review', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'simple', root: f.project, allowedPaths: [] });
    await engine.advance(run);
    assert.ok(observed.op);
    assert.equal(observed.op, observed.inflight);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r2 P1-03] recover consults Runtime getByOperation for an inflight operation', async () => {
  const f = projectFixture();
  try {
    const calls: Array<{ operationId: string; ownerRef?: string }> = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, operationLookup: { async getByOperation(operationId, ownerRef) { calls.push({ operationId, ...(ownerRef === undefined ? {} : { ownerRef }) }); return { state: 'found' }; } } });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const settled = engine.load(run.id)!;
    settled.inflight = { kind: 'agent', operationId: 'op-found', stageId: 'analysis', startedAt: Date.now() };
    new Journal(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id)).append({ type: 'SIMULATE_INFLIGHT' }, settled);
    const recovered = await engine.recover(run.id);
    assert.deepEqual(calls, [{ operationId: 'op-found', ownerRef: 's1' }]);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.reason ?? '', /RECONCILE_REQUIRED:agent:op-found:found/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r2 P1-04] host accepts a normal assistant reply without message id and rejects bad stop reasons', async () => {
  const host = makeTestHost();
  writeFileSync(path.join(host.project, 'README.md'), 'fixture\n');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  await host.command('use', 'investigation');
  host.input('rpc', 'investigate facts');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  let step = await host.tool({ action: 'submit', content: reportContent });
  assert.equal(step.isError ?? false, false);
  const firstRunId = String((JSON.parse(step.content[0].text) as { runId: string }).runId);
  let state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', firstRunId, 'state.json'), 'utf8')).state as Record<string, any>;
  assert.equal(state.status, 'finalizing');
  host.handlers.get('message_end')?.({ message: { role: 'assistant', content: [{ type: 'text', text: 'report body' }] } }, host.ctx);
  state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', firstRunId, 'state.json'), 'utf8')).state as Record<string, any>;
  assert.equal(state.status, 'completed', state.blockReason);
  // A second run with stopReason=length must fail delivery.
  await host.command('use', 'investigation');
  host.input('rpc', 'investigate again');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  const secondStep = await host.tool({ action: 'submit', content: reportContent });
  const secondRunId = String((JSON.parse(secondStep.content[0].text) as { runId: string }).runId);
  host.handlers.get('message_end')?.({ message: { role: 'assistant', content: [{ type: 'text', text: 'report body' }], stopReason: 'length' } }, host.ctx);
  state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', secondRunId, 'state.json'), 'utf8')).state as Record<string, any>;
  assert.equal(state.status, 'blocked');
  assert.match(state.blockReason ?? '', /STOP_REASON|DELIVERY/u);
});

test('[v321-r2 P1-07] projection is published while a subagent effect is in flight', async () => {
  let resolveAgent!: (value: AgentResult) => void;
  const host = makeTestHost({ settings: { mode: 'auto' }, deps: { roleRegistry: ['investigator'], agentPort: { async run() { return await new Promise<AgentResult>((resolve) => { resolveAgent = resolve; }); } } } });
  writeFileSync(path.join(host.project, 'README.md'), 'fixture\n');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'auto', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  const projections: Array<Record<string, unknown>> = [];
  host.pi.events = { emit(name: string, data: unknown) { if (name === 'workflow:projection:v2') projections.push(data as Record<string, unknown>); } };
  host.input('rpc', 'investigate long task');
  const pending = host.tool({ action: 'select', workflowId: 'investigation', risk: 'standard', goal: 'investigate long task' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(projections.some((entry) => entry.status === 'running'), JSON.stringify(projections));
  resolveAgent({ content: reportContent });
  await pending;
});

test('[v321-r2 P1-08] approval rejects a mismatched challenge id', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'write response', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'standard', root: f.project, allowedPaths: ['.'], target: 'response' });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { body: 'research', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    step = await engine.submit(step.run, { content: { body: 'outline', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(step.action, 'awaiting-approval');
    assert.ok(step.run.approvalChallenge?.challengeId);
    const wrong = await engine.approve(step.run, 'outline-approval', 'wrong-challenge');
    assert.equal(wrong.action, 'blocked');
    assert.match(wrong.run.blockReason ?? '', /APPROVAL_CHALLENGE_MISMATCH/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r3 P0-02] session_start auto-recovery result cannot bind to a newer session', async () => {
  let releaseLookup!: () => void;
  const lookupGate = new Promise<void>((resolve) => { releaseLookup = resolve; });
  let lookupStarted!: () => void;
  const startedGate = new Promise<void>((resolve) => { lookupStarted = resolve; });
  const host = makeTestHost({ deps: { operationLookup: { async getByOperation() { lookupStarted(); await lookupGate; return { state: 'found' }; } } } });
  let currentSession = 'session-a';
  host.ctx.sessionManager = { getSessionId: () => currentSession, getLeafId: () => 'leaf-a' };
  const setupEngine = new WorkflowEngine({ agentDir: host.agentDir });
  const run = setupEngine.create({ sessionId: 'session-a', goal: 'recover me', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: host.project, allowedPaths: [] });
  const settled = setupEngine.load(run.id)!;
  settled.status = 'running';
  settled.inflight = { kind: 'agent', operationId: 'op-auto-recover', stageId: 'analysis', startedAt: Date.now() };
  new Journal(path.join(host.agentDir, 'workflows', 'v3', 'runs', run.id)).append({ type: 'SIMULATE_INFLIGHT' }, settled);
  const startA = host.start(true);
  await startedGate;
  currentSession = 'session-b';
  await host.handlers.get('session_start')?.({}, host.ctx);
  releaseLookup();
  await startA;
  host.input('rpc', 'new session request');
  const submit = await host.tool({ action: 'submit', content: reportContent });
  assert.equal(submit.isError, true);
  assert.match(submit.content[0].text, /no active managed workflow run/u);
});

test('[v321-r3 P0-03] fanout recovery reconciles every child operation for the Pi session owner', async () => {
  const f = projectFixture();
  try {
    const calls: Array<{ operationId: string; ownerRef?: string }> = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, operationLookup: { async getByOperation(operationId, ownerRef) {
      calls.push({ operationId, ...(ownerRef === undefined ? {} : { ownerRef }) });
      return { state: operationId.endsWith(':member:1') ? 'found' : 'proven_absent' };
    } } });
    const run = engine.create({ sessionId: 'pi-session-x', goal: 'fanout', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const state = engine.load(run.id)!;
    state.status = 'blocked';
    state.cancelIntent = { reason: 'user_cancel', requestedAt: Date.now() };
    state.inflight = { kind: 'fanout', operationId: 'op-parent', stageId: 'collect', startedAt: Date.now(), childOperations: [
      { operationId: 'op-parent:member:0', kind: 'fanout-member', taskIndex: 0 },
      { operationId: 'op-parent:member:1', kind: 'fanout-member', taskIndex: 1 },
      { operationId: 'op-parent:verifier', kind: 'fanout-verifier' },
    ] };
    new Journal(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id)).append({ type: 'SIMULATE_FANOUT_INFLIGHT' }, state);
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.reason ?? '', /op-parent:member:1:found/u);
    assert.deepEqual(calls.map((entry) => entry.operationId), ['op-parent:member:0', 'op-parent:member:1', 'op-parent:verifier']);
    assert.ok(calls.every((entry) => entry.ownerRef === 'pi-session-x'));
    const saved = engine.load(run.id)!;
    assert.equal(saved.status, 'blocked');
    assert.equal(saved.cancelIntent?.reason, 'user_cancel');
    assert.ok(saved.inflight !== undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r3 P1-01] Investigation rejects reserved/invalid external evidence URLs', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step = await engine.advance(run);
    step = await engine.submit(step.run, { content: { body: 'All claims verified.', coverage: ['x'], evidenceRefs: ['https://example.invalid/nonexistent'] } });
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /EVIDENCE_REF_UNVERIFIED/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r3 P0-01] stale commit lock from a dead process is cleared and persist releases its lock', () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    writeFileSync(path.join(dir, 'commit.lock'), JSON.stringify({ pid: 9999999, startedAt: Date.now() - 60000 }));
    const latest = engine.load(run.id)!;
    const result = engine.cancel(latest, 'user_cancel');
    assert.equal(result.action, 'cancelled');
    assert.equal(existsSync(path.join(dir, 'commit.lock')), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r3 P1-02] failed delivery receipt records readback=false', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step = await engine.advance(run);
    engine.recordObservedEvidence(step.run, ['README.md']);
    step = await engine.submit(step.run, { content: reportContent });
    const failed = engine.recordResponseDelivery(step.run.id, { text: 'wrong', messageRef: 'm1', delivered: true });
    assert.equal(failed?.status, 'blocked');
    assert.equal(failed?.deliveryReceipt?.readback, false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r4 P0-01] live lock is never reclaimed by age and lock release is ownership-checked', () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, commitLockTimeoutMs: 60 });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const lockPath = path.join(dir, 'commit.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'other-owner', startedAt: Date.now() - 120000 }));
    const latest = engine.load(run.id)!;
    assert.throws(() => engine.cancel(latest, 'user_cancel'), /RUN_COMMIT_LOCK_TIMEOUT/u);
    assert.equal(existsSync(lockPath), true);
    assert.equal(engine.load(run.id)?.status, 'ready');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r5 P0-03] live commit lock fails fast without blocking the event loop', () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, commitLockTimeoutMs: 30000 });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const lockPath = path.join(dir, 'commit.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'other-owner', startedAt: Date.now() }));
    const startedAt = Date.now();
    assert.throws(() => engine.cancel(engine.load(run.id)!, 'user_cancel'), /RUN_COMMIT_LOCK_TIMEOUT/u);
    assert.ok(Date.now() - startedAt < 1000);
    assert.equal(existsSync(lockPath), true);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r4 P0-02] cancel/recover does not confirm cancellation before delayed Runtime admission, and gate blocks late delegate', async () => {
  const f = projectFixture();
  try {
    let releaseAgent!: () => void;
    const agentGate = new Promise<void>((resolve) => { releaseAgent = resolve; });
    let admissions = 0;
    const engineA = new WorkflowEngine({ agentDir: f.agentDir, agentPort: {
      async run(input) {
        await agentGate;
        if (input.authorizeOperation === undefined) { admissions += 1; return { content: reportContent }; }
        if (!(await input.authorizeOperation())) throw Object.assign(new Error('OPERATION_CANCELLED'), { code: 'OPERATION_CANCELLED' });
        admissions += 1;
        return { content: reportContent };
      },
    } });
    const engineB = new WorkflowEngine({ agentDir: f.agentDir, operationLookup: { async getByOperation() { return { state: 'proven_absent' }; } } });
    const run = engineA.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: ['README.md'] });
    const advancing = engineA.advance(run);
    await new Promise((resolve) => setTimeout(resolve, 15));
    const cancelled = await engineB.cancelWithWorkspace(engineB.load(run.id)!, 'user_cancel');
    assert.equal(cancelled.action, 'blocked');
    const recovered = await engineB.recover(run.id);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.reason ?? '', /absent_unconfirmed/u);
    assert.notEqual(engineB.load(run.id)?.status, 'cancelled');
    releaseAgent();
    await advancing;
    assert.equal(admissions, 0);
    const finalState = engineB.load(run.id)!;
    assert.equal(finalState.status, 'cancelled');
    assert.equal(finalState.inflight, undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r5 P1-02] found operation converges through cancel, wait, and cleanup receipts', async () => {
  const f = projectFixture();
  try {
    const calls: string[] = [];
    const engine = new WorkflowEngine({
      agentDir: f.agentDir,
      operationLookup: {
        async getByOperation(operationId) {
          calls.push(`lookup:${operationId}`);
          return { state: 'found', receipt: { members: [{ index: 0, ref: { runId: 'run-1', attemptId: 'attempt-1' } }] } };
        },
        async cancel(ref, commandId) { calls.push(`cancel:${ref.runId}:${commandId.length > 0}`); return { state: 'cancelling' }; },
        async wait(ref) { calls.push(`wait:${ref.runId}/${ref.attemptId}`); return { state: 'cancelled', runId: ref.runId, attemptId: ref.attemptId }; },
        async confirmCleanup(ref) { calls.push(`cleanup:${ref.runId}/${ref.attemptId}`); return { cleanup: 'confirmed' }; },
      },
    });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const state = engine.load(run.id)!;
    state.status = 'blocked';
    state.cancelIntent = { reason: 'user_cancel', requestedAt: Date.now() };
    state.inflight = { kind: 'agent', operationId: 'op-found-clean', stageId: 'analysis', startedAt: Date.now() };
    new Journal(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id)).append({ type: 'SIMULATE_CLEANABLE_INFLIGHT' }, state);
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'cancelled');
    assert.equal(engine.load(run.id)?.status, 'cancelled');
    assert.equal(engine.load(run.id)?.inflight, undefined);
    assert.deepEqual(calls, ['lookup:op-found-clean', 'cancel:run-1:true', 'wait:run-1/attempt-1', 'cleanup:run-1/attempt-1']);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r4 P1-01] legacy Fanout without childOperations derives and reconciles every child operation', async () => {
  const f = projectFixture();
  try {
    const calls: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, operationLookup: { async getByOperation(operationId) { calls.push(operationId); return { state: 'proven_absent' }; } } });
    const run = engine.create({ sessionId: 'pi-legacy', goal: 'fanout', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const state = engine.load(run.id)!;
    state.status = 'blocked';
    state.cancelIntent = { reason: 'user_cancel', requestedAt: Date.now() };
    state.inflight = { kind: 'fanout', operationId: 'legacy-parent', stageId: 'collect', startedAt: Date.now() };
    new Journal(path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id)).append({ type: 'SIMULATE_LEGACY_FANOUT_INFLIGHT' }, state);
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'blocked');
    assert.deepEqual(calls, ['legacy-parent:member:0', 'legacy-parent:member:1', 'legacy-parent:verifier']);
    assert.match(recovered.reason ?? '', /absent_unconfirmed/u);
    assert.notEqual(engine.load(run.id)?.status, 'cancelled');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r4 P0-01] two fanout members can pass admission and run in parallel', async () => {
  const f = projectFixture();
  try {
    let active = 0;
    let maxActive = 0;
    let releaseMembers!: () => void;
    const bothStarted = new Promise<void>((resolve) => { releaseMembers = resolve; });
    const seenOperationIds: string[] = [];
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: {
      async run(input) {
        if (input.operationId !== undefined) seenOperationIds.push(input.operationId);
        if (input.authorizeOperation !== undefined && !(await input.authorizeOperation())) throw new Error('OPERATION_CANCELLED');
        if (input.task.startsWith('verify findings')) {
          const ids = input.task.replace('verify findings ', '').split(',').map((entry) => entry.trim()).filter(Boolean);
          return { content: { results: ids.map((globalId) => ({ globalId, status: 'confirmed' })) } };
        }
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (active === 2) releaseMembers();
        await bothStarted;
        active -= 1;
        return { content: { findings: [{ id: 'f1', severity: 'low', message: 'finding' }] } };
      },
    } });
    const run = engine.create({ sessionId: 's1', goal: 'fanout', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const result = await engine.advance(run);
    assert.equal(maxActive, 2);
    assert.equal(result.action, 'awaiting-submit');
    assert.equal(result.run.blockReason, undefined);
    assert.equal(seenOperationIds.length, 3);
    for (const id of seenOperationIds) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r4 P0-03] Runtime timeout retains inflight and cancellation stays blocked', async () => {
  const f = projectFixture();
  try {
    let gateCalls = 0;
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: {
      async run(input) {
        if (input.authorizeOperation !== undefined) { assert.equal(await input.authorizeOperation(), true); gateCalls += 1; }
        throw Object.assign(new Error('runtime timeout: delegate'), { code: 'UNAVAILABLE' });
      },
    } });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'standard', root: f.project, allowedPaths: ['README.md'] });
    const result = await engine.advance(run);
    assert.equal(result.action, 'blocked');
    assert.equal(gateCalls, 1);
    const blocked = engine.load(run.id)!;
    assert.ok(blocked.inflight !== undefined);
    assert.equal(blocked.status, 'blocked');
    const cancel = await engine.cancelWithWorkspace(blocked, 'user_cancel');
    assert.equal(cancel.action, 'blocked');
    assert.notEqual(engine.load(run.id)?.status, 'cancelled');
    assert.ok(engine.load(run.id)?.inflight !== undefined);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r5 P0-02] two hosts sharing agentDir cannot admit the same real request twice', async () => {
  const a = makeTestHost({ settings: { mode: 'auto' } });
  writeFileSync(path.join(a.project, 'README.md'), 'fixture\n');
  writeFileSync(path.join(a.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'auto', preauthorizedScopes: [{ root: a.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  const b = makeTestHost({ settings: { mode: 'auto' }, deps: { agentDir: a.agentDir, roleRegistry: ['reviewer', 'editorial-reviewer', 'investigator'] } });
  const sessions = { getSessionId: () => 'session-shared', getLeafId: () => 'leaf-shared' };
  a.ctx.sessionManager = sessions;
  b.ctx.sessionManager = sessions;
  a.start(true, a.project);
  b.start(true, a.project);
  a.input('rpc', 'investigate shared request', undefined, false, 'leaf-shared', 'req-shared');
  b.input('rpc', 'investigate shared request', undefined, false, 'leaf-shared', 'req-shared');
  const [first, second] = await Promise.all([
    a.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate shared request' }),
    b.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate shared request' }),
  ]);
  const ok = [first, second].filter((entry) => entry.isError !== true);
  assert.equal(ok.length, 1, JSON.stringify([first.content[0].text, second.content[0].text]));
  const rejected = [first, second].find((entry) => entry.isError === true)!;
  assert.match(rejected.content[0].text, /REQUEST_ALREADY_ADMITTED/u);
  assert.equal(runDirs(a.agentDir).length, 1);
});

test('[v321-r5 P0-01] Auto managed-required native side effect is marked unverified on settle', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'Fix the bug in fixture.txt and test it');
  assert.match(String((await host.before())?.systemPrompt ?? ''), /Workflow Auto routing/u);
  host.toolCall('write', { path: 'fixture.txt', content: 'x' });
  host.handlers.get('agent_settled')?.({}, host.ctx);
  assert.ok(host.notifications.some((entry) => /Workflow UNVERIFIED/u.test(entry)), host.notifications.join('\n'));
  assert.equal(runDirs(host.agentDir).length, 0);
});

test('[v321-r5 P1-04] session_tree does not inject the old branch active run into a new branch', async () => {
  const host = makeTestHost();
  writeFileSync(path.join(host.project, 'README.md'), 'fixture\n');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  await host.command('use', 'investigation');
  host.input('rpc', 'investigate branch');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  await host.handlers.get('session_tree')?.({ type: 'session_tree', newLeafId: 'branch-b' }, host.ctx);
  host.input('rpc', 'new branch question');
  assert.equal(await host.before({ messageType: 'user', systemPrompt: 'BASE' }), undefined);
  const submit = await host.tool({ action: 'submit', content: reportContent });
  assert.equal(submit.isError, true);
  assert.match(submit.content[0].text, /no active managed workflow run/u);
});

test('[v321-r5 P0-07] delivery completes only after persisted assistant entry matches; extension rewrite blocks', async () => {
  const runCase = async (persistedText: string): Promise<{ state: Record<string, any>; notifications: string[] }> => {
    const host = makeTestHost();
    writeFileSync(path.join(host.project, 'README.md'), 'fixture\n');
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
    let entries: Array<Record<string, unknown>> = [];
    host.ctx.sessionManager = {
      getSessionId: () => 'session-test',
      getLeafId: () => 'leaf-tool',
      getBranch: () => entries,
    };
    host.start(true);
    await host.command('use', 'investigation');
    host.input('rpc', 'investigate persisted delivery');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const step = await host.tool({ action: 'submit', content: reportContent });
    const runId = String((JSON.parse(step.content[0].text) as { runId: string }).runId);
    host.handlers.get('message_end')?.({ message: { role: 'assistant', content: [{ type: 'text', text: 'report body' }] } }, host.ctx);
    let state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', runId, 'state.json'), 'utf8')).state as Record<string, any>;
    assert.equal(state.status, 'finalizing');
    entries = [{ id: 'assistant-entry-9', type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: persistedText }], stopReason: 'stop' } }];
    host.handlers.get('agent_settled')?.({}, host.ctx);
    state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', runId, 'state.json'), 'utf8')).state as Record<string, any>;
    return { state, notifications: host.notifications };
  };
  const good = await runCase('report body');
  assert.equal(good.state.status, 'completed', good.state.blockReason);
  assert.equal(good.state.deliveryReceipt.messageRef, 'assistant-entry-9');
  const bad = await runCase('DIFFERENT_PERSISTED_FIXTURE');
  assert.equal(bad.state.status, 'blocked');
  assert.match(bad.state.blockReason ?? '', /PERSISTED_ENTRY_MISMATCH/u);
});

test('[v321-r6 P1-08] new checkpoint updatedAt tampering is rejected by stateHash', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v321-journal-hash-'));
  try {
    const journal = new Journal(root);
    const state = { id: 'run-new', status: 'running', updatedAt: 10 };
    journal.append({ type: 'RUN_CREATED', runId: 'run-new' }, state);
    journal.checkpoint(state, { durable: false });
    const file = path.join(root, 'state.json');
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
    parsed.state.updatedAt = Date.now() + 999999;
    writeFileSync(file, JSON.stringify(parsed));
    assert.throws(() => new Journal(root).restore(), /JOURNAL_CHECKPOINT_MISMATCH/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('[v321-r6 P1-10] G0 freezes role digest and executions must match it', async () => {
  const host = makeTestHost({ deps: { roleRegistry: undefined, agentPort: {
    requiresReceiptFields: true,
    async listRoles() { return ['investigator']; },
    async listBindings() { return [{ agentId: 'investigator', agentDigest: 'a'.repeat(64) }]; },
    async run(input) {
      assert.equal(input.expectedAgentDigest, 'a'.repeat(64));
      return { content: reportContent, role: 'investigator', epoch: 1, agentDigest: 'a'.repeat(64), state: 'succeeded' as const, attempt: { runId: 'r1', attemptId: 'a1' } };
    },
  } } });
  writeFileSync(path.join(host.project, 'README.md'), 'fixture\n');
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }] }));
  host.start(true);
  await host.command('risk', 'standard');
  await host.command('use', 'investigation');
  host.input('rpc', 'investigate standard');
  const result = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(result?.systemPrompt ?? ''), /Workflow: investigation \(explicit\)/u);
  const runs = runDirs(host.agentDir);
  const state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', runs[0]!, 'state.json'), 'utf8')).state as Record<string, any>;
  assert.equal(state.g0Receipt?.roleDigests?.investigator, 'a'.repeat(64));
});

test('[v321-r7 P1-07] ignored project files written during read-only investigation are detected as scope violations', async () => {
  const f = projectFixture();
  try {
    writeFileSync(path.join(f.project, '.gitignore'), 'ignored.txt\n');
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    let step = await engine.advance(run);
    writeFileSync(path.join(f.project, 'ignored.txt'), 'scratch\n');
    engine.recordObservedEvidence(step.run, ['README.md']);
    step = await engine.submit(step.run, { content: reportContent });
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /SCOPE_VIOLATION:ignored\.txt/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r8 P1-01] URL evidence must come from an observed tool result', async () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step = await engine.advance(run);
    const rejected = await engine.submit(step.run, { content: { body: 'All claims verified.', coverage: ['x'], evidenceRefs: ['https://docs.example.org/not-visited'] } });
    assert.equal(rejected.action, 'blocked');
    assert.match(rejected.run.blockReason ?? '', /EVIDENCE_REF_UNOBSERVED/u);
    const run2 = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step2 = await engine.advance(run2);
    engine.recordObservedEvidence(step2.run, ['https://docs.example.org/visited']);
    const accepted = await engine.submit(step2.run, { content: { body: 'All claims verified.', coverage: ['x'], evidenceRefs: ['https://docs.example.org/visited'] } });
    assert.equal(accepted.action, 'awaiting-delivery', accepted.run.blockReason);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r9 P0-03] dead reaper lock does not permanently block stale lock recovery', () => {
  const f = projectFixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, commitLockTimeoutMs: 200 });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    writeFileSync(path.join(dir, 'commit.lock'), JSON.stringify({ pid: 9999999, token: 'dead-owner', startedAt: Date.now() }));
    writeFileSync(path.join(dir, '.commit.reap.dead-owner'), JSON.stringify({ pid: 9999998, startedAt: Date.now() }));
    const result = engine.cancel(engine.load(run.id)!, 'user_cancel');
    assert.equal(result.action, 'cancelled');
    assert.equal(existsSync(path.join(dir, 'commit.lock')), false);
    assert.equal(existsSync(path.join(dir, '.commit.reap.dead-owner')), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
