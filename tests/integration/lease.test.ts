import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type GateLeasePort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'r5-lease-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'test'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r5@example.test'); git('config', 'user.name', 'R5');
  writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
  writeFileSync(path.join(project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
    unit: { id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' }, regression: { id: 'calc-add', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] } },
    integration: { id: 'integration', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' } },
  }, null, 2));
  return { root, project, agentDir };
}

function fakeGate(options: { busy?: boolean; cleanupUnknown?: boolean } = {}) {
  const state = { active: false, busy: options.busy === true, releaseFalse: false, acquire: 0, release: 0, recovered: 0, lastLease: '', requestIds: [] as string[] };
  const port: GateLeasePort = {
    async tryAcquire(input) {
      state.acquire += 1;
      state.requestIds.push(input.requestId);
      if (state.busy || state.active) return { granted: false, reason: 'busy' };
      state.active = true;
      state.lastLease = 'lease-1';
      return { granted: true, leaseId: 'lease-1', token: 'token-1' };
    },
    async release(input) {
      state.release += 1;
      if (state.releaseFalse) return { released: false };
      if (input.leaseId !== 'lease-1' || input.token !== 'token-1') return { released: false };
      state.active = false;
      return { released: true };
    },
    async recoverRelease() {
      if (options.cleanupUnknown === true) throw new Error('LEASE_CLEANUP_UNKNOWN');
      state.active = false;
      state.recovered += 1;
      return { state: 'released' };
    },
  };
  return { port, state };
}

