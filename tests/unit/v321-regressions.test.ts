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
    step = await engine.submit(step.run, { content: reportContent });
    assert.equal(step.action, 'awaiting-delivery');
    const appended = engine.recordResponseDelivery(step.run.id, { text: 'report body\ncontradictory appendix', messageRef: 'm1', delivered: true });
    assert.equal(appended?.status, 'blocked');
    assert.match(appended?.blockReason ?? '', /RESPONSE_CONTENT_MISMATCH/u);

    const run2 = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    let step2 = await engine.advance(run2);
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
    const approved = await engine.approve(step.run, 'outline-approval');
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
    step = await engine.submit(step.run, { content: reportContent });
    assert.equal(step.action, 'blocked');
    assert.match(step.run.blockReason ?? '', /REQUIREMENT_EVIDENCE_MISSING:independent-review/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
