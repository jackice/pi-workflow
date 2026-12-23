import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWorkflowHost } from '../../src/integrations/host.ts';
import { PlaybookRegistry, type PlaybookDefinition } from '../../src/playbooks/schema.ts';
import { gamePlaybook, planPlaybook } from '../fixtures/playbooks.ts';
import { builtinPlaybook, builtinPlaybooks } from '../../src/playbooks/builtin.ts';
import { CHAT_DIRECT, WorkflowRegistryV2, bugFixFixture } from '../../src/registry/v2.ts';
import type { HostRuntimePorts } from '../../src/integrations/runtime-ports.ts';

function passGateContext(run: import('../../src/core/reducer.ts').WorkflowRun): import('../../src/core/gates.ts').GateContext {
  const task = { id: 't', title: 't', briefRef: 'b', briefDigest: 'a'.repeat(64), acceptance: [], dependencies: [], ownedPaths: [], checkIds: [], status: 'done' as const, round: 1, evidenceIds: [] };
  const accessBinding = { leaseRef: 'l', requestId: 'req', claimRef: 'c', mode: 'managed' as const, ownerRef: 'o', checkExecutionId: 'ce', operationIds: { acquire: 'a', spawn: 's', release: 'r' }, authorizationRef: 'auth', executionIdentityDigest: 'exec', controllerGeneration: 1, leaseGeneration: 1, claimReceiptRef: 'claim-receipt:c', claimReceiptDigest: 'd', canonicalRoot: '/tmp/r', canonicalCwd: '/tmp/r', workspaceRef: { workspaceId: 'ws', generation: 1 }, releaseConfirmed: true };
  const red = { id: 'r', checkId: 'unit', phase: 'red' as const, exitCode: 1, signal: null, timedOut: false, cleanup: 'confirmed' as const, assertionFailure: true, accessBinding };
  const green = { id: 'g', checkId: 'unit', phase: 'green' as const, exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed' as const, accessBinding };
  return {
    run: { ...run, status: 'running', tasks: [task] }, scope: { revision: 1, digest: 's'.repeat(64), baseClean: true }, plan: { standardPlanDigest: 'p'.repeat(64) },
    checks: [red, green], regression: { verification: { valid: true, reasons: [] }, binding: { logicalDigest: 'l', executionDigest: 'e' }, redEvidenceId: 'r', greenEvidenceId: 'g' },
    review: { verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, fresh: true, reused: false, attempt: { runId: 'rv', attemptId: 'ra' }, packageDigest: 'p', currentPackageDigest: 'p', schemaValid: true },
    snapshot: { ref: 's', digest: 'd'.repeat(64) }, report: { snapshotRef: 's', snapshotDigest: 'd'.repeat(64) }, handoff: { permitted: true, reasons: [] }, tasks: [task], integration: green,
  };
}

function runDirs(agentDir: string): string[] {
  const root = path.join(agentDir, 'workflows', 'v2', 'runs');
  return existsSync(root) ? readdirSync(root) : [];
}

function fakePi() {
  const handlers = new Map<string, (event: unknown, ctx: never) => unknown>();
  const commands = new Map<string, (args: string, ctx: never) => unknown>();
  const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: unknown, update: unknown, ctx: never) => Promise<unknown> }>();
  const sent: Array<{ message: { customType: string }; options?: { triggerTurn?: boolean } }> = [];
  const eventListeners = new Map<string, Set<(event: any) => unknown>>();
  const events: Array<{ name: string; data: any }> = [];
  const api = {
    events: {
      on(name: string, handler: (event: any) => unknown) { if (!eventListeners.has(name)) eventListeners.set(name, new Set()); eventListeners.get(name)!.add(handler); return () => eventListeners.get(name)!.delete(handler); },
      emit(name: string, data: any) { events.push({ name, data }); for (const handler of eventListeners.get(name) ?? []) handler(data); return undefined; },
    },
    on(event: string, handler: (event: unknown, ctx: never) => unknown) { handlers.set(event, handler); },
    registerCommand(name: string, options: { handler: (args: string, ctx: never) => unknown }) { commands.set(name, options.handler); },
    registerTool(tool: { name: string; execute: (id: string, params: Record<string, unknown>, signal: unknown, update: unknown, ctx: never) => Promise<unknown> }) { tools.set(tool.name, tool); },
    sendMessage(message: { customType: string }, options?: { triggerTurn?: boolean }) { sent.push({ message, ...(options === undefined ? {} : { options }) }); },
  };
  return { api, handlers, commands, tools, sent, events };
}

