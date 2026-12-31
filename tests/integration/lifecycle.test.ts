import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type WorkspaceClosePort } from '../../src/workflow/engine.ts';
import { Journal } from '../../src/workflow/journal.ts';
import { captureGitBaseline } from '../../src/workflow/scope.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'r5-lifecycle-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r5@example.test'); git('config', 'user.name', 'R5');
  writeFileSync(path.join(project, 'README.md'), 'r5\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  return { root, project, agentDir };
}

function makeEngine(agentDir: string, workspaceClose?: WorkspaceClosePort): WorkflowEngine {
  let engine: WorkflowEngine;
  engine = new WorkflowEngine({
    agentDir,
    agentPort: { async run(input) { engine.recordObservedEvidence(input.run, ['README.md']); return { content: { body: 'report', coverage: ['README.md'], evidenceRefs: ['README.md'] } }; } },
    ...(workspaceClose === undefined ? {} : { workspaceClose }),
  });
  return engine;
}

function investigationRun(engine: WorkflowEngine, project: string, workspaceRef?: { workspaceId: string; generation: number }) {
  return engine.create({
    sessionId: 's1',
    goal: 'investigate',
    loaded: { id: 'investigation', definition: definitionOf('investigation') },
    risk: 'standard',
    root: project,
    allowedPaths: [],
    ...(workspaceRef === undefined ? {} : { workspaceRef }),
  });
}

function appendState(agentDir: string, run: ReturnType<WorkflowEngine['create']>, event: unknown): void {
  new Journal(path.join(agentDir, 'workflows', 'v3', 'runs', run.id)).append(event, run);
}

