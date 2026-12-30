import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeTestHost } from '../e2e/host-helpers.ts';
import { WorkflowEngine } from '../../src/workflow/engine.ts';
import { Journal } from '../../src/workflow/journal.ts';
import { buildRegistrySnapshot } from '../../src/workflow/registry.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition } from '../../src/workflow/schema.ts';

function reportYaml(id: string, description: string): string {
  return `version: 3
id: ${id}
name: Probe
description: ${description}
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;
}

function gitProject(): string {
  const project = mkdtempSync(path.join(tmpdir(), 'v320-h1-contract-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'h1@example.test');
  git('config', 'user.name', 'H1');
  writeFileSync(path.join(project, 'README.md'), 'h1\n');
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  return project;
}

test('[v320-h1 A08] loader precedence global/project override, trust gate, invalid no fallback and frozen snapshot', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h1-loader-'));
  const bundled = path.join(root, 'bundled');
  const global = path.join(root, 'global');
  const project = path.join(root, 'project');
  mkdirSync(bundled, { recursive: true });
  mkdirSync(global, { recursive: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(bundled, 'probe.yaml'), reportYaml('probe', 'BUNDLED_DESC'));
  writeFileSync(path.join(global, 'probe.yaml'), reportYaml('probe', 'GLOBAL_DESC'));
  writeFileSync(path.join(project, 'probe.yaml'), reportYaml('probe', 'PROJECT_DESC'));
  try {
    const layers = [
      { source: 'bundled' as const, directory: bundled },
      { source: 'global' as const, directory: global },
      { source: 'project' as const, directory: project },
    ];
    const trusted = buildRegistrySnapshot({ layers, projectTrusted: true, revision: 1 });
    assert.equal(trusted.get('probe')?.definition.description, 'PROJECT_DESC');
    assert.equal(trusted.rootIdentity.projectTrusted, true);
    const untrusted = buildRegistrySnapshot({ layers, projectTrusted: false, revision: 1 });
    assert.equal(untrusted.get('probe')?.definition.description, 'GLOBAL_DESC');
    assert.equal(untrusted.rootIdentity.projectTrusted, false);
    // 热编辑不得改变已冻结 snapshot。
    const digestBefore = trusted.digest;
    writeFileSync(path.join(project, 'probe.yaml'), reportYaml('probe', 'PROJECT_EDITED'));
    assert.equal(trusted.get('probe')?.definition.description, 'PROJECT_DESC');
    assert.equal(trusted.digest, digestBefore);
    const reloaded = buildRegistrySnapshot({ layers, projectTrusted: true, revision: 2 });
    assert.equal(reloaded.get('probe')?.definition.description, 'PROJECT_EDITED');
    assert.notEqual(reloaded.digest, digestBefore);
    // 无效覆盖明确 blocked，不静默回退到低优先级定义。
    writeFileSync(path.join(global, 'probe.yaml'), `version: 3\nid: probe\nname: Bad\ndescription: BAD\n`);
    const blocked = buildRegistrySnapshot({ layers: [layers[0]!, layers[1]!], projectTrusted: true, revision: 3 });
    assert.equal(blocked.get('probe'), undefined);
    assert.equal(blocked.blockedIds.has('probe'), true);
    assert.ok(blocked.diagnostics.some((entry) => entry.code === 'INVALID_SCHEMA'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-h1 H1-4] legacy v1 journal is readable; unsafe active legacy run blocks explicitly instead of pseudo-migration', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h1-legacy-'));
  const agentDir = path.join(root, 'agent');
  const runId = 'legacy-active-run';
  const runDir = path.join(agentDir, 'workflows', 'v3', 'runs', runId);
  const legacyState = {
    version: 3,
    id: runId,
    sessionId: 'legacy-session',
    workflowId: 'investigation',
    status: 'running',
    updatedAt: 1,
  };
  try {
    const journal = new Journal(runDir);
    journal.append({ type: 'LEGACY_RUN_CREATED', runId }, legacyState);
    const checkpoint = journal.checkpoint(legacyState, { durable: false });
    assert.equal(checkpoint.lastSeq, 1);
    const restored = journal.restore();
    assert.deepEqual(restored.state, legacyState, 'v1 journal record and checkpoint remain readable');
    const engine = new WorkflowEngine({ agentDir });
    const result = await engine.recover(runId);
    assert.equal(result.action, 'blocked');
    assert.match(result.reason ?? '', /^LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:/u);
    const saved = JSON.parse(readFileSync(path.join(runDir, 'state.json'), 'utf8')).state;
    assert.equal(saved.status, 'blocked');
    assert.match(saved.blockReason ?? '', /^LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-h1 H1-4/N01] legacy active run in Host session_start/recover is explicitly blocked without crashing', async () => {
  const host = makeTestHost();
  const runId = 'legacy-host-run';
  const runDir = path.join(host.agentDir, 'workflows', 'v3', 'runs', runId);
  const legacyState = { version: 3, id: runId, sessionId: 'session-test', workflowId: 'investigation', status: 'running', updatedAt: 1 };
  try {
    const journal = new Journal(runDir);
    journal.append({ type: 'LEGACY_RUN_CREATED', runId }, legacyState);
    journal.checkpoint(legacyState, { durable: false });
    await host.start(true);
    assert.equal(host.notifications.some((message) => message.includes('legacy workflow run blocked') && message.includes('LEGACY_RUN_EXPLICIT_RESTART_REQUIRED')), true, JSON.stringify(host.notifications));
    const saved = JSON.parse(readFileSync(path.join(runDir, 'state.json'), 'utf8')).state;
    assert.equal(saved.status, 'blocked');
    assert.match(saved.blockReason ?? '', /^LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:/u);
    await host.start(true);
    await host.command('recover', runId);
    assert.equal(host.notifications.some((message) => message.includes(`recovered run=${runId}`) && message.includes('LEGACY_RUN_EXPLICIT_RESTART_REQUIRED')), true, JSON.stringify(host.notifications));
    assert.equal(host.notifications.some((message) => message.includes(`recovered run=${runId}`) && message.includes('stage=')), false);
    const terminalId = 'legacy-host-terminal';
    const terminalDir = path.join(host.agentDir, 'workflows', 'v3', 'runs', terminalId);
    const terminalState = { version: 3, id: terminalId, sessionId: 'session-test', workflowId: 'investigation', status: 'completed', updatedAt: 0 };
    const terminalJournal = new Journal(terminalDir);
    terminalJournal.append({ type: 'LEGACY_RUN_CREATED', runId: terminalId }, terminalState);
    terminalJournal.checkpoint(terminalState, { durable: false });
    await host.command('recover', terminalId);
    assert.equal(host.notifications.some((message) => message.includes(`recovered run=${terminalId}`) && message.includes('action=completed') && message.includes('legacy terminal record preserved')), true, JSON.stringify(host.notifications));
    assert.equal(JSON.parse(readFileSync(path.join(terminalDir, 'state.json'), 'utf8')).state.status, 'completed');
    const otherId = 'legacy-other-session';
    const otherDir = path.join(host.agentDir, 'workflows', 'v3', 'runs', otherId);
    const otherState = { version: 3, id: otherId, sessionId: 'other-session', workflowId: 'investigation', status: 'running', updatedAt: 99 };
    const otherJournal = new Journal(otherDir);
    otherJournal.append({ type: 'LEGACY_RUN_CREATED', runId: otherId }, otherState);
    otherJournal.checkpoint(otherState, { durable: false });
    const countBefore = host.notifications.length;
    await host.start(true);
    assert.equal(host.notifications.slice(countBefore).some((message) => message.includes(otherId)), false);
    assert.equal(JSON.parse(readFileSync(path.join(otherDir, 'state.json'), 'utf8')).state.status, 'running');
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-h1 H1-4] legacy terminal run stays terminal; malformed/missing-id legacy recover returns blocked without persisting', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h1-legacy-edge-'));
  const agentDir = path.join(root, 'agent');
  const makeLegacy = (id: string, state: unknown) => {
    const dir = path.join(agentDir, 'workflows', 'v3', 'runs', id);
    const journal = new Journal(dir);
    journal.append({ type: 'LEGACY_RUN_CREATED', id }, state);
    journal.checkpoint(state, { durable: false });
    return dir;
  };
  try {
    const engine = new WorkflowEngine({ agentDir });
    const terminalDir = makeLegacy('legacy-done', { version: 3, id: 'legacy-done', workflowId: 'investigation', status: 'completed' });
    const terminal = await engine.recover('legacy-done');
    assert.equal(terminal.action, 'completed');
    assert.equal(JSON.parse(readFileSync(path.join(terminalDir, 'state.json'), 'utf8')).state.status, 'completed');
    const cancelledDir = makeLegacy('legacy-cancel', { version: 3, id: 'legacy-cancel', workflowId: 'investigation', status: 'cancelled', cancelReason: 'user' });
    const cancelled = await engine.recover('legacy-cancel');
    assert.equal(cancelled.action, 'cancelled');
    assert.equal(JSON.parse(readFileSync(path.join(cancelledDir, 'state.json'), 'utf8')).state.status, 'cancelled');
    makeLegacy('legacy-no-id', { version: 3, status: 'running' });
    const noId = await engine.recover('legacy-no-id');
    assert.equal(noId.action, 'blocked');
    assert.match(noId.reason ?? '', /LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:identity_missing/u);
    makeLegacy('legacy-primitive', 'garbage');
    const primitive = await engine.recover('legacy-primitive');
    assert.equal(primitive.action, 'blocked');
    assert.match(primitive.reason ?? '', /LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:state_missing/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-h1 H1-4/A04] custom roles are declarative; independent reviewers and fanout verifiers cannot be main', () => {
  const base = reportYaml('roles', 'ROLE_TEST');
  assert.doesNotThrow(() => validateWorkflowDefinition(parseWorkflowYaml(base)));
  const custom = base.replace(
    '      - { id: draft, kind: agent, agent: main, task: draft, output: { id: report, type: report } }\n      - { id: done, kind: complete }',
    '      - { id: draft, kind: agent, agent: custom-writer, task: draft, output: { id: report, type: report } }\n      - { id: review, kind: review, agent: custom-reviewer, target: report }\n      - { id: done, kind: complete }',
  );
  assert.doesNotThrow(() => validateWorkflowDefinition(parseWorkflowYaml(custom)));
  const mainReview = custom.replace('agent: custom-reviewer', 'agent: main');
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(mainReview)), /main cannot perform independent review/u);
  const fanout = base.replace(
    '      - { id: draft, kind: agent, agent: main, task: draft, output: { id: report, type: report } }\n      - { id: done, kind: complete }',
    '      - { id: draft, kind: agent, agent: main, task: draft, output: { id: report, type: report } }\n      - { id: fan, kind: fanout, agents: [role-a, role-b], tasks: [t1, t2], verifier: main, output: { id: findings, type: findings } }\n      - { id: done, kind: complete }',
  );
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(fanout)), /main cannot verify/u);
});

test('[v320-h1 A02] H0 Gate evidence snapshot preserves external deny/approve and lease contention', () => {
  const tui = JSON.parse(readFileSync(path.resolve('docs/v320/h0/h0-04-tui-summary.json'), 'utf8')) as {
    available: boolean;
    deny: { promptVisible: boolean; blockedVisible: boolean };
    approve: { promptVisible: boolean; blockedVisible: boolean };
  };
  assert.equal(tui.available, true);
  assert.equal(tui.deny.promptVisible, true);
  assert.equal(tui.deny.blockedVisible, true);
  assert.equal(tui.approve.promptVisible, true);
  assert.equal(tui.approve.blockedVisible, false);
  const lease = JSON.parse(readFileSync(path.resolve('docs/v320/h0/h0-04-lease-summary.json'), 'utf8')) as { events: Array<{ event: string; toolName?: string; isError?: boolean; contentText?: string }> };
  assert.ok(lease.events.some((event) => event.event === 'gate_hold'));
  assert.ok(lease.events.some((event) => event.event === 'tool_result' && event.toolName === 'bash' && event.isError === true && String(event.contentText).includes('managed quiescence lease is active')));
  assert.ok(lease.events.some((event) => event.event === 'gate_release'));
});

test('[v320-h1 A20/H1-4] FlowV320 contract JSON matches TUI §10 fields/states and contract.md references them', () => {
  const flow = JSON.parse(readFileSync(path.resolve('docs/v320/flow-v320-contract.json'), 'utf8')) as {
    nodeStates: string[];
    flowFields: string[];
    nodeFields: string[];
    edgeKinds: string[];
    gateKinds: string[];
  };
  const contract = readFileSync(path.resolve('docs/v320/contract.md'), 'utf8');
  assert.equal(flow.nodeStates.length, 17);
  assert.deepEqual(flow.edgeKinds, ['next', 'branch', 'join']);
  assert.deepEqual(flow.gateKinds, ['g0', 'approval', 'review', 'verify', 'delivery']);
  const flowLine = contract.split('\n').find((line) => line.includes('`FlowV320 = {'));
  const nodeLine = contract.split('\n').find((line) => line.includes('`FlowNodeView = {'));
  const stateLine = contract.split('\n').find((line) => line.includes('`FlowNodeState ='));
  assert.ok(flowLine && nodeLine && stateLine, 'contract must contain FlowV320/FlowNodeView/FlowNodeState lines');
  for (const field of flow.flowFields) assert.ok(flowLine!.includes(field), `FlowV320 line missing field ${field}`);
  for (const field of flow.nodeFields) assert.ok(nodeLine!.includes(field), `FlowNodeView line missing field ${field}`);
  for (const state of flow.nodeStates) assert.ok(stateLine!.includes(`'${state}'`), `FlowNodeState line missing state ${state}`);
  for (const edgeKind of flow.edgeKinds) assert.ok(flowLine!.includes(`kind:'next'|'branch'|'join'`) || flowLine!.includes(`'${edgeKind}'`), `FlowV320 line missing edge kind ${edgeKind}`);
});

