import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeTestHost } from './host-helpers.ts';

const customGoal = `version: 3
id: goal-approval
name: Goal Approval
description: simple requirements and approval workflow
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: discover, kind: agent, agent: main, task: collect requirements, output: { id: requirements, type: requirements } }
      - { id: approve-report, kind: approval, target: requirements }
      - { id: done, kind: complete }
`;

const customComplex = `version: 3
id: custom-approval
name: Custom Approval
description: complex read-only approval workflow
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft report, output: { id: report, type: report } }
      - { id: approve-report, kind: approval, target: report }
      - { id: done, kind: complete }
`;

function gitInit(project: string): void {
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r5@example.test'); git('config', 'user.name', 'R5');
  writeFileSync(path.join(project, 'README.md'), 'r5\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
}

test('[T03] managed workflow.select starts a run immediately without waiting for next user request', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r8-select-managed-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
  });
  try {
    writeFileSync(path.join(host.agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: {
        id: 'unit', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 1000,
        expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
        dispatchInputs: ['README.md'], regression: { id: 'readme-doc', expectedFailure: 'README missing content', testInputs: ['README.md'] },
      },
    }, null, 2));
    await host.command('auto', '');
    host.start(true, project);
    host.input('rpc', '写一篇文章到 README.md');
    const routed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(routed.systemPrompt), /Workflow Auto routing/u);
    const selected = await host.tool({ action: 'select', workflowId: 'writing', goal: '写一篇文章到 README.md', target: project }, host.ctx);
    assert.equal(selected.isError ?? false, false);
    const text = String(selected.content?.[0]?.text ?? '');
    assert.match(text, /"action":"started"/u);
    const payload = JSON.parse(text);
    assert.equal(payload.workflowId, 'writing');
    assert.equal(payload.cursor.stageId, 'research');
    const state = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', payload.runId, 'state.json'), 'utf8')).state;
    assert.equal(state.workflowId, 'writing');
    assert.ok(state.status === 'running' || state.status === 'ready');
    assert.equal(state.cursor.stageId, 'research');
  } finally { rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T03] managed workflow.select without preauthorized scope fails explicitly and creates no run', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r8-select-unauthorized-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const host = makeTestHost({ noUI: true });
  try {
    await host.command('auto', '');
    host.start(true, project);
    host.input('rpc', '写一篇文章');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const selected = await host.tool({ action: 'select', workflowId: 'writing', goal: '写一篇文章' }, host.ctx);
    assert.equal(selected.isError, true);
    assert.match(String(selected.content?.[0]?.text ?? ''), /scope authorization/iu);
    assert.equal(existsSync(path.join(host.agentDir, 'workflows', 'v3', 'runs')), false);
  } finally { rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T13] approval without UI never auto-approves and requires explicit command', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r5-integration-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
    workflows: { 'custom-approval.yaml': customComplex },
  });
  try {
    host.start(true, project);
    await host.command('use', 'custom-approval');
    host.input('rpc', 'draft report');
    const injected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(injected.systemPrompt), /stage=draft/u);
    assert.equal(host.ctx.ui, undefined);
    const submitted = await host.tool({ action: 'submit', content: { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] } }, host.ctx);
    assert.equal(submitted.isError, false);
    const payload = JSON.parse(submitted.content[0].text);
    assert.equal(payload.action, 'awaiting-approval');
    const runId = payload.runId as string;
    const runFile = path.join(host.agentDir, 'workflows', 'v3', 'runs', runId, 'state.json');
    const pendingState = JSON.parse(readFileSync(runFile, 'utf8')).state;
    assert.equal(pendingState.cursor.step, 'await-approval');
    assert.notEqual(pendingState.status, 'completed');
    // No UI and no explicit approve: advancing/submitting again cannot complete.
    const again = await host.tool({ action: 'submit', content: {} }, host.ctx);
    assert.equal(again.isError, false);
    assert.equal(JSON.parse(again.content[0].text).action, 'awaiting-approval');
    await host.command('approve', `approve-report ${pendingState.approvalChallenge.challengeId}`);
    host.handlers.get('message_end')?.({ message: { role: 'assistant', id: 'm-approve', content: [{ type: 'text', text: 'report body' }] } }, host.ctx);
    const after = JSON.parse(readFileSync(runFile, 'utf8')).state;
    assert.equal(after.status, 'completed');
  } finally { rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T13] reload restores active run from durable journal and continues same cursor without new run', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r5-integration-reload-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const workflows = { 'custom-approval.yaml': customComplex };
  const first = makeTestHost({ noUI: true, settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, workflows });
  let runId = '';
  try {
    first.start(true, project);
    await first.command('use', 'custom-approval');
    first.input('rpc', 'draft report');
    await first.before({ messageType: 'user', systemPrompt: 'BASE' });
    const submitted = await first.tool({ action: 'submit', content: { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] } }, first.ctx);
    const payload = JSON.parse(submitted.content[0].text);
    runId = payload.runId;
    assert.equal(payload.action, 'awaiting-approval');

    // Simulate extension reload / compaction: new host instance over same agentDir.
    const second = makeTestHost({ settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, workflows, deps: { agentDir: first.agentDir } });
    second.start(true, project);
    const status = await second.tool({ action: 'status' }, second.ctx);
    assert.equal(JSON.parse(status.content[0].text).mode, 'native');
    await second.command('recover', runId);
    const recoveredNotice = second.notifications.find((message) => message.includes(`recovered run=${runId}`));
    assert.ok(recoveredNotice);
    assert.match(recoveredNotice, /action=awaiting-submit/u);
    assert.match(recoveredNotice, /stage=approve-report/u);
    assert.match(recoveredNotice, /step=await-approval/u);
    const recoveredState = JSON.parse(readFileSync(path.join(first.agentDir, 'workflows', 'v3', 'runs', runId, 'state.json'), 'utf8')).state;
    const approve = await second.command('approve', `approve-report ${recoveredState.approvalChallenge.challengeId}`);
    void approve;
    second.handlers.get('message_end')?.({ message: { role: 'assistant', id: 'm-reload', content: [{ type: 'text', text: 'report body' }] } }, second.ctx);
    const finalState = JSON.parse(readFileSync(path.join(first.agentDir, 'workflows', 'v3', 'runs', runId, 'state.json'), 'utf8')).state;
    assert.equal(finalState.status, 'completed');
  } finally { rmSync(first.agentDir, { recursive: true, force: true }); rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T13/Q14] compaction/reload/model switch re-injects goal acceptance approval and preserves run without duplicate dispatch', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r5-integration-compaction-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const first = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
    workflows: { 'goal-approval.yaml': customGoal },
  });
  try {
    first.start(true, project);
    await first.command('use', 'goal-approval');
    first.input('rpc', 'collect requirements');
    await first.before({ messageType: 'user', systemPrompt: 'BASE' });
    const submitted = await first.tool({ action: 'submit', content: { goal: 'keep goal', acceptance: ['A1', 'A2'], scopeProposal: ['README.md'] } }, first.ctx);
    const payload = JSON.parse(submitted.content[0].text);
    assert.equal(payload.action, 'awaiting-approval');

    const second = makeTestHost({
      noUI: true,
      settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
      workflows: { 'goal-approval.yaml': customGoal },
      deps: { agentDir: first.agentDir },
    });
    second.start(true, project);
    second.input('rpc', 'continue after compaction and model switch');
    const injected = await second.before({ messageType: 'user', systemPrompt: 'BASE' });
    const prompt = String(injected.systemPrompt);
    assert.match(prompt, /goal=collect requirements/u);
    assert.match(prompt, /acceptance=A1,A2/u);
    assert.match(prompt, /stage=approve-report step=await-approval/u);
    assert.match(prompt, /approval required: approve-report/u);
    assert.equal(existsSync(path.join(first.agentDir, 'workflows', 'v3', 'runs')), true);
    const runIds = readdirSync(path.join(first.agentDir, 'workflows', 'v3', 'runs'));
    assert.deepEqual(runIds, [payload.runId]);

    const compactState = JSON.parse(readFileSync(path.join(first.agentDir, 'workflows', 'v3', 'runs', payload.runId, 'state.json'), 'utf8')).state;
    await second.command('approve', `approve-report ${compactState.approvalChallenge.challengeId}`);
    second.handlers.get('message_end')?.({ message: { role: 'assistant', id: 'm-compact', content: [{ type: 'text', text: 'report body' }] } }, second.ctx);
    const state = JSON.parse(readFileSync(path.join(first.agentDir, 'workflows', 'v3', 'runs', payload.runId, 'state.json'), 'utf8')).state;
    assert.equal(state.status, 'completed');
    assert.equal(state.goal, 'collect requirements');
  } finally { rmSync(first.agentDir, { recursive: true, force: true }); rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T03/V10] active managed run continues after single-use explicit selection is consumed', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r7-active-continuation-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
    workflows: { 'custom-approval.yaml': customComplex },
  });
  try {
    host.start(true, project);
    await host.command('use', 'custom-approval');
    host.input('rpc', 'draft report');
    const first = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const firstPrompt = String(first.systemPrompt);
    assert.match(firstPrompt, /Workflow: custom-approval/u);
    const runId = /run=([0-9a-f-]+)/u.exec(firstPrompt)?.[1];
    assert.ok(runId);
    host.input('rpc', 'continue the active run');
    const second = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const secondPrompt = String(second.systemPrompt);
    assert.match(secondPrompt, /Workflow: custom-approval/u);
    assert.ok(secondPrompt.includes(`run=${runId}`));
    assert.match(secondPrompt, /stage=draft/u);
  } finally { rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T03/V10] active run consumes single-use use instead of leaking after completion', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r7-active-use-consume-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
    workflows: { 'custom-approval.yaml': customComplex },
  });
  try {
    host.start(true, project);
    await host.command('use', 'custom-approval');
    host.input('rpc', 'draft report');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    host.input('rpc', 'continue the active run');
    const active = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(active.systemPrompt), /Workflow: custom-approval \(active\)/u);
    const submitted = await host.tool({ action: 'submit', content: { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] } }, host.ctx);
    assert.equal(submitted.isError, false);
    const submittedRunId = JSON.parse(submitted.content[0].text).runId;
    const v10State = JSON.parse(readFileSync(path.join(host.agentDir, 'workflows', 'v3', 'runs', submittedRunId, 'state.json'), 'utf8')).state;
    await host.command('approve', `approve-report ${v10State.approvalChallenge.challengeId}`);
    host.handlers.get('message_end')?.({ message: { role: 'assistant', id: 'm-v10', content: [{ type: 'text', text: 'report body' }] } }, host.ctx);
    host.input('rpc', 'normal chat after completion');
    assert.equal(await host.before({ messageType: 'user', systemPrompt: 'BASE' }), undefined);
  } finally { rmSync(projectRoot, { recursive: true, force: true }); }
});

test('[T13] missing optional runtime/gate capabilities do not fabricate approvals or duplicate workflow tools', async () => {
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'r5-integration-cap-'));
  const project = path.join(projectRoot, 'project');
  mkdirSync(project, { recursive: true });
  gitInit(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
    workflows: { 'custom-approval.yaml': customComplex },
  });
  try {
    host.start(true, project);
    await host.command('use', 'custom-approval');
    host.input('rpc', 'draft report');
    const injected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(injected.systemPrompt), /stage=draft/u);
    // Workflow 不把 access: read-only 当成 Pi 工具权限，原生与未知扩展工具保持可用。
    assert.equal(host.toolCall('write'), undefined);
    assert.equal(host.toolCall('totally_unknown_tool'), undefined);
    // No UI: tool submit still works but approval remains pending until command.
    const submitted = await host.tool({ action: 'submit', content: { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] } }, host.ctx);
    assert.equal(JSON.parse(submitted.content[0].text).action, 'awaiting-approval');
    assert.equal(host.toolCall('workflow'), undefined);
  } finally { rmSync(host.agentDir, { recursive: true, force: true }); rmSync(projectRoot, { recursive: true, force: true }); }
});