test('[P0-03] cancel refuses unknown inflight operation and preserves reconcile state', () => {
  const f = fixture();
  try {
    const engine = makeEngine(f.agentDir);
    const run = investigationRun(engine, f.project);
    const state = engine.load(run.id)!;
    state.inflight = { kind: 'check', operationId: 'op-unknown', stageId: 'analysis', startedAt: Date.now() };
    appendState(f.agentDir, state, { type: 'SIMULATE_UNKNOWN_INFLIGHT' });
    const result = engine.cancel(state, 'user_cancel');
    assert.equal(result.action, 'blocked');
    assert.match(result.reason ?? '', /CANCEL_RECONCILE_REQUIRED/u);
    const saved = engine.load(run.id)!;
    assert.notEqual(saved.status, 'cancelled');
    assert.equal(saved.inflight?.operationId, 'op-unknown');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('[P0-03] finalize requires a verified workspace close receipt before completed', async () => {
  const f = fixture();
  try {
    const missingPortEngine = makeEngine(f.agentDir);
    const blockedRun = investigationRun(missingPortEngine, f.project, { workspaceId: 'ws-1', generation: 1 });
    const blocked = await missingPortEngine.advance(blockedRun);
    assert.equal(blocked.action, 'blocked');
    assert.match(blocked.reason ?? '', /WORKSPACE_RECONCILE_REQUIRED/u);
    assert.notEqual(missingPortEngine.load(blockedRun.id)?.status, 'completed');

    const calls: Parameters<WorkspaceClosePort['close']>[0][] = [];
    const closePort: WorkspaceClosePort = {
      async close(input) {
        calls.push(input);
        return { workspaceId: input.ref.workspaceId, generation: input.ref.generation, state: 'closed' };
      },
    };
    const engine = makeEngine(f.agentDir, closePort);
    const run = investigationRun(engine, f.project, { workspaceId: 'ws-1', generation: 1 });
    const completed = await engine.advance(run);
    assert.equal(completed.action, 'awaiting-delivery', completed.reason);
    const sealed = engine.recordResponseDelivery(run.id, { text: 'report', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealed?.status, 'completed');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.ref, { workspaceId: 'ws-1', generation: 1 });
    assert.equal(calls[0]?.disposition, 'retain');
    const saved = engine.load(run.id)!;
    assert.equal(saved.status, 'completed');
    assert.equal(saved.workspaceClosed?.state, 'closed');
    assert.equal(saved.workspaceClosed?.disposition, 'retain');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('[P0-03] cancelWithWorkspace closes workspace and blocks cancellation on close failure', async () => {
  const f = fixture();
  try {
    const calls: Parameters<WorkspaceClosePort['close']>[0][] = [];
    const engine = makeEngine(f.agentDir, {
      async close(input) {
        calls.push(input);
        return { workspaceId: input.ref.workspaceId, generation: input.ref.generation, state: 'closed' };
      },
    });
    const blockedDirect = investigationRun(engine, f.project, { workspaceId: 'ws-1', generation: 1 });
    const direct = engine.cancel(blockedDirect, 'user_cancel');
    assert.equal(direct.action, 'blocked');
    assert.match(direct.reason ?? '', /WORKSPACE_RECONCILE_REQUIRED/u);
    assert.notEqual(engine.load(blockedDirect.id)?.status, 'cancelled');

    const run = investigationRun(engine, f.project, { workspaceId: 'ws-2', generation: 1 });
    const cancelled = await engine.cancelWithWorkspace(run, 'user_cancel');
    assert.equal(cancelled.action, 'cancelled');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.ref, { workspaceId: 'ws-2', generation: 1 });
    assert.equal(cancelled.run.workspaceClosed?.state, 'closed');
    assert.equal(engine.load(run.id)?.status, 'cancelled');

    const failEngine = makeEngine(f.agentDir, {
      async close() { throw new Error('WORKSPACE_CLAIMED'); },
    });
    const failRun = investigationRun(failEngine, f.project, { workspaceId: 'ws-3', generation: 1 });
    const failed = await failEngine.cancelWithWorkspace(failRun, 'user_cancel');
    assert.equal(failed.action, 'blocked');
    assert.match(failed.reason ?? '', /WORKSPACE_RECONCILE_REQUIRED/u);
    assert.notEqual(failEngine.load(failRun.id)?.status, 'cancelled');
    assert.equal(failEngine.load(failRun.id)?.workspaceClosed, undefined);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('[P0-03] recover retries finalize workspace close after blocked close failure', async () => {
  const f = fixture();
  try {
    let attempts = 0;
    const engine = makeEngine(f.agentDir, {
      async close(input) {
        attempts += 1;
        if (attempts === 1) throw new Error('WORKSPACE_CLAIMED');
        return { workspaceId: input.ref.workspaceId, generation: input.ref.generation, state: 'closed' };
      },
    });
    const run = investigationRun(engine, f.project, { workspaceId: 'ws-5', generation: 1 });
    const first = await engine.advance(run);
    assert.equal(first.action, 'blocked');
    assert.match(first.reason ?? '', /WORKSPACE_RECONCILE_REQUIRED/u);
    assert.equal(engine.load(run.id)?.status, 'blocked');
    assert.ok(engine.load(run.id)?.finalize !== undefined);
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'awaiting-delivery', recovered.reason);
    const sealed = engine.recordResponseDelivery(run.id, { text: 'report', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealed?.status, 'completed');
    assert.equal(attempts, 2);
    const saved = engine.load(run.id)!;
    assert.equal(saved.status, 'completed');
    assert.equal(saved.workspaceClosed?.state, 'closed');
    assert.equal(saved.finalize, undefined);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('[P0-03] finalizing recovery also requires and records workspace close receipt', async () => {
  const f = fixture();
  try {
    const calls: Parameters<WorkspaceClosePort['close']>[0][] = [];
    const engine = makeEngine(f.agentDir, {
      async close(input) {
        calls.push(input);
        return { workspaceId: input.ref.workspaceId, generation: input.ref.generation, state: 'closed' };
      },
    });
    const run = investigationRun(engine, f.project, { workspaceId: 'ws-4', generation: 1 });
    const state = engine.load(run.id)!;
    const baseline = captureGitBaseline(f.project);
    state.status = 'finalizing';
    state.cursor = { ...state.cursor, step: 'complete' };
    state.finalize = { snapshotDigest: baseline.digest, changedPaths: [], beganAt: Date.now() };
    appendState(f.agentDir, state, { type: 'SIMULATE_FINALIZING_CRASH' });
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'completed', recovered.reason);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.ref, { workspaceId: 'ws-4', generation: 1 });
    const saved = engine.load(run.id)!;
    assert.equal(saved.status, 'completed');
    assert.equal(saved.workspaceClosed?.state, 'closed');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