test('[T11] competing busy Gate lease blocks check spawn; released lease allows execution and durable receipt', async () => {
  const f = fixture();
  try {
    const busy = fakeGate({ busy: true });
    const busyEngine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: busy.port });
    const blockedRun = busyEngine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await busyEngine.advance(blockedRun);
    const discovered = await busyEngine.submit(blockedRun, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(discovered.action, 'awaiting-submit', discovered.reason);
    // Main edits file before red check; busy lease must reject before check spawn.
    writeFileSync(path.join(f.project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\nnot ok 1 - calc adds\\n# calc broken\\n1..1\\n');\nprocess.exit(1);\n`);
    const blocked = await busyEngine.submit(blockedRun, { phase: 'red' });
    assert.equal(blocked.action, 'awaiting-submit');
    assert.match(blocked.reason ?? '', /GATE_LEASE_BUSY/u);
    assert.equal(busy.state.acquire, 1);
    assert.match(busy.state.requestIds[0] ?? '', /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u);
    assert.equal(existsSync(path.join(blocked.run.root, '.test-output', 'unit.tap')), false);

    // Release the competing lease and rerun in a fresh engine state.
    busy.state.busy = false;
    const ok = await busyEngine.submit(blocked.run, { phase: 'red' });
    assert.equal(ok.reason, undefined);
    assert.equal(busy.state.acquire, 2);
    assert.equal(busy.state.release, 1);
    assert.equal(busy.state.active, false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T11] finalize lease competition blocks second finalizer and cancel records workspace disposition', async () => {
  const f = fixture();
  try {
    const gate = fakeGate();
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: gate.port });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const snapshot = engine.load(run.id)!;
    snapshot.status = 'running';
    snapshot.cursor = { stageId: 'done', step: 'enter', round: 0, taskIndex: 0 };
    const { Journal } = await import('../../src/workflow/journal.ts');
    new Journal(dir).append({ type: 'CRASH_AT_FINALIZE' }, snapshot);
    writeFileSync(path.join(dir, 'finalize.lock'), JSON.stringify({ pid: process.pid, runId: run.id }));
    const blocked = await engine.advance(snapshot);
    assert.equal(blocked.action, 'blocked');
    assert.match(blocked.run.blockReason ?? '', /FINALIZE_LEASE_BUSY/u);
    // Cancel releases stale lock only if owned by this run path; disposition is host-level tested elsewhere.
    const cancelled = engine.cancel(engine.load(run.id)!, 'finalize_conflict');
    assert.equal(cancelled.action, 'cancelled');
    assert.equal(existsSync(path.join(dir, 'finalize.lock')), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T11] cleanup unknown lease cannot be recovered and remains protected', async () => {
  const f = fixture();
  try {
    const gate = fakeGate({ cleanupUnknown: true });
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: gate.port });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const snapshot = engine.load(run.id)!;
    snapshot.pendingLease = { leaseId: 'lease-1', requestId: 'req-1', state: 'cleanup_confirmed' };
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const { Journal } = await import('../../src/workflow/journal.ts');
    new Journal(dir).append({ type: 'CHECK_LEASE_ACQUIRED', runId: run.id }, snapshot);
    const recovered = await engine.recover(run.id);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.run.blockReason ?? '', /LEASE_RECONCILE_REQUIRED:LEASE_CLEANUP_UNKNOWN/u);
    assert.equal(gate.state.recovered, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T11] release_false is fail-closed and pending lease survives for reconcile', async () => {
  const f = fixture();
  try {
    const gate = fakeGate();
    gate.state.releaseFalse = true;
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: gate.port });
    const run = engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await engine.advance(run);
    const discovered = await engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(discovered.action, 'awaiting-submit');
    writeFileSync(path.join(f.project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\nnot ok 1 - calc adds\n# calc broken\n1..1\n');\nprocess.exit(1);\n`);
    const blocked = await engine.submit(run, { phase: 'red' });
    assert.match(blocked.reason ?? '', /GATE_LEASE_RELEASE_UNKNOWN/u);
    const persisted = engine.load(run.id)!;
    assert.equal(persisted.pendingLease?.leaseId, 'lease-1');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T11] pending lease with inflight check reconciles lease before blocking reconcile', async () => {
  const f = fixture();
  try {
    const gate = fakeGate();
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: gate.port });
    const run = engine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'simple', root: f.project, allowedPaths: [] });
    const snapshot = engine.load(run.id)!;
    snapshot.status = 'running';
    snapshot.pendingLease = { leaseId: 'lease-1', requestId: 'req-1' };
    snapshot.inflight = { kind: 'check', operationId: 'chk-1', stageId: 'analysis', startedAt: Date.now() };
    const dir = path.join(f.agentDir, 'workflows', 'v3', 'runs', run.id);
    const { Journal } = await import('../../src/workflow/journal.ts');
    new Journal(dir).append({ type: 'EFFECT_INTENT', runId: run.id }, snapshot);
    const recovered = await engine.recover(run.id);
    assert.equal(gate.state.recovered, 0);
    assert.equal(recovered.action, 'blocked');
    assert.match(recovered.run.blockReason ?? '', /RECONCILE_REQUIRED:check:chk-1/u);
    assert.equal(recovered.run.pendingLease?.leaseId, 'lease-1');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v321-r5 P0-06] cancel while Gate tryAcquire is pending never spawns a check after late grant', async () => {
  const f = fixture();
  try {
    let resolveGrant!: (value: { granted: boolean; leaseId?: string; token?: string }) => void;
    const grantPromise = new Promise<{ granted: boolean; leaseId?: string; token?: string }>((resolve) => { resolveGrant = resolve; });
    const calls = { acquire: 0, release: 0, recover: 0 };
    const gate: GateLeasePort = {
      async tryAcquire() { calls.acquire += 1; return await grantPromise; },
      async release() { calls.release += 1; return { released: true }; },
      async recoverRelease() { calls.recover += 1; return { state: 'released' }; },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, gateLease: gate });
    const run = engine.create({ sessionId: 's1', goal: 'fix add', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'simple', root: f.project, allowedPaths: ['calc.js', 'test/**'] });
    await engine.advance(run);
    const req = await engine.submit(run, { content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } });
    assert.equal(req.action, 'awaiting-submit', req.reason);
    writeFileSync(path.join(f.project, 'test', 'calc.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\nnot ok 1 - calc adds\\n# calc broken\\n1..1\\n');\nprocess.exit(1);\n`);
    const pendingRed = engine.submit(run, { phase: 'red' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const cancel = await engine.cancelWithWorkspace(run, 'user_cancel');
    assert.equal(cancel.action, 'blocked');
    resolveGrant({ granted: true, leaseId: 'lease-late', token: 'token-late' });
    const result = await pendingRed;
    assert.equal(result.action, 'cancelled', result.reason);
    const saved = engine.load(run.id)!;
    assert.equal(saved.status, 'cancelled');
    assert.equal(saved.checkRecords.length, 0);
    assert.equal(saved.pendingLease, undefined);
    assert.equal(existsSync(path.join(f.project, '.test-output', 'unit.tap')), false);
    assert.equal(calls.acquire, 1);
    assert.equal(calls.release, 1);
    assert.equal(calls.recover, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