function context(sessionId = 'session-1') {
  const statuses: Array<[string, string | undefined]> = [];
  const notes: string[] = [];
  return {
    ctx: {
      cwd: '/tmp/work',
      hasUI: true,
      sessionManager: { getSessionId: () => sessionId },
      ui: { setStatus: (key: string, text: string | undefined) => statuses.push([key, text]), notify: (message: string) => notes.push(message) },
    } as never,
    statuses,
    notes,
  };
}

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-'));
  const { api, handlers, commands, tools, sent, events } = fakePi();
  createWorkflowHost(api as never, {
    agentDir: dir,
    playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
    defaultPlaybookId: 'feature-standard',
    planPlaybookId: 'plan-command',
  });
  const { ctx } = context();
  await handlers.get('session_start')?.({}, ctx);
  return { dir, handlers, commands, tools, sent, events, ctx, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('[H2-02] commands create a run and guard managed phase tools', async () => {
  const env = await setup();
  try {
    await env.commands.get('workflow')?.('start implement the feature', env.ctx);
    const run = (await env.tools.get('workflow')?.execute('call-1', { action: 'status' }, undefined, undefined, env.ctx)) as { details?: { status: string } };
    assert.equal(run.details?.status, 'ready');
    const blocked = env.handlers.get('tool_call')?.({ toolName: 'write' }, env.ctx);
    assert.equal((blocked as { block?: boolean }).block, true);
    const taskBlocked = env.handlers.get('tool_call')?.({ toolName: 'task' }, env.ctx);
    assert.equal((taskBlocked as { block?: boolean }).block, true, 'standalone task must wait for running state');
    assert.equal(env.handlers.get('tool_call')?.({ toolName: 'read' }, env.ctx), undefined);
    assert.equal(env.handlers.get('tool_call')?.({ toolName: 'workflow' }, env.ctx), undefined);
  } finally {
    await env.cleanup();
  }
});

test('[H2-02] advance only queues a handoff; settled consumes it with one wake', async () => {
  const env = await setup();
  try {
    await env.commands.get('workflow')?.('start implement the feature', env.ctx);
    const pending = (await env.tools.get('workflow')?.execute('call-9', { action: 'advance' }, undefined, undefined, env.ctx)) as { details?: { pendingHandoff?: { requestId: string } } };
    assert.equal(pending.details?.pendingHandoff?.requestId, 'call-9');
    assert.equal(env.sent.length, 0, 'tool callback must not execute the handoff');
    await env.handlers.get('agent_settled')?.({}, env.ctx);
    assert.equal(env.sent.length, 1);
    assert.equal(env.sent[0]?.options?.triggerTurn, true);
    const status = (await env.tools.get('workflow')?.execute('call-10', { action: 'status' }, undefined, undefined, env.ctx)) as { details?: { pendingHandoff?: unknown; cursor: { stageId: string } } };
    assert.equal(status.details?.pendingHandoff, undefined);
    assert.equal(status.details?.cursor.stageId, 'implement');
    await env.handlers.get('agent_settled')?.({}, env.ctx);
    assert.equal(env.sent.length, 1, 'settled must not wake twice');
  } finally {
    await env.cleanup();
  }
});

test('[H2-02] command plan starts a read-only run with zero main-model wake', async () => {
  const env = await setup();
  try {
    await env.commands.get('workflow')?.('plan investigate the bug', env.ctx);
    assert.equal(env.sent.length, 0);
    const run = (await env.tools.get('workflow')?.execute('call-1', { action: 'status' }, undefined, undefined, env.ctx)) as { details?: { mode: string } };
    assert.equal(run.details?.mode, 'plan');
    assert.equal((env.handlers.get('tool_call')?.({ toolName: 'bash' }, env.ctx) as { block?: boolean }).block, true);
    assert.equal((env.handlers.get('tool_call')?.({ toolName: 'task' }, env.ctx) as { block?: boolean }).block, true);
  } finally {
    await env.cleanup();
  }
});

test('[H2-02] command plan uses the injected read-only delegation and never wakes the main model', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-plan-'));
  try {
    const { api, handlers, commands, sent } = fakePi();
    let delegated = 0;
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      plan: {
        root: dir,
        spec: { version: 1, scopeDigest: 'a'.repeat(64), scopeRevision: 1, questions: [], sources: [] },
        delegation: { async delegate() { delegated += 1; return { status: 'succeeded', cleanup: 'confirmed', answers: {} }; } },
        gate: { async tryAcquire() { return { granted: true as const, leaseId: 'l1', token: 't1' }; }, async release() { return true; } },
      },
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('plan investigate the bug', ctx);
    assert.equal(delegated, 1);
    assert.equal(sent.length, 0, 'command plan must not wake the main model');
    assert.equal((host.state as { planResult?: { status?: string } }).planResult?.status, 'completed');
    const runDir = path.join(dir, 'workflows', 'v2', 'runs', readdirSync(path.join(dir, 'workflows', 'v2', 'runs'))[0] as string);
    const manifest = JSON.parse(readFileSync(path.join(runDir, 'plan-result.json'), 'utf8')) as { version: number; status: string; snapshotDigest?: string };
    assert.equal(manifest.version, 1);
    assert.equal(manifest.status, 'completed');
    assert.match(manifest.snapshotDigest ?? '', /^[0-9a-f]{64}$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-04] gates block handoff consumption and persist results', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-gates-'));
  try {
    const { api, handlers, commands, tools, sent, events } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      evidence: () => ({
        scope: { revision: 1, digest: 's'.repeat(64), baseClean: true },
        plan: { standardPlanDigest: 'p'.repeat(64) },
        checks: [{ id: 'g', checkId: 'unit', phase: 'green', exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed' }],
        regression: { verification: { valid: false, reasons: ['TEST_INPUT_DRIFT'] }, binding: { logicalDigest: 'l', executionDigest: 'e' } },
        snapshot: { ref: 'snap', digest: 'd'.repeat(64) },
        handoff: { permitted: true, reasons: [] },
      }),
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    await tools.get('workflow')?.execute('boot-1', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    const wakesBeforeGate = sent.length;
    await tools.get('workflow')?.execute('h-1', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    const status = (await tools.get('workflow')?.execute('h-2', { action: 'status' }, undefined, undefined, ctx)) as { details?: { status: string; blockReason?: string } };
    assert.equal(status.details?.status, 'blocked');
    assert.match(status.details?.blockReason ?? '', /G3:fail/);
    assert.equal(sent.length, wakesBeforeGate, 'blocked handoff must not wake the model');
    assert.equal((host.state as { gateResults?: { load(): unknown } }).gateResults?.load() !== undefined, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-04] passing gates allow the handoff wake', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-gates-ok-'));
  try {
    const accessBinding = { leaseRef: 'l', requestId: 'req', claimRef: 'c', mode: 'managed' as const, ownerRef: 'o', checkExecutionId: 'ce', operationIds: { acquire: 'a', spawn: 's', release: 'r' }, authorizationRef: 'auth', executionIdentityDigest: 'exec', controllerGeneration: 1, leaseGeneration: 1, claimReceiptRef: 'claim-receipt:c', claimReceiptDigest: 'd', canonicalRoot: '/tmp/r', canonicalCwd: '/tmp/r', workspaceRef: { workspaceId: 'ws', generation: 1 }, releaseConfirmed: true };
    const { api, handlers, commands, tools, sent, events } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      evidence: () => ({
        scope: { revision: 1, digest: 's'.repeat(64), baseClean: true },
        plan: { standardPlanDigest: 'p'.repeat(64) },
        checks: [
          { id: 'r', checkId: 'unit', phase: 'red', exitCode: 1, signal: null, timedOut: false, cleanup: 'confirmed', assertionFailure: true, accessBinding },
          { id: 'g', checkId: 'unit', phase: 'green', exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed', accessBinding },
        ],
        regression: { verification: { valid: true, reasons: [] }, binding: { logicalDigest: 'l', executionDigest: 'e' }, redEvidenceId: 'r', greenEvidenceId: 'g' },
        snapshot: { ref: 'snap', digest: 'd'.repeat(64) },
        handoff: { permitted: true, reasons: [] },
      }),
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    await tools.get('workflow')?.execute('boot-1', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    await tools.get('workflow')?.execute('h-1', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    assert.equal(sent.length, 2);
    const status = (await tools.get('workflow')?.execute('h-2', { action: 'status' }, undefined, undefined, ctx)) as { details?: { status: string; cursor: { stageId: string } } };
    assert.equal(status.details?.status, 'running');
    assert.equal(status.details?.cursor.stageId, 'verify');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-04] failed gates enter the bounded repair loop and expose it in status', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-repair-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      repair: { maxRounds: 3 },
      evidence: () => ({
        scope: { revision: 1, digest: 's'.repeat(64), baseClean: true },
        plan: { standardPlanDigest: 'p'.repeat(64) },
        checks: [{ id: 'g', checkId: 'unit', phase: 'green', exitCode: 0, signal: null, timedOut: false, cleanup: 'confirmed' }],
        regression: { verification: { valid: false, reasons: ['TEST_INPUT_DRIFT'] }, binding: { logicalDigest: 'l', executionDigest: 'e' } },
        snapshot: { ref: 'snap', digest: 'd'.repeat(64) },
        handoff: { permitted: true, reasons: [] },
      }),
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    await tools.get('workflow')?.execute('boot', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    await tools.get('workflow')?.execute('h-1', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    const status = (await tools.get('workflow')?.execute('s-1', { action: 'status' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const parsed = JSON.parse(status.content[0]?.text as string) as { repair?: { attempts: unknown[]; status: string } };
    assert.equal(parsed.repair?.attempts.length, 1);
    assert.equal(parsed.repair?.status, 'repairing');
    await commands.get('workflow')?.('repair 2 new hypothesis trace-1', ctx);
    const extended = (await tools.get('workflow')?.execute('s-2', { action: 'status' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const parsedExtended = JSON.parse(extended.content[0]?.text as string) as { repair?: { extensionsUsed: number } };
    assert.equal(parsedExtended.repair?.extensionsUsed, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-04] submit_artifact creates a pending approval and /workflow approve decides it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-approve-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
    });
    let seen = '';
    const ctx = {
      cwd: '/tmp/work',
      hasUI: true,
      sessionManager: { getSessionId: () => 'session-1' },
      ui: {
        setStatus: () => undefined,
        notify: () => undefined,
        confirm: async (_title: string, content: string) => { seen = content; return true; },
      },
    } as never;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    const submitted = (await tools.get('workflow')?.execute('a-1', { action: 'submit_artifact', kind: 'plan', content: 'FULL PLAN BODY' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const pending = JSON.parse(submitted.content[0]?.text as string) as { requestId: string; displayedDigest: string };
    await commands.get('workflow')?.('approve', ctx);
    assert.equal(seen, 'FULL PLAN BODY');
    assert.equal((host.state as { approvals: unknown[] }).approvals.length, 1);
    const approved = (host.state as { approvalStore?: { get(id: string): { status: string; displayedDigest: string } | undefined } }).approvalStore?.get(pending.requestId);
    assert.equal(approved?.status, 'approved');
    assert.equal(approved?.displayedDigest, pending.displayedDigest);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-04] rejecting or missing UI never records approval', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-approve-deny-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
    });
    const ctx = {
      cwd: '/tmp/work', hasUI: true, sessionManager: { getSessionId: () => 'session-1' },
      ui: { setStatus: () => undefined, notify: () => undefined, confirm: async () => false },
    } as never;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    await tools.get('workflow')?.execute('a-1', { action: 'submit_artifact', kind: 'plan', content: 'PLAN' }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    assert.equal((host.state as { approvals: unknown[] }).approvals.length, 0);

    const noUi = { cwd: '/tmp/work', hasUI: false, sessionManager: { getSessionId: () => 'session-1' }, ui: {} } as never;
    await handlers.get('session_start')?.({}, noUi);
    await tools.get('workflow')?.execute('a-2', { action: 'submit_artifact', kind: 'plan', content: 'PLAN2' }, undefined, undefined, noUi);
    await commands.get('workflow')?.('approve', noUi);
    assert.equal((host.state as { approvals: unknown[] }).approvals.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H4-01] host auto-selects the escalated variant and enforces entry evidence', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-h4-'));
  try {
    const { api, handlers, commands } = fakePi();
    const entry = () => ({
      goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
      specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
    });
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
      proposedRisk: 'simple',
      riskSignals: { auth: true },
      entry,
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    assert.equal((host.state as { playbook?: { id: string } }).playbook?.id, 'feature-complex');
    assert.equal((host.state as { store?: { load(): { risk: string } } }).store?.load().risk, 'complex');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H4-01] host blocks startup when required entry evidence is missing', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-h4-block-'));
  try {
    const { api, handlers, commands } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
      entry: () => ({}),
    });
    const { ctx, notes } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    assert.equal((host.state as { store?: unknown }).store, undefined);
    assert.ok(notes.some((note) => note.includes('PLAYBOOK_ENTRY_BLOCKED')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H4-01] command plan selects the investigation variant read-only', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-h4-plan-'));
  try {
    const { api, handlers, commands, sent } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('plan investigate the bug', ctx);
    assert.equal((host.state as { playbook?: { id: string; mode: string } }).playbook?.id, 'investigation-standard');
    assert.equal((host.state as { playbook?: { mode: string } }).playbook?.mode, 'plan');
    assert.equal(sent.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H4-02] host gates complex drafts behind independent review before approval', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-drafts-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
      proposedRisk: 'complex',
      review: {
        async review({ digest, reviewer }) {
          return { reviewer: `${reviewer}:host`, verdict: 'pass' as const, digest, model: 'fake', dimensions: { spec: 'pass' as const, quality: 'pass' as const }, attemptId: 'fake-attempt', attemptRunId: 'run-fake', fresh: true, reused: false, schemaValid: true };
        },
      },
      entry: () => ({
        goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
        specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
      }),
    });
    const { ctx } = context('session-main');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    const first = (await tools.get('workflow')?.execute('a-1', { action: 'submit_artifact', kind: 'spec', content: 'SPEC' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const firstBody = JSON.parse(first.content[0]?.text as string);
    assert.equal(firstBody.status, 'review_required');
    const legacy = (await tools.get('workflow')?.execute('a-2', { action: 'review_artifact', reviewer: 'primary', verdict: 'pass', targetDigest: firstBody.targetDigest }, undefined, undefined, ctx)) as { isError?: boolean };
    assert.equal(legacy.isError, true);
    const primary = (await tools.get('workflow')?.execute('a-3', { action: 'review', reviewer: 'primary', verdict: 'fail' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(primary.content[0]?.text as string).status, 'draft');
    assert.match(JSON.parse(primary.content[0]?.text as string).reasons[0], /DUAL_PASS_REVIEW_REQUIRED/);
    const reviewed = (await tools.get('workflow')?.execute('a-4', { action: 'review', reviewer: 'independent', verdict: 'fail' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(reviewed.content[0]?.text as string).status, 'reviewed');
    const approved = (await tools.get('workflow')?.execute('a-4', { action: 'submit_artifact', kind: 'spec', content: 'SPEC' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(approved.content[0]?.text as string).status, 'approval_pending');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-06] G4 rejects blocked drafts and uses artifact review kind', async () => {
  const reviewGatePlaybook: PlaybookDefinition = {
    version: 1,
    id: 'review-gate-complex',
    mode: 'coding',
    risk: 'complex',
    stages: [
      { id: 'spec', kind: 'artifact', skill: 'brainstorming', produces: 'spec' },
      { id: 'spec-review', kind: 'review', target: 'spec' },
      { id: 'next', kind: 'skill', skill: 'systematic-debugging' },
      { id: 'done', kind: 'complete' },
    ],
  };
  const scenarios = [
    {
      name: 'blocked',
      responses: [
        { verdict: 'pass' as const, dimensions: { spec: 'pass' as const, quality: 'pass' as const } },
        { verdict: 'fail' as const, dimensions: { spec: 'pass' as const, quality: 'fail' as const } },
      ],
      blocked: true,
    },
    {
      name: 'document',
      responses: [
        { verdict: 'pass' as const, dimensions: { spec: 'pass' as const, quality: 'not_applicable' as const } },
        { verdict: 'pass' as const, dimensions: { spec: 'pass' as const, quality: 'not_applicable' as const } },
      ],
      blocked: false,
    },
  ];
  for (const scenario of scenarios) {
    const dir = await mkdtemp(path.join(tmpdir(), `host-g4-${scenario.name}-`));
    try {
      const { api, handlers, commands, tools } = fakePi();
      let call = 0;
      createWorkflowHost(api as never, {
        agentDir: dir,
        playbooks: new PlaybookRegistry([reviewGatePlaybook]),
        defaultPlaybookId: 'review-gate-complex',
        planPlaybookId: 'review-gate-complex',
        entry: () => ({
          goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
          specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
        }),
        evidence: () => ({
          scope: { revision: 1, digest: 's'.repeat(64), baseClean: true },
          plan: { standardPlanDigest: 'p'.repeat(64) },
          checks: [],
          handoff: { permitted: true, reasons: [] },
          snapshot: { ref: 'snap', digest: 'd'.repeat(64) },
        }),
        review: {
          async review({ digest, reviewer }) {
            const entry = scenario.responses[call++] ?? { verdict: 'fail' as const, dimensions: { spec: 'fail' as const, quality: 'fail' as const } };
            return {
              reviewer: `${reviewer}:host-${call}`,
              verdict: entry.verdict,
              digest,
              model: 'fake',
              dimensions: entry.dimensions,
              attemptId: `attempt-${call}`,
              attemptRunId: `run-${call}`,
              fresh: true,
              reused: false,
              schemaValid: true,
            };
          },
        },
      });
      const { ctx } = context(`session-${scenario.name}`);
      await handlers.get('session_start')?.({}, ctx);
      await commands.get('workflow')?.('start implement', ctx);
      const submitted = (await tools.get('workflow')?.execute('g-1', { action: 'submit_artifact', kind: 'spec', content: 'SPEC' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
      assert.equal(JSON.parse(submitted.content[0]?.text as string).status, 'review_required');
      await tools.get('workflow')?.execute('g-2', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx);
      const independent = (await tools.get('workflow')?.execute('g-3', { action: 'review', reviewer: 'independent' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
      assert.equal(JSON.parse(independent.content[0]?.text as string).status, scenario.blocked ? 'blocked' : 'reviewed');
      await tools.get('workflow')?.execute('g-4', { action: 'advance' }, undefined, undefined, ctx);
      await handlers.get('agent_settled')?.({}, ctx);
      await tools.get('workflow')?.execute('g-5', { action: 'advance' }, undefined, undefined, ctx);
      await handlers.get('agent_settled')?.({}, ctx);
      const status = (await tools.get('workflow')?.execute('g-6', { action: 'status' }, undefined, undefined, ctx)) as { details?: { status: string; blockReason?: string; cursor: { stageId: string } } };
      const parsed = status.details;
      assert.notEqual(parsed, undefined);
      if (scenario.blocked) {
        assert.equal(parsed?.status, 'blocked');
        assert.match(parsed?.blockReason ?? '', /G4:/);
      } else {
        assert.equal(parsed?.status, 'running');
        assert.equal(parsed?.cursor.stageId, 'next');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test('[H4-02] host fan-out collect/verify/synthesize reports complete without touching Git', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-fanout-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('plan investigate', ctx);
    const source = 'a'.repeat(64);
    const started = (await tools.get('workflow')?.execute('f-1', { action: 'fanout_start', data: { budget: 10, members: [
      { id: 'm1', question: 'q1', sourceDigest: source, required: true },
      { id: 'm2', question: 'q2', sourceDigest: source, required: true },
    ] } }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(started.content[0]?.text as string).status, 'fanout_started');
    const collected = (await tools.get('workflow')?.execute('f-2', { action: 'fanout_collect', data: { memberId: 'm1', status: 'completed', sourceDigest: source, findings: [{ localId: 'f1', text: 'issue' }] } }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const findingId = JSON.parse(collected.content[0]?.text as string).findings[0].id as string;
    await tools.get('workflow')?.execute('f-3', { action: 'fanout_collect', data: { memberId: 'm2', status: 'completed', sourceDigest: source, findings: [] } }, undefined, undefined, ctx);
    await tools.get('workflow')?.execute('f-4', { action: 'fanout_verify', data: { verifierId: 'v1', findingId, verdict: 'confirmed', evidenceDigest: 'c'.repeat(64) } }, undefined, undefined, ctx);
    const synthesis = (await tools.get('workflow')?.execute('f-5', { action: 'fanout_synthesize' }, undefined, undefined, ctx)) as { content: Array<{ text: string }>; isError?: boolean };
    const parsed = JSON.parse(synthesis.content[0]?.text as string);
    assert.equal(parsed.status, 'complete');
    assert.equal(synthesis.isError, false);
    assert.equal(existsSync(parsed.evidenceFile), true, `fanout report is persisted: ${JSON.stringify(parsed)}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H4-03] host routes approval through Annotate v2 events and persists the decision', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-annotate-v2-'));
  try {
    const { api, handlers, commands, tools, events } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      annotate: true,
    });
    const { ctx } = context('session-main');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    const store = (host.state as unknown as { approvalStore?: { request(input: Record<string, unknown>): { requestId: string; generation: number; revision: number; targetDigest: string; displayedDigest: string }; decide(input: Record<string, unknown>): unknown } }).approvalStore;
    const stateRun = (host.state as unknown as { store?: { load(): { id: string; revision: number } } }).store?.load();
    assert.notEqual(store, undefined);
    assert.notEqual(stateRun, undefined);
    const specRequest = store!.request({ kind: 'spec', runId: stateRun!.id, sessionId: 'session-main', generation: 1, revision: stateRun!.revision, targetDigest: 'a'.repeat(64), content: 'SPEC', dependencyDigests: {} });
    store!.decide({ requestId: specRequest.requestId, decision: 'approved', expected: { generation: specRequest.generation, revision: specRequest.revision, targetDigest: specRequest.targetDigest, displayedDigest: specRequest.displayedDigest }, source: 'annotate' });
    (host.state as unknown as { approvals: Array<{ kind: string; targetDigest: string }> }).approvals.push({ kind: 'spec', targetDigest: 'a'.repeat(64) });
    const submitted = (await tools.get('workflow')?.execute('a-1', {
      action: 'submit_artifact', kind: 'plan', content: 'FULL PLAN BODY',
      data: { dependencyDigests: { spec: 'a'.repeat(64) }, path: '/tmp/PLAN.md' },
    }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const open = JSON.parse(submitted.content[0]?.text as string);
    assert.equal(open.status, 'review_requested');
    assert.match(open.targetDigest as string, /^[0-9a-f]{64}$/u);
    const openEvent = events.find((event) => event.name === 'pi-annotate:review:v2:open');
    assert.equal(openEvent?.data.request.expectedDigest, open.expectedDigest);
    assert.equal(existsSync(openEvent?.data.request.path as string), true, 'workflow writes immutable review bytes');
    assert.equal(readFileSync(openEvent?.data.request.path as string, 'utf8'), 'FULL PLAN BODY');
    const run = (await tools.get('workflow')?.execute('s-1', { action: 'status' }, undefined, undefined, ctx)) as { details?: { revision: number } };
    const revision = run.details?.revision as number;
    api.events.emit('pi-annotate:review:v2:ready', { protocolVersion: 2, requestId: open.requestId, generation: '1', displayedDigest: open.expectedDigest });
    assert.equal(events.find((event) => event.name === 'pi-annotate:review:v2:ack')?.data.status, 'accepted');
    api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: open.requestId, generation: '1', revision, stage: 'plan', displayedDigest: open.expectedDigest, action: 'approve' });
    const result = events.find((event) => event.name === 'pi-annotate:review:v2:decision-result');
    assert.equal(result?.data.accepted, true);
    const record = (host.state as { approvalStore?: { get(id: string): { status: string; source: string; dependencyDigests?: Record<string, string> } | undefined } }).approvalStore?.get(open.requestId);
    assert.equal(record?.status, 'approved');
    assert.equal(record?.source, 'annotate');
    assert.equal((record as { targetDigest?: string } | undefined)?.targetDigest, open.targetDigest);
    assert.equal(record?.dependencyDigests?.spec, 'a'.repeat(64));
    const approved = (host.state as { approvals: Array<{ kind: string }> }).approvals;
    assert.equal(approved.some((approval) => approval.kind === 'plan'), true);
    api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: open.requestId, generation: '1', revision, stage: 'plan', displayedDigest: open.expectedDigest, action: 'approve' });
    assert.equal(events.filter((event) => event.name === 'pi-annotate:review:v2:decision-result').at(-1)?.data.accepted, true);
    api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: open.requestId, generation: '1', revision, stage: 'plan', displayedDigest: 'b'.repeat(64), action: 'approve' });
    assert.equal(events.filter((event) => event.name === 'pi-annotate:review:v2:decision-result').at(-1)?.data.accepted, false);
    const stalePlan = await tools.get('workflow')?.execute('a-2', {
      action: 'submit_artifact', kind: 'plan', content: 'FULL PLAN BODY',
      data: { dependencyDigests: { spec: 'b'.repeat(64) } },
    }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(stalePlan.isError, true);
    assert.match(stalePlan.content?.[0]?.text ?? '', /APPROVAL_DEPENDENCY_STALE/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H5-04] /workflow help lists actions without creating or mutating a run', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-help-'));
  try {
    const { api, handlers, commands } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
    });
    const { ctx, notes } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('help', ctx);
    assert.equal((host.state as { store?: unknown }).store, undefined);
    assert.match(notes.at(-1) ?? '', /usage: \/workflow status/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H5-04] annotate auto uses native for short simple approvals and Annotate for complex/full text', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-auto-approve-'));
  try {
    const { api, handlers, commands, tools, events } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      annotate: 'auto',
    });
    const { ctx } = context('session-main');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    const native = (await tools.get('workflow')?.execute('auto-1', { action: 'submit_artifact', kind: 'plan', content: 'SHORT PLAN' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(native.content[0]?.text as string).status, 'approval_pending');
    assert.equal(events.some((event) => event.name === 'pi-annotate:review:v2:open'), false);
    const annotate = (await tools.get('workflow')?.execute('auto-2', { action: 'submit_artifact', kind: 'spec', content: 'FULL SPEC' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(annotate.content[0]?.text as string).status, 'review_requested');
    assert.equal(events.some((event) => event.name === 'pi-annotate:review:v2:open'), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H5-04] bare /workflow shows help and no-run status points to start/help', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-discover-'));
  try {
    const { api, handlers, commands } = fakePi();
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
    });
    const { ctx, notes } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('', ctx);
    assert.match(notes.at(-1) ?? '', /usage: \/workflow status/);
    assert.equal((host.state as { store?: unknown }).store, undefined);
    await commands.get('workflow')?.('status', ctx);
    assert.match(notes.at(-1) ?? '', /no active workflow; \/workflow start/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H6-03] host holds a controller lock for the active run and releases it on off', async () => {
  const env = await setup();
  try {
    await env.commands.get('workflow')?.('start implement', env.ctx);
    const run = (await env.tools.get('workflow')?.execute('s-1', { action: 'status' }, undefined, undefined, env.ctx)) as { details?: { id: string } };
    const runDir = path.join(env.dir, 'workflows', 'v2', 'runs', run.details?.id as string);
    const lockFile = path.join(runDir, 'controller.lock');
    assert.equal(existsSync(lockFile), true);
    await env.commands.get('workflow')?.('off', env.ctx);
    assert.equal(existsSync(lockFile), false);
  } finally {
    await env.cleanup();
  }
});

test('[H6-03] advance ignores model-supplied stageId and follows the cursor', async () => {
  const env = await setup();
  try {
    await env.commands.get('workflow')?.('start implement', env.ctx);
    await env.tools.get('workflow')?.execute('jump-1', { action: 'advance', stageId: 'delivery' }, undefined, undefined, env.ctx);
    await env.handlers.get('agent_settled')?.({}, env.ctx);
    const status = (await env.tools.get('workflow')?.execute('s-2', { action: 'status' }, undefined, undefined, env.ctx)) as { details?: { cursor: { stageId: string } } };
    assert.equal(status.details?.cursor.stageId, 'implement');
  } finally {
    await env.cleanup();
  }
});


test('[H7-06] writing complex Annotate approval records draft kind', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-writing-annotate-'));
  try {
    const { api, handlers, commands, tools, events } = fakePi();
    const playbook: PlaybookDefinition = {
      version: 1,
      id: 'writing-complex',
      mode: 'coding',
      risk: 'complex',
      stages: [
        { id: 'draft', kind: 'artifact', skill: 'writing-plans', produces: 'draft' },
        { id: 'draft-review', kind: 'review', target: 'draft' },
        { id: 'draft-approval', kind: 'approval', target: 'draft' },
        { id: 'done', kind: 'complete' },
      ],
    };
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([playbook]),
      defaultPlaybookId: 'writing-complex',
      planPlaybookId: 'writing-complex',
      proposedRisk: 'complex',
      annotate: true,
      review: {
        async review({ digest, reviewer }) {
          return { reviewer: `${reviewer}:host`, verdict: 'pass' as const, digest, model: 'fake', dimensions: { spec: 'pass' as const, quality: 'pass' as const }, attemptId: 'a', attemptRunId: 'run-fake', fresh: true, reused: false, schemaValid: true };
        },
      },
      entry: () => ({
        goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
        specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
      }),
    });
    const { ctx } = context('session-main');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start draft note', ctx);
    const first = (await tools.get('workflow')?.execute('w-1', { action: 'submit_artifact', kind: 'writing', content: 'DRAFT' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(first.content[0]?.text as string).status, 'review_required');
    const primary = (await tools.get('workflow')?.execute('w-2', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(primary.content[0]?.text as string).status, 'draft');
    const independent = (await tools.get('workflow')?.execute('w-3', { action: 'review', reviewer: 'independent' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(independent.content[0]?.text as string).status, 'reviewed');
    const approval = (await tools.get('workflow')?.execute('w-4', { action: 'submit_artifact', kind: 'writing', content: 'DRAFT' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(approval.content[0]?.text as string).status, 'review_requested');
    const open = events.find((event) => event.name === 'pi-annotate:review:v2:open');
    assert.equal(open?.data?.request?.stage, 'draft');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H6-03] annotate complex artifact still requires independent draft review', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-annotate-review-'));
  try {
    const { api, handlers, commands, tools, events } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
      proposedRisk: 'complex',
      annotate: true,
      entry: () => ({
        goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
        specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
      }),
    });
    const { ctx } = context('session-main');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    const submitted = (await tools.get('workflow')?.execute('d-1', { action: 'submit_artifact', kind: 'spec', content: 'SPEC' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(submitted.content[0]?.text as string).status, 'review_required');
    assert.equal(events.some((event) => event.name === 'pi-annotate:review:v2:open'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H6-03] host opens owner/workspace before start and closes them on off', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'host-runtime-'));
  const repo = path.join(root, 'repo');
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'h6@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'H6'], { cwd: root });
    writeFileSync(path.join(root, 'a.txt'), 'base');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: root });
    const { api, handlers, commands, tools } = fakePi();
    const calls: string[] = [];
    createWorkflowHost(api as never, {
      agentDir: path.join(root, 'agent'),
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      runtime: {
        async openOwner(input) { calls.push(`owner:${input.operationId}`); return { token: 'owner-token', generation: 1 }; },
        async closeOwner() { calls.push('owner-close'); return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; },
        async openWorkspace(input) { calls.push(`workspace:${input.baseOid.length}`); return { ref: { workspaceId: 'ws-1', generation: 1 }, root: path.join(root, 'ws') }; },
        async inspectWorkspace() { return { state: 'ready', claims: [] }; },
        async acquireWorkspaceClaim() { calls.push('workspace-claim'); return { claimRef: 'claim-1', token: 'claim-token' }; },
        async releaseWorkspaceClaim() { calls.push('workspace-release'); },
        async recoverWorkspaceClaim() {},
        async closeWorkspace() { calls.push('workspace-close'); return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; },
      },
    });
    const ctx = Object.assign({}, context().ctx as object, { cwd: root }) as never;
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    await tools.get('workflow')?.execute('scope-1', { action: 'submit_scope', content: 'scope: .', paths: ['**'] }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    assert.equal(calls.some((call) => call.startsWith('owner:')), true);
    assert.equal(calls.some((call) => call.startsWith('workspace:')), true);
    const status = (await tools.get('workflow')?.execute('s-1', { action: 'status' }, undefined, undefined, ctx)) as { content?: Array<{ text: string }> };
    const parsedStatus = JSON.parse(status.content?.[0]?.text as string) as { runtime?: { workspace?: { ref?: { workspaceId?: string } } } };
    assert.equal(parsedStatus.runtime?.workspace?.ref?.workspaceId, 'ws-1');
    await tools.get('workflow')?.execute('adv-1', { action: 'advance' }, undefined, undefined, ctx);
    await handlers.get('agent_settled')?.({}, ctx);
    const taskInput: Record<string, unknown> = { action: 'run', goal: 'g', mode: 'foreground', tasks: [{ agent: 'worker', task: 't' }] };
    const taskEvent = { toolName: 'task', input: taskInput };
    assert.equal(handlers.get('tool_call')?.(taskEvent, ctx), undefined);
    assert.deepEqual(taskInput.workspaceRef, { workspaceId: 'ws-1', generation: 1 });
    const conflicting = { toolName: 'task', input: { action: 'run', goal: 'g', mode: 'foreground', tasks: [{ agent: 'worker', task: 't' }], workspaceRef: { workspaceId: 'other', generation: 1 } } };
    assert.equal((handlers.get('tool_call')?.(conflicting, ctx) as { block?: boolean }).block, true);
    await commands.get('workflow')?.('off', ctx);
    assert.deepEqual(calls.slice(-2), ['workspace-close', 'owner-close']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('[H2-02] command plan resume reruns a non-completed plan with the same goal', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-plan-resume-'));
  try {
    const { api, handlers, commands } = fakePi();
    let delegated = 0;
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      plan: {
        root: dir,
        spec: { version: 1, scopeDigest: 'a'.repeat(64), scopeRevision: 1, questions: [], sources: [] },
        delegation: { async delegate() { delegated += 1; return delegated === 1 ? { status: 'failed', cleanup: 'unknown' } : { status: 'succeeded', cleanup: 'confirmed', answers: {} }; } },
        gate: { async tryAcquire() { return { granted: true as const, leaseId: 'l1', token: 't1' }; }, async release() { return true; } },
      },
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('plan investigate the bug', ctx);
    assert.equal((host.state as { planResult?: { status?: string } }).planResult?.status, 'blocked');
    await commands.get('workflow')?.('resume', ctx);
    assert.equal(delegated, 2);
    assert.equal((host.state as { planResult?: { status?: string } }).planResult?.status, 'completed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] before_agent_start injects Chat and auto-activates Bug Fix', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-auto-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const host = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks,
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      registry,
      autoActivate: true,
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    const chat = await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'hello there', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    assert.match(chat?.systemPrompt ?? '', /Workflow selection: chat/);
    assert.match(chat?.systemPrompt ?? '', /Answer the user directly/);
    assert.equal((host.state as { store?: unknown }).store, undefined);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the broken parser', systemPrompt: 'BASE' }, ctx);
    assert.equal((host.state as { store?: { load(): { playbookId: string } } }).store?.load().playbookId, 'bug-fix-simple');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] pin persists across host reopen, use is single-shot, off disables auto', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-selection-'));
  try {
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const makeHost = () => {
      const fake = fakePi();
      const host = createWorkflowHost(fake.api as never, {
        agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
        registry, autoActivate: true,
      });
      return { ...fake, host };
    };
    const first = makeHost();
    const { ctx } = context();
    await first.handlers.get('session_start')?.({}, ctx);
    await first.commands.get('workflow')?.('pin chat', ctx);
    const reopened = makeHost();
    await reopened.handlers.get('session_start')?.({}, ctx);
    const pinned = await reopened.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the broken parser', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    assert.match(pinned?.systemPrompt ?? '', /Workflow selection: chat \(pinned\)/);
    assert.equal((reopened.host.state as { store?: unknown }).store, undefined);

    await reopened.commands.get('workflow')?.('unpin', ctx);
    await reopened.commands.get('workflow')?.('use translate', ctx);
    const oneShot = await reopened.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the broken parser', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    assert.match(oneShot?.systemPrompt ?? '', /Workflow selection: translate \(explicit\)/);
    const next = await reopened.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the broken parser', systemPrompt: 'BASE' }, ctx);
    assert.notEqual(next, undefined);
    assert.equal((reopened.host.state as { store?: { load(): { playbookId: string } } }).store?.load().playbookId, 'bug-fix-simple');

    const offHost = makeHost();
    await offHost.handlers.get('session_start')?.({}, ctx);
    await offHost.commands.get('workflow')?.('off', ctx);
    const disabled = await offHost.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the broken parser', systemPrompt: 'BASE' }, ctx);
    assert.equal(disabled, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] select tool activates managed workflow and same-batch writes are blocked', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-select-'));
  try {
    const { api, handlers, tools } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const host = createWorkflowHost(api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true,
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    const selected = await tools.get('workflow')?.execute('select-1', { action: 'select', workflowId: 'bug-fix', goal: 'fix bug' }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(selected.isError, false);
    assert.equal((host.state as { pendingActivation?: unknown }).pendingActivation !== undefined, true);
    const pendingEdit = handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'calc.js' } }, ctx) as { reason?: string } | undefined;
    assert.match(pendingEdit?.reason ?? '', /WORKFLOW_ACTIVATION_PENDING/);
    await handlers.get('agent_settled')?.({}, ctx);
    assert.equal((host.state as { store?: { load(): { playbookId: string } } }).store?.load().playbookId, 'bug-fix-simple');

    await handlers.get('message_end')?.({ message: { role: 'assistant', content: [{ type: 'toolCall', name: 'workflow' }, { type: 'toolCall', name: 'edit' }] } }, ctx);
    const edit = handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'calc.js' } }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(edit?.block, true);
    assert.match(edit?.reason ?? '', /SAME_BATCH_SELECT_WRITE_BLOCKED/);
    const allowedSelect = handlers.get('tool_call')?.({ toolName: 'workflow', input: { action: 'select' } }, ctx);
    assert.equal(allowedSelect, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] scope approval is separate from phase writes and survives reopen', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-scope-'));
  try {
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const fake = fakePi();
    const host = createWorkflowHost(fake.api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true, approvalUI: async () => ({ decision: 'approve' }),
    });
    const { ctx, notes } = context();
    (ctx as { ui?: { confirm?: () => Promise<boolean> } }).ui!.confirm = async () => true;
    await fake.handlers.get('session_start')?.({}, ctx);
    await fake.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    const blocked = fake.handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'calc.js' } }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.match(blocked?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/);
    const pending = await fake.tools.get('workflow')?.execute('scope-1', { action: 'submit_scope', content: 'scope: calc.js', paths: ['calc.js'] }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(pending.isError, false);
    await fake.commands.get('workflow')?.('approve', ctx);
    assert.equal((host.state as { scopeAuthorized?: boolean }).scopeAuthorized, true);
    await fake.tools.get('workflow')?.execute('advance-1', { action: 'advance' }, undefined, undefined, ctx);
    const allowed = fake.handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'calc.js' } }, ctx) as { reason?: string } | undefined;
    assert.doesNotMatch(allowed?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/);
    const reapplied = await fake.tools.get('workflow')?.execute('scope-2', { action: 'submit_scope', content: 'scope: **', paths: ['**'] }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(reapplied.isError, true);
    assert.match(reapplied.content?.[0]?.text ?? '', /SCOPE_ALREADY_AUTHORIZED/u);
    assert.deepEqual((host.state as unknown as { scopeAllowedPaths?: readonly string[] }).scopeAllowedPaths, ['calc.js']);
    await fake.handlers.get('session_shutdown')?.({}, ctx);

    const reopenedFake = fakePi();
    const reopened = createWorkflowHost(reopenedFake.api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true,
    });
    await reopenedFake.handlers.get('session_start')?.({}, ctx);
    assert.equal((reopened.state as { scopeAuthorized?: boolean }).scopeAuthorized, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] explicit start requires scope approval and reload restores the requirement', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'host-start-scope-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'h@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'H'], { cwd: root });
    writeFileSync(path.join(root, 'a.txt'), 'base');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: root });
    const runtime: HostRuntimePorts = {
      async openOwner() { return { token: 'owner-token', generation: 1 }; },
      async closeOwner() { return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; },
      async openWorkspace() { return { ref: { workspaceId: 'ws-1', generation: 1 }, root: path.join(root, 'ws') }; },
      async inspectWorkspace() { return { state: 'ready', root: path.join(root, 'ws'), claims: [] }; },
      async acquireWorkspaceClaim() { return { claimRef: 'claim-1', token: 'claim-token' }; },
      async releaseWorkspaceClaim() {},
      async recoverWorkspaceClaim() {},
      async closeWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; },
    };
    const make = () => {
      const fake = fakePi();
      const host = createWorkflowHost(fake.api as never, { agentDir: path.join(root, 'agent'), playbooks: new PlaybookRegistry(builtinPlaybooks()), defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', runtime });
      return { host, ...fake };
    };
    const ctx = Object.assign({}, context().ctx as object, { cwd: root }) as never;
    const first = make();
    await first.handlers.get('session_start')?.({}, ctx);
    await first.commands.get('workflow')?.('start implement', ctx);
    const blocked = first.handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'a.txt' } }, ctx) as { reason?: string } | undefined;
    assert.match(blocked?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/);
    first.host.state.controller?.lock.release(first.host.state.controller.token);
    const reopened = make();
    await reopened.handlers.get('session_start')?.({}, ctx);
    await reopened.host.state.runtimeAttach;
    assert.equal(reopened.host.state.scopeRequired, true);
    const blockedTask = reopened.handlers.get('tool_call')?.({ toolName: 'task', input: { action: 'run', goal: 'g', mode: 'foreground', tasks: [{ agent: 'worker', task: 't' }] } }, ctx) as { reason?: string } | undefined;
    assert.match(blockedTask?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/);
    reopened.host.state.controller?.lock.release(reopened.host.state.controller.token);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('[H2-06] auto Bug Fix executes through the fixture port and completes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-autobug-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    let executed = 0;
    const host = createWorkflowHost(api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true,
      autoBugFix: async (_ctx, run) => { executed += 1; return { status: 'completed', reasons: [], evidenceIds: ['e2e:review'], gateContext: passGateContext(run) }; },
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    assert.equal(executed, 1);
    assert.equal((host.state as { store?: { load(): { status: string } } }).store?.load().status, 'completed');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] terminal run is cleared before a new auto activation', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-terminal-'));
  try {
    const { api, handlers, commands } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const host = createWorkflowHost(api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true,
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    const firstId = (host.state as { store?: { load(): { id: string } } }).store?.load().id;
    await commands.get('workflow')?.('cancel', ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    const secondId = (host.state as { store?: { load(): { id: string } } }).store?.load().id;
    assert.notEqual(secondId, firstId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] autoInline preauthorization is root-bound and can be disabled', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-inline-'));
  try {
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const create = (autoInline: { enabled: boolean; roots?: string[] } | undefined) => {
      const fake = fakePi();
      const host = createWorkflowHost(fake.api as never, {
        agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
        registry, autoActivate: true, ...(autoInline === undefined ? {} : { autoInline }),
      });
      return { fake, host };
    };
    const { ctx } = context();
    const enabled = create({ enabled: true, roots: ['/tmp/work'] });
    await enabled.fake.handlers.get('session_start')?.({}, ctx);
    await enabled.fake.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    assert.equal((enabled.host.state as { scopeAuthorized?: boolean }).scopeAuthorized, false);
    const beforeScope = enabled.fake.handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'x' } }, ctx) as { reason?: string } | undefined;
    assert.match(beforeScope?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/);
    const scopeResult = await enabled.fake.tools.get('workflow')?.execute('scope-1', { action: 'submit_scope', paths: ['calc.js'] }, undefined, undefined, ctx) as { content?: Array<{ text?: string }> };
    const scopeText = scopeResult?.content?.[0]?.text ?? '';
    assert.match(scopeText, /scope_authorized/u);
    assert.match(scopeText, /auto-inline/u);
    assert.equal((enabled.host.state as { scopeAuthorized?: boolean }).scopeAuthorized, true);
    assert.deepEqual((enabled.host.state as unknown as { scopeAllowedPaths?: readonly string[] }).scopeAllowedPaths, ['calc.js']);

    for (const autoInline of [undefined, { enabled: true, roots: ['/other/root'] }]) {
      const blocked = create(autoInline as never);
      await blocked.fake.handlers.get('session_start')?.({}, ctx);
      await blocked.fake.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
      const pending = await blocked.fake.tools.get('workflow')?.execute('scope-2', { action: 'submit_scope', paths: ['calc.js'] }, undefined, undefined, ctx) as { content?: Array<{ text?: string }> };
      assert.match(pending?.content?.[0]?.text ?? '', /approval_pending/u);
      assert.equal((blocked.host.state as { scopeAuthorized?: boolean }).scopeAuthorized, false);
      const edit = blocked.fake.handlers.get('tool_call')?.({ toolName: 'edit', input: { path: 'x' } }, ctx) as { reason?: string } | undefined;
      assert.match(edit?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/);
    }
    for (const paths of [['src/**'], ['src/*'], ['src/a?.js'], ['src/[ab].js']]) {
      const wildcard = create({ enabled: true, roots: ['/tmp/work'] });
      await wildcard.fake.handlers.get('session_start')?.({}, ctx);
      await wildcard.fake.handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
      const pending = await wildcard.fake.tools.get('workflow')?.execute('scope-wild', { action: 'submit_scope', paths }, undefined, undefined, ctx) as { content?: Array<{ text?: string }> };
      assert.match(pending?.content?.[0]?.text ?? '', /approval_pending/u, JSON.stringify(paths));
      assert.equal((wildcard.host.state as { scopeAuthorized?: boolean }).scopeAuthorized, false);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] same-batch barrier applies even when no run exists yet', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-reverse-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await handlers.get('message_end')?.({ message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash' }, { type: 'toolCall', name: 'workflow' }] } }, ctx);
    const blocked = handlers.get('tool_call')?.({ toolName: 'bash', input: { command: 'echo x' } }, ctx) as { reason?: string } | undefined;
    assert.match(blocked?.reason ?? '', /SAME_BATCH_SELECT_WRITE_BLOCKED/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] session Plan constraint blocks writes without an active run and persists', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-session-plan-'));
  try {
    const { api, handlers, commands } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const host = createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('plan-on', ctx);
    const blocked = handlers.get('tool_call')?.({ toolName: 'bash', input: { command: 'echo x' } }, ctx) as { reason?: string } | undefined;
    assert.match(blocked?.reason ?? '', /SESSION_PLAN_READ_ONLY/);
    const injected = await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'implement this', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    assert.match(injected?.systemPrompt ?? '', /Session Plan: read-only/);
    await commands.get('workflow')?.('plan-off', ctx);
    assert.equal(handlers.get('tool_call')?.({ toolName: 'bash', input: { command: 'echo x' } }, ctx), undefined);
    assert.equal((host.state as { executionConstraint?: string }).executionConstraint, 'default');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[V18] non-user provenance never auto-activates and duplicate user requests stay single-run', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-v18-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    for (const messageType of ['system', 'tool', 'extension', 'child', 'queued']) {
      await handlers.get('before_agent_start')?.({ messageType, prompt: 'fix the parser', systemPrompt: 'BASE' }, ctx);
    }
    assert.equal(runDirs(dir).length, 0);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the parser', systemPrompt: 'BASE' }, ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix the parser', systemPrompt: 'BASE' }, ctx);
    assert.equal(runDirs(dir).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[V20] Chat keeps a bounded 8-entry catalog without inlining other instructions', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-v20-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const directs = Array.from({ length: 12 }, (_, index) => ({ version: 1 as const, kind: 'direct' as const, id: `helper-${index}`, name: `Helper ${index}`, readOnly: true as const, instructions: `SECRET_INSTRUCTIONS_${index}` }));
    const registry = new WorkflowRegistryV2({ playbooks, directs: [CHAT_DIRECT, ...directs], managed: [bugFixFixture()] });
    createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    const result = await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'hello there', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    const prompt = result?.systemPrompt ?? '';
    const visible = [...prompt.matchAll(/helper-(\d+) \(direct\)/g)].length;
    assert.equal(visible, 6);
    assert.match(prompt, /more; query workflow catalog/u);
    assert.equal(prompt.includes('SECRET_INSTRUCTIONS_0'), false);
    assert.ok((prompt.length - 'BASE'.length) < 1200, 'Chat context stays bounded');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[V18] session switch does not carry the previous active run', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-switch-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const first = context('switch-a');
    await handlers.get('session_start')?.({}, first.ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix parser', systemPrompt: 'BASE' }, first.ctx);
    const second = context('switch-b');
    await handlers.get('session_start')?.({}, second.ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix parser', systemPrompt: 'BASE' }, second.ctx);
    assert.equal(runDirs(dir).length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-06] auto Bug Fix completion without evidence is blocked', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-autobug-unproven-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const host = createWorkflowHost(api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true,
      autoBugFix: async () => ({ status: 'completed', reasons: [] }),
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    assert.equal((host.state as { store?: { load(): { status: string; blockReason?: string } } }).store?.load().status, 'blocked');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('[H2-06] throwing autoBugFix blocks the newly created run', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-autobug-throw-'));
  try {
    const { api, handlers } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [bugFixFixture()] });
    const host = createWorkflowHost(api as never, {
      agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command',
      registry, autoActivate: true,
      autoBugFixAvailable: () => true,
      autoBugFix: async () => { throw new Error('fixture io failure'); },
    });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'fix broken parser', systemPrompt: 'BASE' }, ctx);
    const state = host.state as { store?: { load(): { status: string; blockReason?: string } } };
    assert.equal(state.store?.load().status, 'blocked');
    assert.match(state.store?.load().blockReason ?? '', /AUTO_BUGFIX_FAILED/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H4-05] explicit writing workflow creates a managed writing run without runtime', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-writing-'));
  try {
    const { api, handlers, commands } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [{ version: 1, kind: 'managed', id: 'writing', name: 'Writing', playbook: builtinPlaybook('writing', 'simple') }] });
    const host = createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const { ctx } = context();
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('use writing', ctx);
    const selected = await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'write a document', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    assert.match(selected?.systemPrompt ?? '', /Workflow selection: writing \(explicit\)/);
    assert.equal((host.state as { store?: { load(): { mode: string } } }).store?.load().mode, 'writing');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('[H4-05 V08] active run blocks new activation when bound definition changed', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-stale-'));
  try {
    const { api, handlers, commands } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [{ version: 1, kind: 'managed', id: 'writing', name: 'Writing', playbook: builtinPlaybook('writing', 'simple') }] });
    createWorkflowHost(api as never, { agentDir: dir, playbooks, defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', registry, autoActivate: true });
    const { ctx } = context('stale-session');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('use writing', ctx);
    await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'write a document', systemPrompt: 'BASE' }, ctx);
    registry.replace({ version: 1, kind: 'managed', id: 'writing', name: 'Writing v2', playbook: { ...builtinPlaybook('writing', 'simple'), stages: [{ id: 'draft', kind: 'artifact', skill: 'writing-plans', produces: 'draft' }, { id: 'done', kind: 'complete' }] } });
    await handlers.get('session_start')?.({}, ctx);
    const blocked = await handlers.get('before_agent_start')?.({ messageType: 'user', prompt: 'write another', systemPrompt: 'BASE' }, ctx) as { systemPrompt?: string } | undefined;
    assert.match(blocked?.systemPrompt ?? '', /STALE_WORKFLOW/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('[H4-02] fan-out dispatch uses real read-only Task delegation', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-fanout-dispatch-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir, playbooks: new PlaybookRegistry(builtinPlaybooks()), defaultPlaybookId: 'feature-standard', planPlaybookId: 'investigation-standard', autoPlaybook: true,
    });
    const { ctx } = context();
    (ctx as unknown as { executeTool?: unknown }).executeTool = async (_name: string, args: { goal: string }) => ({ isError: false, result: { content: [{ type: 'text', text: `finding for ${args.goal}` }] } });
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('plan investigate', ctx);
    const source = 'a'.repeat(64);
    await tools.get('workflow')?.execute('d-1', { action: 'fanout_start', data: { budget: 10, members: [{ id: 'm1', question: 'q1', sourceDigest: source, required: true }, { id: 'm2', question: 'q2', sourceDigest: source, required: true }] } }, undefined, undefined, ctx);
    const directTask = handlers.get('tool_call')?.({ toolName: 'task', input: { action: 'run', tasks: [{ agent: 'oracle', task: 'q1' }] } }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(directTask?.block, true);
    assert.match(directTask?.reason ?? '', /phase only allows read-only tools/u);
    const dispatched = await tools.get('workflow')?.execute('d-2', { action: 'fanout_dispatch', data: { agent: 'oracle' } }, undefined, undefined, ctx) as { content: Array<{ text: string }>; isError?: boolean };
    assert.equal(dispatched.isError, false);
    assert.equal(JSON.parse(dispatched.content[0]?.text as string).status, 'dispatched');
    const synthesis = await tools.get('workflow')?.execute('d-3', { action: 'fanout_synthesize' }, undefined, undefined, ctx) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(synthesis.content[0]?.text as string).findings.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test('[H5-01] live projection:v2 is emitted and read-only', async () => {
  const env = await setup();
  try {
    await env.commands.get('workflow')?.('start implement the feature', env.ctx);
    const projection = env.events.filter((entry) => entry.name === 'jackice:workflow:projection:v2').at(-1)?.data;
    assert.equal(projection?.protocolVersion, 2);
    assert.equal(projection?.sessionId, 'session-1');
    assert.equal(projection?.runId, env.events.find((entry) => entry.name === 'jackice:workflow:projection:v2')?.data?.runId);
    assert.equal(projection?.terminal, false);
    assert.ok(Array.isArray(projection?.phases));
    assert.ok(projection.phases.some((phase: { status: string }) => phase.status === 'active'));
  } finally {
    await env.cleanup();
  }
});

test('[H5-05/V09] selector pins the chosen workflow without starting a run', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-select-'));
  const { api, handlers, commands, events } = fakePi();
  let offered: string[] = [];
  createWorkflowHost(api as never, {
    agentDir: dir,
    playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
    defaultPlaybookId: 'feature-standard',
    planPlaybookId: 'plan-command',
    registry: new WorkflowRegistryV2({ playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]), directs: [CHAT_DIRECT], managed: [bugFixFixture()] }),
  });
  const ctx = {
    cwd: '/tmp/work',
    hasUI: true,
    sessionManager: { getSessionId: () => 'select-session' },
    ui: { setStatus: () => {}, notify: () => {}, select: async (_title: string, options: string[]) => { offered = options; return options.find((option) => option.startsWith('bug-fix ')); } },
  } as never;
  try {
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('select', ctx);
    assert.ok(offered.some((option) => option.startsWith('bug-fix ')));
    assert.equal(events.filter((entry) => entry.name === 'jackice:workflow:projection:v2').length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H5-05/V21] status and projection show definition source', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-source-'));
  const { api, handlers, commands, events } = fakePi();
  const statuses: Array<[string, string | undefined]> = [];
  createWorkflowHost(api as never, {
    agentDir: dir,
    playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
    defaultPlaybookId: 'feature-standard',
    planPlaybookId: 'plan-command',
    definitionSources: new Map([['feature', 'project']]),
  });
  const ctx = { cwd: '/tmp/work', hasUI: true, sessionManager: { getSessionId: () => 'source-session' }, ui: { setStatus: (key: string, text: string | undefined) => statuses.push([key, text]), notify: () => {} } } as never;
  try {
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement source', ctx);
    assert.ok(statuses.some(([, text]) => text?.includes('source=project')));
    const projection = events.filter((entry) => entry.name === 'jackice:workflow:projection:v2').at(-1)?.data;
    assert.equal(projection?.definitionSource, 'project');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-05] reconcile requires user confirmation, claim-before-lease order and fail-closed recovery', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-reconcile-'));
  try {
    const { api, handlers, commands } = fakePi();
    const recovered: string[] = [];
    const gate = {
      async hello() { return { version: 1, methods: ['hello', 'query', 'tryAcquire', 'release', 'recoverRelease'] }; },
      async query() { return { busy: false, executions: [], leases: [{ leaseId: 'l1', ownerRef: 'session-1', requestId: 'req-1', generation: 1, state: 'active' as const }] }; },
      async tryAcquire() { return { granted: true as const, leaseId: 'l1', token: 't1', record: { leaseId: 'l1', ownerRef: 'session-1', requestId: 'req-1', generation: 1, state: 'active' as const } }; },
      async release() { return true; },
      async recoverRelease(input: { leaseId: string; requestId: string }) { recovered.push(`lease:${input.leaseId}:${input.requestId}`); return { leaseId: input.leaseId, ownerRef: 'session-1', requestId: input.requestId, generation: 1, state: 'released' as const }; },
    };
    const runtime: HostRuntimePorts = {
      async openOwner() { return { token: 'owner-token', generation: 1 }; },
      async closeOwner() { return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; },
      async openWorkspace() { return { ref: { workspaceId: 'ws-1', generation: 1 }, root: path.join(dir, 'ws') }; },
      async inspectWorkspace() { return { state: 'ready', claims: [] }; },
      async acquireWorkspaceClaim() { return { claimRef: 'claim-1', token: 'claim-token' }; },
      async releaseWorkspaceClaim() {},
      async recoverWorkspaceClaim(input) { recovered.push(`claim:${input.operationId}`); },
      async closeWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; },
    };
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      gate,
      runtime,
    });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'h@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'H'], { cwd: dir });
    writeFileSync(path.join(dir, 'a.txt'), 'base');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
    const { ctx: baseCtx } = context();
    const ctx = Object.assign({}, baseCtx as object, { cwd: dir }) as never;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement the feature', ctx);
    const runId = runDirs(dir)[0] as string;
    const checkDir = path.join(dir, 'workflows', 'v2', 'runs', runId, 'check-evidence');
    mkdirSync(checkDir, { recursive: true });
    const evidenceFile = path.join(checkDir, 'ev-1.json');
    writeFileSync(evidenceFile, JSON.stringify({ id: 'ev-1', checkId: 'unit', cleanup: 'confirmed', accessBinding: { leaseRef: 'l1', claimRef: 'claim-1', ownerRef: 'session-1', requestId: 'req-1', workspaceRef: { workspaceId: 'ws-1', generation: 1 }, operationIds: { acquire: 'orig-acquire-op', spawn: 'orig-spawn-op', release: 'orig-release-op' }, releaseConfirmed: false } }));
    const blocked = handlers.get('tool_call')?.({ toolName: 'bash', input: {} }, ctx) as { block?: boolean; reason?: string };
    assert.equal(blocked.block, true);
    assert.match(String(blocked.reason), /RECONCILE_REQUIRED/u);
    const declinedCtx = Object.assign({}, ctx as object, { ui: { notify() {}, setStatus() {}, confirm: async () => false } }) as never;
    await commands.get('workflow')?.('reconcile', declinedCtx);
    assert.deepEqual(recovered, []);
    assert.equal(JSON.parse(readFileSync(evidenceFile, 'utf8')).accessBinding.releaseConfirmed, false);
    const confirmedCtx = Object.assign({}, ctx as object, { ui: { notify() {}, setStatus() {}, confirm: async () => true } }) as never;
    await commands.get('workflow')?.('reconcile', confirmedCtx);
    assert.deepEqual(recovered, ['claim:orig-release-op', 'lease:l1:req-1']);
    const reconciled = JSON.parse(readFileSync(evidenceFile, 'utf8')).accessBinding;
    assert.equal(reconciled.releaseConfirmed, false);
    assert.equal(reconciled.reconciled, true);
    recovered.length = 0;
    await commands.get('workflow')?.('reconcile', confirmedCtx);
    assert.deepEqual(recovered, []);

    const legacyFile = path.join(checkDir, 'ev-legacy.json');
    writeFileSync(legacyFile, JSON.stringify({ id: 'ev-legacy', checkId: 'legacy', cleanup: 'confirmed', accessBinding: { releaseConfirmed: false } }));
    await commands.get('workflow')?.('reconcile', confirmedCtx);
    assert.equal(JSON.parse(readFileSync(legacyFile, 'utf8')).accessBinding.releaseConfirmed, false);
    const unknownFile = path.join(checkDir, 'ev-unknown.json');
    writeFileSync(unknownFile, JSON.stringify({ id: 'ev-unknown', checkId: 'unknown', cleanup: 'unknown', accessBinding: { leaseRef: 'l1', claimRef: 'non-coding', ownerRef: 'session-1', requestId: 'req-1', releaseConfirmed: false, cleanupUnconfirmed: true } }));
    await commands.get('workflow')?.('reconcile', confirmedCtx);
    assert.equal(JSON.parse(readFileSync(unknownFile, 'utf8')).accessBinding.releaseConfirmed, false);
    const pendingConfirmed = path.join(checkDir, 'pending-p1.json');
    writeFileSync(pendingConfirmed, JSON.stringify({ id: 'p1', checkId: 'pending-unit', pending: true, cleanup: 'confirmed', accessBinding: { leaseRef: 'l1', claimRef: 'non-coding', ownerRef: 'session-1', requestId: 'req-1', releaseConfirmed: false, pendingId: 'p1' } }));
    const pendingUnknown = path.join(checkDir, 'pending-p2.json');
    writeFileSync(pendingUnknown, JSON.stringify({ id: 'p2', checkId: 'pending-unknown', pending: true, cleanup: 'unknown', accessBinding: { leaseRef: 'l1', claimRef: 'non-coding', ownerRef: 'session-1', requestId: 'req-1', releaseConfirmed: false, pendingId: 'p2' } }));
    recovered.length = 0;
    await commands.get('workflow')?.('reconcile', confirmedCtx);
    assert.deepEqual(recovered, ['lease:l1:req-1']);
    assert.equal(existsSync(pendingConfirmed), false);
    assert.equal(existsSync(pendingUnknown), true);
    const unboundFile = path.join(checkDir, 'ev-unbound.json');
    writeFileSync(unboundFile, JSON.stringify({ id: 'ev-unbound', checkId: 'unbound', cleanup: 'confirmed' }));
    const notes: string[] = [];
    const noteCtx = Object.assign({}, ctx as object, { ui: { notify(message: string) { notes.push(message); }, setStatus() {}, confirm: async () => true } }) as never;
    await commands.get('workflow')?.('reconcile', noteCtx);
    assert.equal(existsSync(unboundFile), true);
    assert.ok(notes.some((note) => note.includes('RECONCILE_BINDING_MISSING') && note.includes('reconcile_incomplete')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[R-SEC-07] task-loop intent retains protection until reconcile proves gate and workspace clean', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-intent-reconcile-'));
  try {
    const { api, handlers, commands } = fakePi();
    let gateState = { busy: true, executions: [] as Array<{ executionId: string; source: 'tool_bash' | 'user_bash'; sessionId: string; cwd: string; state: 'pending' | 'running' | 'finished' | 'unknown'; cleanup: 'pending' | 'confirmed' | 'unknown'; generation: number }>, leases: [] as Array<{ leaseId: string; ownerRef: string; requestId: string; generation: number; state: 'active' | 'released' }> };
    let claims: Array<{ claimRef: string; access: string; state: string }> = [];
    let inspectFails = false;
    const gate = {
      async hello() { return { version: 1, generation: 1, methods: ['hello', 'query', 'tryAcquire', 'release', 'recoverRelease'] }; },
      async query() { return gateState; },
      async tryAcquire(input: { ownerRef: string; requestId: string }) { return { granted: true as const, leaseId: 'l1', token: 't1', record: { leaseId: 'l1', ownerRef: input.ownerRef, requestId: input.requestId, generation: 1, state: 'active' as const } }; },
      async release() { return true; },
      async recoverRelease(input: { leaseId: string; requestId: string }) { return { leaseId: input.leaseId, ownerRef: 'session-loop', requestId: input.requestId, generation: 1, state: 'released' as const }; },
    };
    const runtime: HostRuntimePorts = {
      async openOwner() { return { token: 'owner-token', generation: 1 }; },
      async closeOwner() { return { state: 'closed' as const, ownerRef: 'session-loop', generation: 1 }; },
      async openWorkspace() { return { ref: { workspaceId: 'ws-loop', generation: 1 }, root: path.join(dir, 'ws') }; },
      async inspectWorkspace() { if (inspectFails) throw new Error('inspect unavailable'); return { state: 'ready', claims }; },
      async acquireWorkspaceClaim() { return { claimRef: 'claim-loop', token: 'claim-token' }; },
      async releaseWorkspaceClaim() {},
      async recoverWorkspaceClaim() {},
      async closeWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-loop', generation: 1 }; },
    };
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      gate,
      runtime,
    });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'h@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'H'], { cwd: dir });
    writeFileSync(path.join(dir, 'a.txt'), 'base');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
    const { ctx: baseCtx, notes } = context('session-loop');
    const ctx = Object.assign({}, baseCtx as object, { cwd: dir, ui: { notify(message: string) { notes.push(message); }, setStatus() {}, confirm: async () => true } }) as never;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement the feature', ctx);
    const runDir = path.join(dir, 'workflows', 'v2', 'runs', runDirs(dir)[0] as string);
    notes.length = 0;
    await commands.get('workflow')?.('status-json', ctx);
    const statusRun = (JSON.parse(notes[0] ?? '{}') as { run?: { id?: string; pendingHandoff?: { requestId?: string } } }).run;
    assert.equal(typeof statusRun?.id, 'string');
    const intentFile = path.join(runDir, 'task-loop-intent.json');
    writeFileSync(intentFile, JSON.stringify({ runId: statusRun!.id, ...(statusRun?.pendingHandoff?.requestId === undefined ? {} : { requestId: statusRun.pendingHandoff.requestId }), startedAt: Date.now() }));
    // gate busy：不得清除 intent
    notes.length = 0;
    await commands.get('workflow')?.('reconcile', ctx);
    assert.equal(existsSync(intentFile), true);
    assert.ok(notes.some((note) => note.includes('GATE_BUSY_OR_UNRECONCILED')));
    // unknown execution：不得清除
    gateState = { busy: false, executions: [{ executionId: 'e1', source: 'tool_bash', sessionId: 's', cwd: dir, state: 'unknown', cleanup: 'unknown', generation: 1 }], leases: [] };
    notes.length = 0;
    await commands.get('workflow')?.('reconcile', ctx);
    assert.equal(existsSync(intentFile), true);
    assert.ok(notes.some((note) => note.includes('GATE_BUSY_OR_UNRECONCILED')));
    // gate clean 但 workspace 仍有 active claim
    gateState = { busy: false, executions: [], leases: [] };
    claims = [{ claimRef: 'leftover-claim', access: 'write', state: 'active' }];
    notes.length = 0;
    await commands.get('workflow')?.('reconcile', ctx);
    assert.equal(existsSync(intentFile), true);
    assert.ok(notes.some((note) => note.includes('WORKSPACE_CLAIM_LEFTOVER:leftover-claim')));
    // workspace inspect 不可用
    claims = [];
    inspectFails = true;
    notes.length = 0;
    await commands.get('workflow')?.('reconcile', ctx);
    assert.equal(existsSync(intentFile), true);
    assert.ok(notes.some((note) => note.includes('WORKSPACE_INSPECT_UNAVAILABLE')));
    // 全部干净后才清除
    inspectFails = false;
    notes.length = 0;
    await commands.get('workflow')?.('reconcile', ctx);
    assert.equal(existsSync(intentFile), false);
    assert.ok(notes.some((note) => note.includes('"intentCleared": true') || note.includes('"intentCleared":true')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] production writing complex completes with scope, draft review, check and entry validation', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-writing-complete-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    mkdirSync(path.join(dir, 'workflows'), { recursive: true });
    writeFileSync(path.join(dir, 'workflows', 'checks.json'), JSON.stringify({
      'writing-check': { id: 'writing-check', argv: [process.execPath, '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], purpose: 'smoke', phase: 'integration', dispatchInputs: [] },
    }));
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [{ version: 1, kind: 'managed', id: 'writing', name: 'Writing', playbook: builtinPlaybook('writing', 'complex') }] });
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks,
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      registry,
      enforceProductionGates: true,
      gate: {
        async hello() { return { version: 1 as const, generation: 1, methods: ['hello', 'query', 'tryAcquire', 'release', 'recoverRelease'] }; },
        async query() { return { busy: false, executions: [], leases: [] }; },
        async tryAcquire(input) { return { granted: true as const, leaseId: 'l1', token: 't1', record: { leaseId: 'l1', ownerRef: input.ownerRef, requestId: input.requestId, generation: 1, state: 'active' as const } }; },
        async release() { return true; },
        async recoverRelease(input) { return { leaseId: input.leaseId, ownerRef: 'session-writing', requestId: input.requestId, generation: 1, state: 'released' as const }; },
      },
      review: {
        async review({ digest, reviewer }) {
          return { reviewer: `${reviewer}:host`, verdict: 'pass' as const, digest, model: 'fake', dimensions: { spec: 'pass' as const, quality: 'pass' as const }, attemptId: 'attempt-writing', attemptRunId: 'run-writing', fresh: true, reused: false, schemaValid: true };
        },
      },
    });
    const workDir = path.join(dir, 'work');
    mkdirSync(workDir, { recursive: true });
    const ctx = Object.assign({}, context('session-writing').ctx as object, { cwd: workDir }) as never;
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('use writing', ctx);
    await commands.get('workflow')?.('start write recovery note', ctx);
    await tools.get('workflow')?.execute('w-scope', { action: 'submit_scope', content: 'scope: recovery note', paths: ['**'] }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    const first = (await tools.get('workflow')?.execute('w-draft', { action: 'submit_artifact', kind: 'writing', content: '# Recovery\nSteps.' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    assert.equal(JSON.parse(first.content[0]?.text as string).status, 'review_required');
    await tools.get('workflow')?.execute('w-r1', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx);
    await tools.get('workflow')?.execute('w-r2', { action: 'review', reviewer: 'independent' }, undefined, undefined, ctx);
    await tools.get('workflow')?.execute('w-draft2', { action: 'submit_artifact', kind: 'writing', content: '# Recovery\nSteps.' }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    for (const id of ['w-a1', 'w-a2', 'w-a3']) {
      await tools.get('workflow')?.execute(id, { action: 'advance' }, undefined, undefined, ctx);
      await handlers.get('agent_settled')?.({}, ctx);
    }
    const status = (await tools.get('workflow')?.execute('w-status', { action: 'status' }, undefined, undefined, ctx)) as { content?: Array<{ text: string }> };
    const state = JSON.parse(status.content?.[0]?.text as string) as { run: { status: string; cursor: { stageId: string } } };
    assert.equal(state.run.status, 'completed', JSON.stringify(state));
    assert.equal(state.run.cursor.stageId, 'done');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] internal reviewer task rejects writable reviewer agent definition', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-reviewer-writable-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    mkdirSync(path.join(dir, 'agents'), { recursive: true });
    writeFileSync(path.join(dir, 'agents', 'reviewer.md'), '---\nname: reviewer\ntools: read, edit\n---\n');
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-complex',
      planPlaybookId: 'plan-command',
    });
    let taskCalls = 0;
    const base = context('session-reviewer-writable');
    const ctx = Object.assign({}, base.ctx as object, {
      executeTool: async () => { taskCalls += 1; return { isError: false, result: { details: { items: [{ ref: { runId: 'r', attemptId: 'a' }, outcome: { result: { output: JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }), cleanup: 'confirmed' } } }] }, content: [] } }; },
    }) as never;
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement feature', ctx);
    await tools.get('workflow')?.execute('rw-scope', { action: 'submit_scope', content: 'scope: feature', paths: ['**'] }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    await tools.get('workflow')?.execute('rw-spec', { action: 'submit_artifact', kind: 'spec', content: '# Spec' }, undefined, undefined, ctx);
    const reviewed = (await tools.get('workflow')?.execute('rw-review', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx)) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(reviewed.isError, true);
    assert.match(reviewed.content?.[0]?.text ?? '', /READ_ONLY_ROLE_CONFIG_INVALID:reviewer/u);
    assert.equal(taskCalls, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] pending approval in flight blocks writes and task dispatch', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-approval-flight-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      enforceProductionGates: true,
    });
    const { ctx } = context('session-approval-flight');
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement feature', ctx);
    await tools.get('workflow')?.execute('af-scope', { action: 'submit_scope', content: 'scope: feature', paths: ['**'] }, undefined, undefined, ctx);
    for (const toolName of ['write', 'edit', 'bash', 'task', 'mcp_write']) {
      const blocked = handlers.get('tool_call')?.({ toolName, input: { tasks: [{ agent: 'worker' }] } }, ctx) as { block?: boolean; reason?: string } | undefined;
      assert.equal(blocked?.block, true, `${toolName} must stay blocked while approval is pending`);
      assert.match(blocked?.reason ?? '', /SCOPE_AUTHORIZATION_REQUIRED/u);
    }
    assert.equal(handlers.get('tool_call')?.({ toolName: 'read', input: {} }, ctx), undefined);
    await commands.get('workflow')?.('approve', ctx);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] old controller token cannot release a reopened controller', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-old-token-'));
  try {
    const firstPi = fakePi();
    const make = (pi: ReturnType<typeof fakePi>) => {
      const host = createWorkflowHost(pi.api as never, {
        agentDir: dir,
        playbooks: new PlaybookRegistry(builtinPlaybooks()),
        defaultPlaybookId: 'feature-standard',
        planPlaybookId: 'plan-command',
      });
      return { host, ...pi };
    };
    const first = make(firstPi);
    const { ctx } = context('session-old-token');
    await first.handlers.get('session_start')?.({}, ctx);
    await first.commands.get('workflow')?.('start implement feature', ctx);
    const oldToken = first.host.state.controller?.token as string;
    first.host.state.controller?.lock.release(oldToken);
    const second = make(fakePi());
    await second.handlers.get('session_start')?.({}, ctx);
    assert.notEqual(second.host.state.controller?.token, oldToken);
    assert.equal(second.host.state.controller?.lock.release(oldToken), false);
    assert.equal(second.host.state.controller?.lock.release(second.host.state.controller.token), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] entry evidence requires explicit approval before it can satisfy entry', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-entry-approval-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks,
      defaultPlaybookId: 'bug-fix-standard',
      planPlaybookId: 'plan-command',
      enforceProductionGates: true,
    });
    const { ctx } = context('session-entry');
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start fix bug', ctx);
    const submitted = (await tools.get('workflow')?.execute('entry-1', { action: 'submit_entry_evidence', kind: 'reproduction', content: 'failing test reproduction' }, undefined, undefined, ctx)) as { content: Array<{ text: string }> };
    const pending = JSON.parse(submitted.content[0]?.text as string) as { status: string; approvalKind: string; targetDigest: string };
    assert.equal(pending.status, 'approval_pending');
    assert.equal(pending.approvalKind, 'reproduction');
    await commands.get('workflow')?.('approve', ctx);
    const runDir = path.join(dir, 'workflows', 'v2', 'runs', runDirs(dir)[0] as string);
    const approvals = readdirSync(path.join(runDir, 'approvals')).map((name) => JSON.parse(readFileSync(path.join(runDir, 'approvals', name), 'utf8')) as { kind?: string; targetDigest?: string; status?: string });
    assert.equal(approvals.some((entry) => entry.kind === 'reproduction' && entry.targetDigest === pending.targetDigest && entry.status === 'approved'), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] product check cleanup unknown retains pending evidence and blocks writes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-cleanup-unknown-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    mkdirSync(path.join(dir, 'workflows'), { recursive: true });
    const leaky = "const { spawn } = require('node:child_process'); spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600)'], { stdio: 'ignore' }); process.exit(0);";
    writeFileSync(path.join(dir, 'workflows', 'checks.json'), JSON.stringify({
      'leaky-check': { id: 'leaky-check', argv: [process.execPath, '-e', leaky], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], purpose: 'smoke', phase: 'integration', dispatchInputs: [] },
    }));
    const playbooks = new PlaybookRegistry(builtinPlaybooks());
    const registry = new WorkflowRegistryV2({ playbooks, managed: [{ version: 1, kind: 'managed', id: 'writing', name: 'Writing', playbook: builtinPlaybook('writing', 'simple') }] });
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks,
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      registry,
      enforceProductionGates: true,
      gate: {
        async hello() { return { version: 1 as const, generation: 1, methods: ['hello', 'query', 'tryAcquire', 'release', 'recoverRelease'] }; },
        async query() { return { busy: false, executions: [], leases: [] }; },
        async tryAcquire(input) { return { granted: true as const, leaseId: 'l1', token: 't1', record: { leaseId: 'l1', ownerRef: input.ownerRef, requestId: input.requestId, generation: 1, state: 'released' as const } }; },
        async release() { return false; },
        async recoverRelease(input) { return { leaseId: input.leaseId, ownerRef: 'session-cleanup', requestId: input.requestId, generation: 1, state: 'released' as const }; },
      },
    });
    const workDir = path.join(dir, 'work');
    mkdirSync(workDir, { recursive: true });
    const ctx = Object.assign({}, context('session-cleanup').ctx as object, { cwd: workDir }) as never;
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('use writing', ctx);
    await commands.get('workflow')?.('start write note', ctx);
    await tools.get('workflow')?.execute('c-scope', { action: 'submit_scope', content: 'scope: note', paths: ['**'] }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    let failed: unknown;
    try { await tools.get('workflow')?.execute('c-run', { action: 'run_check', checkId: 'leaky-check' }, undefined, undefined, ctx); } catch (error) { failed = error; }
    assert.notEqual(failed, undefined);
    const runDir = path.join(dir, 'workflows', 'v2', 'runs', runDirs(dir)[0] as string);
    const checkDir = path.join(runDir, 'check-evidence');
    const files = readdirSync(checkDir);
    assert.equal(files.some((name) => name.startsWith('pending-')), true);
    const blocked = handlers.get('tool_call')?.({ toolName: 'edit', input: {} }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(blocked?.block, true);
    assert.match(blocked?.reason ?? '', /RECONCILE_REQUIRED/u);
    await new Promise((resolve) => setTimeout(resolve, 800));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] coding write barrier blocks unknown tools and read-only agent overrides', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-tool-barrier-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    mkdirSync(path.join(dir, 'agents'), { recursive: true });
    writeFileSync(path.join(dir, 'agents', 'reviewer.md'), '---\nname: reviewer\ntools: read, edit\n---\n');
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      enforceProductionGates: true,
    });
    const { ctx } = context('session-barrier');
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement feature', ctx);
    await tools.get('workflow')?.execute('b-scope', { action: 'submit_scope', content: 'scope: feature', paths: ['**'] }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    const unknown = handlers.get('tool_call')?.({ toolName: 'mcp_write', input: {} }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(unknown?.block, true);
    assert.match(unknown?.reason ?? '', /only allows read-only tools/u);
    assert.equal(handlers.get('tool_call')?.({ toolName: 'read', input: {} }, ctx), undefined);
    const overriddenTask = handlers.get('tool_call')?.({ toolName: 'task', input: { action: 'run', tasks: [{ agent: 'reviewer', task: 'review' }] } }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(overriddenTask?.block, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H7-07] review without exact attempt run is rejected', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-review-attempt-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-complex',
      planPlaybookId: 'feature-complex',
      review: {
        async review({ digest, reviewer }) {
          return { reviewer: `${reviewer}:host`, verdict: 'pass' as const, digest, model: 'fake', dimensions: { spec: 'pass' as const, quality: 'pass' as const }, attemptId: 'attempt-only', fresh: true, reused: false, schemaValid: true };
        },
      },
    });
    const { ctx } = context('session-review-attempt');
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement feature', ctx);
    await tools.get('workflow')?.execute('ra-scope', { action: 'submit_scope', content: 'scope: feature', paths: ['**'] }, undefined, undefined, ctx);
    await commands.get('workflow')?.('approve', ctx);
    await tools.get('workflow')?.execute('ra-spec', { action: 'submit_artifact', kind: 'spec', content: '# Spec' }, undefined, undefined, ctx);
    const reviewed = (await tools.get('workflow')?.execute('ra-review', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx)) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(reviewed.isError, true);
    assert.match(reviewed.content?.[0]?.text ?? '', /ATTEMPT_RUN_MISSING/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[Convergence] activation-intent without runtime.json is reconciled and blocks further writes', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'host-activation-'));
  try {
    const dir = path.join(root, 'agent');
    const repo = path.join(root, 'repo');
    mkdirSync(repo, { recursive: true });
    writeFileSync(path.join(repo, 'file.txt'), 'base\n');
    execFileSync('git', ['-C', repo, 'init', '-q']);
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qm', 'base']);
    const { api, handlers, commands } = fakePi();
    const calls: string[] = [];
    let open = 0;
    const first = createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      enforceProductionGates: true,
      runtime: {
        async openOwner(input) { calls.push(`openOwner:${input.operationId}`); return { token: 'owner-token', generation: 1 }; },
        async closeOwner() { calls.push('closeOwner'); return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; },
        async openWorkspace() { open += 1; if (open === 1) return { ref: { workspaceId: 'ws-a', generation: 1 }, root: repo }; throw new Error('CRASHED_BEFORE_RUNTIME_JSON'); },
        async inspectWorkspace() { return { state: 'ready', claims: [] }; },
        async acquireWorkspaceClaim() { return { claimRef: 'claim-a', token: 'claim-token' }; },
        async releaseWorkspaceClaim() {},
        async recoverWorkspaceClaim() {},
        async closeWorkspace() { calls.push('closeWorkspace'); return { state: 'closed' as const, workspaceId: 'ws-a', generation: 1 }; },
      },
    });
    const ctx = Object.assign({}, context().ctx as object, { cwd: repo }) as never;
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    const runId = runDirs(dir)[0] as string;
    const runDir = path.join(dir, 'workflows', 'v2', 'runs', runId);
    first.state.controller?.lock.release(first.state.controller.token);
    rmSync(path.join(runDir, 'runtime.json'), { force: true });
    const intent = JSON.parse(readFileSync(path.join(runDir, 'activation-intent.json'), 'utf8')) as { operationId?: unknown; runId?: unknown };
    assert.equal(intent.operationId, runId);
    assert.equal(intent.runId, runId);
    const reopened = fakePi();
    const second = createWorkflowHost(reopened.api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'plan-command',
      enforceProductionGates: true,
      runtime: {
        async openOwner(input) { calls.push(`reopenOwner:${input.operationId}`); return { token: 'owner2', generation: 1 }; },
        async closeOwner() { calls.push('recloseOwner'); return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; },
        async openWorkspace() { return { ref: { workspaceId: 'ws-a', generation: 1 }, root: repo }; },
        async inspectWorkspace() { return { state: 'ready', claims: [] }; },
        async acquireWorkspaceClaim() { return { claimRef: 'claim-a', token: 'claim-token' }; },
        async releaseWorkspaceClaim() {},
        async recoverWorkspaceClaim() {},
        async closeWorkspace() { calls.push('recloseWorkspace'); return { state: 'closed' as const, workspaceId: 'ws-a', generation: 1 }; },
      },
    });
    await reopened.handlers.get('session_start')?.({}, ctx);
    await second.state.runtimeAttach;
    assert.equal(existsSync(path.join(runDir, 'activation-reconciled.json')), true, JSON.stringify({ calls, runId, store: second.state.store !== undefined, runtimeRestoreRequired: second.state.runtimeRestoreRequired, reconcileRequired: second.state.reconcileRequired, intent: existsSync(path.join(runDir, 'activation-intent.json')), runtime: existsSync(path.join(runDir, 'runtime.json')), mode: second.state.playbook?.mode }));
    assert.equal(calls.includes('recloseWorkspace'), true);
    assert.equal(calls.includes('recloseOwner'), true);
    const blocked = reopened.handlers.get('tool_call')?.({ toolName: 'write' }, ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(blocked?.block, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('[H7-05] reload restores runtime binding and fails closed when workspace is not ready', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'host-reload-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'h@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'H'], { cwd: root });
    writeFileSync(path.join(root, 'a.txt'), 'base');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: root });
    const runtime = (state: string): HostRuntimePorts => ({
      async openOwner() { return { token: 'owner-token', generation: 1 }; },
      async closeOwner() { return { state: 'closed' as const, ownerRef: 'session', generation: 1 }; },
      async openWorkspace() { return { ref: { workspaceId: 'ws-1', generation: 1 }, root: path.join(root, 'ws') }; },
      async inspectWorkspace() { return { state, ...(state === 'ready' ? { root: path.join(root, 'ws') } : {}), claims: [] }; },
      async acquireWorkspaceClaim() { return { claimRef: 'claim-1', token: 'claim-token' }; },
      async releaseWorkspaceClaim() {},
      async recoverWorkspaceClaim() {},
      async closeWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-1', generation: 1 }; },
    });
    const make = (runtimePorts: HostRuntimePorts) => {
      const { api, handlers, commands, tools } = fakePi();
      const host = createWorkflowHost(api as never, {
        agentDir: path.join(root, 'agent'),
        playbooks: new PlaybookRegistry([gamePlaybook, planPlaybook]),
        defaultPlaybookId: 'feature-standard',
        planPlaybookId: 'plan-command',
        runtime: runtimePorts,
      });
      return { host, handlers, commands, tools };
    };
    const ctx = Object.assign({}, context().ctx as object, { cwd: root }) as never;
    (ctx as { ui: { confirm?: () => Promise<boolean> } }).ui.confirm = async () => true;
    const first = make(runtime('ready'));
    await first.handlers.get('session_start')?.({}, ctx);
    await first.commands.get('workflow')?.('start implement the feature', ctx);
    await first.tools.get('workflow')?.execute('scope-1', { action: 'submit_scope', content: 'scope: .', paths: ['**'] }, undefined, undefined, ctx);
    await first.commands.get('workflow')?.('approve', ctx);
    await first.tools.get('workflow')?.execute('a-1', { action: 'advance' }, undefined, undefined, ctx);
    await first.handlers.get('agent_settled')?.({}, ctx);
    const runId = runDirs(path.join(root, 'agent'))[0] as string;
    first.host.state.controller?.lock.release(first.host.state.controller.token);

    const ready = make(runtime('ready'));
    await ready.handlers.get('session_start')?.({}, ctx);
    await ready.host.state.runtimeAttach;
    assert.equal(ready.host.state.runtime?.workspace?.ref.workspaceId, 'ws-1');
    const taskInput: Record<string, unknown> = { action: 'run', goal: 'g', mode: 'foreground', tasks: [{ agent: 'worker', task: 't' }] };
    assert.equal(ready.handlers.get('tool_call')?.({ toolName: 'task', input: taskInput }, ctx), undefined);
    assert.deepEqual(taskInput.workspaceRef, { workspaceId: 'ws-1', generation: 1 });
    ready.host.state.controller?.lock.release(ready.host.state.controller.token);

    const closed = make(runtime('closed'));
    await closed.handlers.get('session_start')?.({}, ctx);
    assert.equal(closed.host.state.runtime?.workspace, undefined);
    const blocked = closed.handlers.get('tool_call')?.({ toolName: 'task', input: { action: 'run', goal: 'g', mode: 'foreground', tasks: [{ agent: 'worker', task: 't' }] } }, ctx) as { block?: boolean; reason?: string };
    assert.equal(blocked.block, true);
    assert.match(String(blocked.reason), /RUNTIME_WORKSPACE_REQUIRED/u);
    assert.equal(runId.length > 0, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('[R-IMPL-01] host review rejects reused and duplicate-attempt staging results', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'host-review-fresh-'));
  try {
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, {
      agentDir: dir,
      playbooks: new PlaybookRegistry(builtinPlaybooks()),
      defaultPlaybookId: 'feature-standard',
      planPlaybookId: 'investigation-standard',
      autoPlaybook: true,
      proposedRisk: 'complex',
      entry: () => ({
        goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
        specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
      }),
    });
    const { ctx } = context('session-review-fresh');
    let state = 'reused';
    let ref = { runId: 'r1', attemptId: 'a1' };
    (ctx as unknown as { executeTool?: unknown }).executeTool = async () => ({
      isError: false,
      result: {
        details: {
          items: [{
            ref,
            outcome: { result: { output: JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }), state, cleanup: 'confirmed' } },
          }],
        },
        content: [],
      },
    });
    await handlers.get('session_start')?.({}, ctx);
    await commands.get('workflow')?.('start implement', ctx);
    await tools.get('workflow')?.execute('rf-spec', { action: 'submit_artifact', kind: 'spec', content: '# Spec' }, undefined, undefined, ctx);
    const reused = await tools.get('workflow')?.execute('rf-review-1', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(reused.isError, true);
    assert.match(reused.content?.[0]?.text ?? '', /REVIEW_NOT_ELIGIBLE:reused/u);
    state = 'succeeded';
    ref = { runId: 'r2', attemptId: 'a2' };
    const primary = await tools.get('workflow')?.execute('rf-review-2', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(primary.isError, false);
    const duplicate = await tools.get('workflow')?.execute('rf-review-3', { action: 'review', reviewer: 'independent' }, undefined, undefined, ctx) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(duplicate.isError, true);
    assert.match(duplicate.content?.[0]?.text ?? '', /REVIEW_NOT_ELIGIBLE:REUSED_ATTEMPT/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