test('[v320-h1 A05] Plan is a real read-only execution constraint and never starts a workflow run', async () => {
  const host = makeTestHost();
  try {
    host.start(true);
    await host.command('plan', 'on');
    host.input('rpc', 'inspect only');
    const result = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(result.systemPrompt), /Workflow Plan \(read-only\)/u);
    assert.equal(host.toolCall('write').block, true);
    assert.equal(host.toolCall('bash').block, true);
    assert.equal(existsSync(path.join(host.agentDir, 'workflows', 'v3', 'runs')), false);
    await host.command('plan', 'off');
    host.input('rpc', 'native again');
    assert.equal(host.before({ messageType: 'user', systemPrompt: 'BASE' }), undefined);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-h1 A09] same-batch native side effects stay available; workflow select/submit deferred', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  try {
    host.start(true);
    host.input('rpc', 'ordinary question');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    for (const calls of [
      [{ name: 'workflow', arguments: { action: 'select', workflowId: 'investigation' } }, { name: 'bash' }],
      [{ name: 'workflow', arguments: { action: 'submit', content: { body: 'x' } } }, { name: 'write' }],
      [{ name: 'bash' }, { name: 'workflow', arguments: { action: 'select', workflowId: 'investigation' } }],
    ]) {
      host.messageEnd(calls);
      const toolName = calls.some((call) => call.name === 'bash') ? 'bash' : 'write';
      assert.equal(host.toolCall(toolName), undefined, `${toolName} must remain available`);
      const deferred = await host.tool({ action: calls[0]?.name === 'workflow' ? calls[0].arguments?.action : calls[1]?.arguments?.action, workflowId: 'investigation', content: { body: 'x' } });
      assert.equal(deferred.isError, true);
      assert.match(String(deferred.content[0].text), /same-batch workflow action deferred/u);
    }
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-h1 A16] goal revision clears old approvals/artifacts/evidence and rejects inflight effects', async () => {
  const project = gitProject();
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h1-epoch-'));
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/investigation.yaml'), 'utf8')));
  try {
    const engine = new WorkflowEngine({ agentDir });
    const run = engine.create({ sessionId: 's', goal: 'old investigation', loaded: { id: 'investigation', definition: definition as never }, risk: 'simple', root: project, allowedPaths: ['README.md'] });
    run.artifacts.push({ id: 'old', type: 'report', stageId: 'research', digest: 'a'.repeat(64), content: { body: 'old' } });
    run.approvals.push({ stageId: 'old', target: 'old', digest: 'a'.repeat(64), approvedAt: 1 });
    run.checkRecords.push({ id: 'c', checkId: 'unit', phase: 'red', stageId: 'x', evidence: { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 1, stderr: '', stdout: '' } as never, passed: true });
    run.reviews.push({ id: 'r', stageId: 'x', target: 'old', attempt: { runId: 'rv', attemptId: 'a' }, fresh: true, packageDigest: 'b'.repeat(64), report: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['old'], reviewedPackageDigest: 'b'.repeat(64) } });
    run.inflight = { kind: 'agent', operationId: 'op-1', stageId: 'research', startedAt: 1 };
    const blocked = await engine.reviseGoal(run, { goal: 'new investigation' });
    assert.equal(blocked.action, 'blocked');
    assert.match(blocked.reason ?? '', /GOAL_REVISION_RECONCILE_REQUIRED/u);
    assert.equal(blocked.run.goalRevision, 1);
    delete blocked.run.inflight;
    const revised = await engine.reviseGoal(blocked.run, { goal: 'new investigation' });
    assert.notEqual(revised.action, 'blocked');
    assert.equal(revised.run.goalRevision, 2);
    assert.equal(revised.run.artifacts.length, 0);
    assert.equal(revised.run.approvals.length, 0);
    assert.equal(revised.run.checkRecords.length, 0);
    assert.equal(revised.run.reviews.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});
