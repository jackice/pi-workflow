import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWorkflowHost } from '../../src/integrations/host.ts';
import { captureGitBaseline } from '../../src/evidence/scope.ts';
import { builtinPlaybooks } from '../../src/playbooks/builtin.ts';
import { PlaybookRegistry } from '../../src/playbooks/schema.ts';

function fakePi() {
  const handlers = new Map<string, (event: unknown, ctx: never) => unknown>();
  const commands = new Map<string, (args: string, ctx: never) => unknown>();
  const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: unknown, update: unknown, ctx: never) => Promise<unknown> }>();
  const eventListeners = new Map<string, Set<(event: unknown) => unknown>>();
  const api = {
    on(event: string, handler: (event: unknown, ctx: never) => unknown) { handlers.set(event, handler); },
    registerCommand(name: string, options: { handler: (args: string, ctx: never) => unknown }) { commands.set(name, options.handler); },
    registerTool(tool: { name: string; execute: (...args: never[]) => Promise<unknown> }) { tools.set(tool.name, tool as never); },
    sendMessage() {},
    events: {
      on(name: string, handler: (event: unknown) => unknown) { if (!eventListeners.has(name)) eventListeners.set(name, new Set()); eventListeners.get(name)!.add(handler); return () => eventListeners.get(name)!.delete(handler); },
      emit(name: string, data: unknown) { for (const handler of eventListeners.get(name) ?? []) handler(data); },
    },
  };
  return { api, handlers, commands, tools };
}

function repoFixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'convergence-repo-'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(root, '.gitignore'), '.test-output/\n');
  writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(path.join(root, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); console.log(JSON.stringify({ case: 'add-positive', status: 'pass' })); } catch (error) { report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); console.error(JSON.stringify({ case: 'add-positive', status: 'fail', message: String(error.message) })); process.exitCode = 1; }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\n");
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', 'commit', '-qm', 'base'], { cwd: root });
  const agentDir = mkdtempSync(path.join(tmpdir(), 'convergence-agent-'));
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const addCheck = { id: 'add', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
  const multiplyCheck = { id: 'multiply', argv: ['node', 'multiply.test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js', 'multiply.test.mjs'], report: { format: 'json', path: '.test-output/multiply.json', expectedCase: 'multiply-positive' }, regression: { id: 'multiply', expectedFailure: 'MULTIPLY_MISSING', testInputs: ['multiply.test.mjs'] } };
  const integration = { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs'] };
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ add: addCheck, multiply: multiplyCheck, integration }, null, 2));
  return { root, agentDir };
}

function makeHost(input: { root: string; agentDir: string; defaultPlaybookId: string; extraReview?: boolean; annotate?: boolean | 'auto' }) {
  const { api, handlers, commands, tools } = fakePi();
  const notes: string[] = [];
  let reviewCount = 0;
  const ctx = {
    cwd: input.root,
    hasUI: true,
    sessionManager: { getSessionId: () => 'session-convergence' },
    ui: { notify(message: string) { notes.push(message); }, async confirm() { return true; }, setStatus() {} },
    async executeTool(_name: string, args: { tasks: Array<{ name: string }> }) {
      const name = args.tasks[0]!.name;
      if (name === 'implement-task-a-green-1') writeFileSync(path.join(input.root, 'calc.js'), 'export const add = (a, b) => a + b;\n');
      if (name === 'implement-task-b-red-1') {
        writeFileSync(path.join(input.root, 'multiply.test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport * as calc from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(calc.add(2, 3), 5, 'PREDECESSOR_ADD_NOT_RESTORED'); assert.equal(typeof calc.multiply, 'function', 'MULTIPLY_MISSING'); assert.equal(calc.multiply(3, 4), 12); report.tests.push({ name: 'multiply-positive', status: 'passed' }); console.log('multiply pass'); } catch (error) { report.tests.push({ name: 'multiply-positive', status: 'failed', message: String(error.message) }); console.error(String(error.message)); process.exitCode = 1; }\nwriteFileSync('.test-output/multiply.json', JSON.stringify(report));\n");
        writeFileSync(path.join(input.root, 'all-tests.mjs'), 'await import("./test.mjs");\nawait import("./multiply.test.mjs");\n');
      }
      if (name === 'implement-task-b-green-1') writeFileSync(path.join(input.root, 'calc.js'), 'export const add = (a, b) => a + b;\nexport const multiply = (a, b) => a * b;\n');
      if (name.startsWith('review')) {
        return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` }, outcome: { result: { cleanup: 'confirmed', state: 'succeeded', output: JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }) } } }] }, content: [{ type: 'text', text: 'pass' }] } };
      }
      return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` }, outcome: { result: { cleanup: 'confirmed', state: 'succeeded', output: 'DONE' } } }] }, content: [{ type: 'text', text: 'DONE' }] } };
    },
  };
  const host = createWorkflowHost(api as never, {
    agentDir: input.agentDir,
    playbooks: new PlaybookRegistry(builtinPlaybooks()),
    defaultPlaybookId: input.defaultPlaybookId,
    planPlaybookId: 'investigation-standard',
    enforceProductionGates: true,
    annotate: input.annotate ?? false,
    review: {
      async review({ reviewer, digest, kind }) {
        reviewCount += 1;
        const dimensions = kind === 'spec' || kind === 'investigation' || kind === 'writing'
          ? { spec: 'pass' as const, quality: 'not_applicable' as const }
          : { spec: 'pass' as const, quality: 'pass' as const };
        return { reviewer: `${reviewer}:host-${reviewCount}`, verdict: 'pass' as const, digest, model: 'fake', dimensions, attemptId: `attempt-${reviewCount}`, attemptRunId: `run-${reviewCount}`, fresh: true, reused: false, schemaValid: true };
      },
    },
    gate: {
      async query() { return { busy: false, executions: [], leases: [] }; },
      async tryAcquire() { return { granted: true, leaseId: 'lease-conv', token: 'lease-token', record: { leaseId: 'lease-conv', ownerRef: 'session-convergence', requestId: 'req', generation: 1, state: 'active' } }; },
      async release() { return true; },
    } as never,
    runtime: {
      async openOwner() { return { token: 'owner-token', generation: 1 }; },
      async closeOwner() { return { state: 'closed' as const, ownerRef: 'session-convergence', generation: 1 }; },
      async openWorkspace() { return { ref: { workspaceId: 'ws-conv', generation: 1 }, root: input.root }; },
      async inspectWorkspace() { return { state: 'ready', root: input.root, claims: [] }; },
      async acquireWorkspaceClaim() { return { claimRef: 'claim-conv', token: 'claim-token' }; },
      async releaseWorkspaceClaim() {},
      async recoverWorkspaceClaim() {},
      async closeWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-conv', generation: 1 }; },
    },
  });
  return { handlers, commands, tools, ctx, notes, host, api };
}

const textOf = (value: unknown) => (value as { content?: Array<{ text?: string }>; isError?: boolean; details?: unknown });
const runTool = async (env: ReturnType<typeof makeHost>, id: string, params: Record<string, unknown>) => {
  const result = await env.tools.get('workflow')!.execute(id, params, undefined, undefined, env.ctx as never) as { content?: Array<{ text?: string }>; isError?: boolean; details?: unknown };
  return result;
};
const runCommand = async (env: ReturnType<typeof makeHost>, args: string) => { await env.commands.get('workflow')!(args, env.ctx as never); };
const settle = async (env: ReturnType<typeof makeHost>) => { await env.handlers.get('agent_settled')?.({}, env.ctx as never); };
const statusOf = async (env: ReturnType<typeof makeHost>) => {
  const result = await runTool(env, 'status', { action: 'status' });
  const body = JSON.parse(result.content?.[0]?.text ?? '{}') as { run?: { id: string; status: string; cursor: { stageId: string }; blockReason?: string; tasks?: Array<{ status: string }> }; reconcileRequired?: boolean };
  return body;
};

test('[Convergence] Simple coding uses reducer stage, real managed checks, fresh review, G5 and finalize', async () => {
  const { root, agentDir } = repoFixture();
  try {
    const env = makeHost({ root, agentDir, defaultPlaybookId: 'feature-simple' });
    await env.handlers.get('session_start')?.({}, env.ctx as never);
    await runCommand(env, 'start implement feature');
    await runTool(env, 'scope', { action: 'submit_scope', content: 'scope: solve add', paths: ['**'] });
    await runCommand(env, 'approve');
    const task = { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] };
    const submitted = await runTool(env, 'tasks', { action: 'submit_tasks', tasks: [task] });
    assert.equal(submitted.isError, false);
    await runTool(env, 'adv0', { action: 'advance' });
    await settle(env);
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'implement');
    writeFileSync(path.join(root, 'external-writer.txt'), 'external-v1\n');
    await runTool(env, 'adv', { action: 'advance' });
    await settle(env);
    const afterLoop = await statusOf(env);
    assert.equal(afterLoop.run?.blockReason, undefined, JSON.stringify(afterLoop));
    assert.equal(afterLoop.run?.cursor.stageId, 'verify', JSON.stringify({ afterLoop, notes: env.notes }));
    const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
    const runId = readdirSync(runsRoot)[0] as string;
    const runDir = path.join(runsRoot, runId);
    const reviewFile = path.join(runDir, 'final-review.json');
    const originalReview = readFileSync(reviewFile, 'utf8');
    const tamperedReview = JSON.parse(originalReview) as Record<string, unknown>;
    tamperedReview.currentPackageDigest = '0'.repeat(64);
    writeFileSync(reviewFile, JSON.stringify(tamperedReview));
    await runTool(env, 'neg-review', { action: 'advance' });
    await settle(env);
    const oldReview = await statusOf(env);
    assert.equal(oldReview.run?.status, 'blocked', JSON.stringify(oldReview));
    assert.match(oldReview.run?.blockReason ?? '', /REVIEW_PACKAGE_DRIFT/u);
    assert.equal(existsSync(path.join(runDir, 'delivery-receipt.json')), false);
    writeFileSync(reviewFile, originalReview);
    await runCommand(env, 'resume');
    const checksFile = path.join(agentDir, 'workflows', 'checks.json');
    const originalChecks = readFileSync(checksFile, 'utf8');
    writeFileSync(checksFile, `${originalChecks}\n`);
    await runTool(env, 'neg-manifest', { action: 'advance' });
    await settle(env);
    const changedManifest = await statusOf(env);
    assert.equal(changedManifest.run?.status, 'blocked', JSON.stringify(changedManifest));
    assert.match(changedManifest.run?.blockReason ?? '', /CHECK_MANIFEST_CHANGED/u);
    writeFileSync(checksFile, originalChecks);
    await runCommand(env, 'resume');
    const checkDir = path.join(runDir, 'check-evidence');
    let integrationFile = '';
    let originalIntegration = '';
    for (const name of readdirSync(checkDir)) {
      if (!name.endsWith('.json') || name.startsWith('pending-')) continue;
      const file = path.join(checkDir, name);
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { definition?: { phase?: string }; accessBinding?: { releaseConfirmed?: boolean } };
      if (parsed.definition?.phase === 'integration') {
        integrationFile = file;
        originalIntegration = readFileSync(file, 'utf8');
        parsed.accessBinding = { ...(parsed.accessBinding ?? {}), releaseConfirmed: false };
        writeFileSync(file, JSON.stringify(parsed));
        break;
      }
    }
    assert.notEqual(integrationFile, '');
    const unconfirmed = await runTool(env, 'neg-release', { action: 'advance' }) as { isError?: boolean; content?: Array<{ text?: string }> };
    assert.equal(unconfirmed.isError, true, JSON.stringify(unconfirmed));
    assert.match(unconfirmed.content?.[0]?.text ?? '', /RECONCILE_REQUIRED/u);
    writeFileSync(integrationFile, originalIntegration);
    writeFileSync(path.join(root, 'external-writer.txt'), 'external-v2\n');
    await runTool(env, 'neg-drift', { action: 'advance' });
    await settle(env);
    const drift = await statusOf(env);
    assert.equal(drift.run?.status, 'blocked', JSON.stringify(drift));
    assert.match(drift.run?.blockReason ?? '', /SNAPSHOT_DRIFT/u);
    writeFileSync(path.join(root, 'external-writer.txt'), 'external-v1\n');
    await runCommand(env, 'resume');
    await runTool(env, 'adv2', { action: 'advance' });
    await settle(env);
    const done = await statusOf(env);
    assert.equal(done.run?.status, 'completed', JSON.stringify({ done, notes: env.notes }));
    assert.equal(done.run?.tasks?.every((entry) => entry.status === 'done'), true);
    assert.equal(existsSync(path.join(runDir, 'delivery-receipt.json')), true);
    assert.equal(existsSync(path.join(runDir, 'final-review.json')), true);
    assert.equal(existsSync(path.join(runDir, 'regression.json')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('[Convergence] untracked file content change alters baseline digest', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'scope-digest-'));
  try {
    writeFileSync(path.join(root, 'draft.txt'), 'v1\n');
    writeFileSync(path.join(root, 'base.txt'), 'base\n');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', 'base.txt'], { cwd: root });
    execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', 'commit', '-qm', 'base'], { cwd: root });
    const first = captureGitBaseline(root).digest;
    writeFileSync(path.join(root, 'draft.txt'), 'v2\n');
    const second = captureGitBaseline(root).digest;
    assert.notEqual(first, second);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[Convergence] corrupt finalize receipt stays finalizing for reconciliation', async () => {
  const { root, agentDir } = repoFixture();
  try {
    const env = makeHost({ root, agentDir, defaultPlaybookId: 'feature-simple' });
    await env.handlers.get('session_start')?.({}, env.ctx as never);
    await runCommand(env, 'start implement feature');
    await runTool(env, 'scope', { action: 'submit_scope', content: 'scope: solve add', paths: ['**'] });
    await runCommand(env, 'approve');
    const task = { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] };
    await runTool(env, 'tasks', { action: 'submit_tasks', tasks: [task] });
    await runTool(env, 'adv0', { action: 'advance' });
    await settle(env);
    await runTool(env, 'adv', { action: 'advance' });
    await settle(env);
    const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
    const runDir = path.join(runsRoot, readdirSync(runsRoot)[0] as string);
    const forged = { version: 1, report: { version: 1, schema: 'delivery-report@1', digest: '0'.repeat(64), runId: 'forged', tasks: ['t1'], checksDigest: 'a'.repeat(64), reviewDigest: 'b'.repeat(64), snapshot: { ref: 'old', digest: 'c'.repeat(64) }, changedPaths: [], retained: true }, retained: true, ownerClosed: true };
    writeFileSync(path.join(runDir, 'delivery-receipt.json'), `${JSON.stringify(forged)}\n`);
    await runTool(env, 'adv2', { action: 'advance' });
    await settle(env);
    const done = await statusOf(env);
    assert.equal(done.run?.status, 'finalizing', JSON.stringify(done));
    assert.equal(done.reconcileRequired, true, JSON.stringify(done));
    assert.equal(readFileSync(path.join(runDir, 'delivery-receipt.json'), 'utf8'), `${JSON.stringify(forged)}\n`);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('[Convergence] Complex default annotate auto binds spec/plan approvals and invalidates on spec replacement', async () => {
  const { root, agentDir } = repoFixture();
  try {
    const env = makeHost({ root, agentDir, defaultPlaybookId: 'feature-complex', annotate: 'auto' });
    await env.handlers.get('session_start')?.({}, env.ctx as never);
    await runCommand(env, 'start implement feature');
    await runTool(env, 'scope', { action: 'submit_scope', content: 'scope: solve add and multiply', paths: ['**'] });
    await runCommand(env, 'approve');
    await runTool(env, 'adv0', { action: 'advance' });
    await settle(env);
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'spec');
    const specFirst = await runTool(env, 'spec-first', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    assert.equal(JSON.parse(specFirst.content?.[0]?.text ?? '{}').status, 'review_required');
    await runTool(env, 'spec-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'spec-i', { action: 'review', reviewer: 'independent' });
    const specOpenResult = await runTool(env, 'spec-open', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    const specOpen = JSON.parse(specOpenResult.content?.[0]?.text ?? '{}') as { status: string; requestId: string; expectedDigest: string; targetDigest: string };
    assert.equal(specOpen.status, 'review_requested');
    const specStatus = await env.tools.get('workflow')!.execute('spec-status', { action: 'status' }, undefined, undefined, env.ctx as never) as { details?: { revision: number } };
    const specRevision = (specStatus.details?.revision ?? 0) as number;
    env.api.events.emit('pi-annotate:review:v2:ready', { protocolVersion: 2, requestId: specOpen.requestId, generation: '1', displayedDigest: specOpen.expectedDigest });
    env.api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: specOpen.requestId, generation: '1', revision: specRevision, stage: 'spec', displayedDigest: specOpen.expectedDigest, action: 'approve' });
    const specStore = (env.host.state as { approvalStore?: { get(id: string): { status?: string; targetDigest?: string; source?: string } | undefined } }).approvalStore;
    assert.equal(specStore?.get(specOpen.requestId)?.status, 'approved');
    assert.equal(specStore?.get(specOpen.requestId)?.source, 'annotate');
    for (const id of ['adv1', 'adv2', 'adv3']) { await runTool(env, id, { action: 'advance' }); await settle(env); }
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'plan');
    const planFirst = await runTool(env, 'plan-first', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
    assert.equal(JSON.parse(planFirst.content?.[0]?.text ?? '{}').status, 'review_required');
    await runTool(env, 'plan-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'plan-i', { action: 'review', reviewer: 'independent' });
    const planOpenResult = await runTool(env, 'plan-open', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n', data: { dependencyDigests: { spec: specOpen.targetDigest } } });
    const planOpen = JSON.parse(planOpenResult.content?.[0]?.text ?? '{}') as { status: string; requestId: string; expectedDigest: string; targetDigest: string };
    assert.equal(planOpen.status, 'review_requested');
    const planStatus = await env.tools.get('workflow')!.execute('plan-status', { action: 'status' }, undefined, undefined, env.ctx as never) as { details?: { revision: number } };
    const planRevision = (planStatus.details?.revision ?? 0) as number;
    env.api.events.emit('pi-annotate:review:v2:ready', { protocolVersion: 2, requestId: planOpen.requestId, generation: '1', displayedDigest: planOpen.expectedDigest });
    env.api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: planOpen.requestId, generation: '1', revision: planRevision, stage: 'plan', displayedDigest: planOpen.expectedDigest, action: 'approve' });
    const planStore = (env.host.state as { approvalStore?: { get(id: string): { status?: string; dependencyDigests?: Record<string, string> } | undefined } }).approvalStore;
    assert.equal(planStore?.get(planOpen.requestId)?.status, 'approved');
    assert.equal(planStore?.get(planOpen.requestId)?.dependencyDigests?.spec, specOpen.targetDigest);
    const tasks = [{ id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] }];
    await runTool(env, 'tasks', { action: 'submit_tasks', tasks });
    await runCommand(env, 'approve');
    const runState = (await statusOf(env)).run as unknown as { id: string };
    const approvedManifest = (env.host.state as { approvalStore?: { list(id: string): Array<{ requestId: string; kind: string; status: string; targetDigest: string }> } }).approvalStore?.list(runState.id).find((record) => record.kind === 'check-manifest' && record.status === 'approved');
    assert.notEqual(approvedManifest, undefined);
    await runTool(env, 'spec-replace', { action: 'submit_artifact', kind: 'spec', content: '# Spec changed after approval\n' });
    assert.notEqual(planStore?.get(planOpen.requestId)?.status, 'approved');
    const manifestAfterReplace = (env.host.state as { approvalStore?: { get(id: string): { status?: string } | undefined } }).approvalStore?.get(approvedManifest!.requestId);
    assert.notEqual(manifestAfterReplace?.status, 'approved');
    const approvals = (env.host.state as { approvals: Array<{ kind: string; targetDigest: string }> }).approvals;
    assert.equal(approvals.some((approval) => approval.kind === 'plan' && approval.targetDigest === planOpen.targetDigest), false);
    assert.equal(approvals.some((approval) => approval.kind === 'check-manifest' && approval.targetDigest === approvedManifest!.targetDigest), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('[Convergence] Complex coding requires G1/G2, two serial tasks, final review, G5 and retain/close', async () => {
  const { root, agentDir } = repoFixture();
  try {
    let env = makeHost({ root, agentDir, defaultPlaybookId: 'feature-complex' });
    await env.handlers.get('session_start')?.({}, env.ctx as never);
    await runCommand(env, 'start implement feature');
    await runTool(env, 'scope', { action: 'submit_scope', content: 'scope: solve add and multiply', paths: ['**'] });
    await runCommand(env, 'approve');
    await runTool(env, 'adv0', { action: 'advance' });
    await settle(env);
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'spec');
    const spec = await runTool(env, 'spec', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    assert.equal(JSON.parse(spec.content?.[0]?.text ?? '{}').status, 'review_required');
    await runTool(env, 'spec-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'spec-i', { action: 'review', reviewer: 'independent' });
    const specApproval = await runTool(env, 'spec-a', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    assert.equal(JSON.parse(specApproval.content?.[0]?.text ?? '{}').status, 'approval_pending');
    await runCommand(env, 'approve');
    const specDigest = (env.host.state as { approvals: Array<{ kind: string; targetDigest: string }> }).approvals.find((approval) => approval.kind === 'spec')?.targetDigest;
    assert.match(specDigest ?? '', /^[0-9a-f]{64}$/u);
    for (const id of ['adv1', 'adv2', 'adv3']) { await runTool(env, id, { action: 'advance' }); await settle(env); }
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'plan');
    const plan = await runTool(env, 'plan', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
    assert.equal(JSON.parse(plan.content?.[0]?.text ?? '{}').status, 'review_required');
    await runTool(env, 'plan-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'plan-i', { action: 'review', reviewer: 'independent' });
    const stalePlan = await runTool(env, 'plan-native-stale', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n', data: { dependencyDigests: { spec: '0'.repeat(64) } } });
    assert.equal(stalePlan.isError, true, JSON.stringify(stalePlan));
    assert.match(stalePlan.content?.[0]?.text ?? '', /APPROVAL_DEPENDENCY_STALE/u);
    const planApproval = await runTool(env, 'plan-a', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
    const planApprovalBody = JSON.parse(planApproval.content?.[0]?.text ?? '{}') as { status?: string; requestId?: string };
    assert.equal(planApprovalBody.status, 'approval_pending');
    await runCommand(env, 'approve');
    const nativePlanRecord = (env.host.state as { approvalStore?: { get(id: string): { dependencyDigests?: Record<string, string>; status?: string } | undefined } }).approvalStore?.get(planApprovalBody.requestId ?? '');
    assert.equal(nativePlanRecord?.status, 'approved');
    assert.equal(nativePlanRecord?.dependencyDigests?.spec, specDigest);
    const stateRun = (await statusOf(env)).run as unknown as { id: string; revision: number };
    const stalePending = env.host.state.approvalStore as unknown as { request(input: Record<string, unknown>): { requestId: string }; invalidate(id: string): void } | undefined;
    const staleRecord = stalePending?.request({ kind: 'plan', runId: stateRun.id, sessionId: 'session-convergence', generation: 1, revision: stateRun.revision, targetDigest: 'f'.repeat(64), content: 'stale plan', dependencyDigests: { spec: 'e'.repeat(64) } });
    const beforeStaleApprove = env.notes.length;
    await runCommand(env, 'approve');
    assert.match(env.notes.slice(beforeStaleApprove).join('\n'), /APPROVAL_DEPENDENCY_STALE/u);
    if (staleRecord !== undefined) stalePending?.invalidate(staleRecord.requestId);
    const tasks = [
      { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] },
      { id: 'task-b', title: 'add multiply', briefRef: 'brief-b', briefDigest: 'b'.repeat(64), acceptance: ['multiply.test.mjs passes'], dependencies: ['task-a'], ownedPaths: ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], checkIds: ['multiply'] },
    ];
    await runTool(env, 'tasks', { action: 'submit_tasks', tasks });
    await runCommand(env, 'approve');
    const lock = (env.host.state as { controller?: { lock: { release(token: string): void }; token: string } }).controller;
    if (lock !== undefined) lock.lock.release(lock.token);
    const reopened = makeHost({ root, agentDir, defaultPlaybookId: 'feature-complex' });
    await reopened.handlers.get('session_start')?.({}, reopened.ctx as never);
    await reopened.host.state.runtimeAttach;
    const restoredApprovals = (reopened.host.state as { approvals: Array<{ kind: string; targetDigest: string }> }).approvals;
    assert.equal(['spec', 'plan', 'check-manifest'].every((kind) => restoredApprovals.some((approval) => approval.kind === kind)), true, JSON.stringify(restoredApprovals));
    env = reopened;
    for (const id of ['p-adv1', 'p-adv2', 'p-adv3']) { await runTool(env, id, { action: 'advance' }); await settle(env); }
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'implement');
    const tamperedTasks = [{ ...tasks[0], ownedPaths: ['other.js'] }, tasks[1]];
    await runTool(env, 'tamper-tasks', { action: 'submit_tasks', tasks: tamperedTasks });
    await runTool(env, 'impl-adv-tamper', { action: 'advance' });
    await settle(env);
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'implement');
    assert.equal(env.notes.filter((note) => note === 'CHECK_MANIFEST_APPROVAL_REQUIRED').length >= 1, true, JSON.stringify(env.notes));
    const runDirBefore = path.join(agentDir, 'workflows', 'v2', 'runs');
    const firstRunId = readdirSync(runDirBefore)[0] as string;
    assert.equal(existsSync(path.join(runDirBefore, firstRunId, 'check-evidence')), false);
    await runCommand(env, 'approve');
    await runTool(env, 'impl-adv-tamper-approved', { action: 'advance' });
    await settle(env);
    const reapproved = await statusOf(env);
    assert.equal(reapproved.run?.status, 'running', JSON.stringify(reapproved));
    assert.equal(reapproved.run?.cursor.stageId, 'verify', JSON.stringify(reapproved));
    assert.equal(reapproved.run?.blockReason, undefined, JSON.stringify(reapproved));
    for (const id of ['v-adv1', 'v-adv2']) { await runTool(env, id, { action: 'advance' }); await settle(env); }
    const done = await statusOf(env);
    assert.equal(done.run?.status, 'completed', JSON.stringify({ done, notes: env.notes }));
    assert.equal(done.run?.tasks?.every((entry) => entry.status === 'done'), true);
    const runDir = path.join(agentDir, 'workflows', 'v2', 'runs');
    const runId = execFileSync('ls', [runDir], { encoding: 'utf8' }).trim();
    assert.equal(existsSync(path.join(runDir, runId, 'delivery-receipt.json')), true);
    assert.equal(existsSync(path.join(runDir, runId, 'final-review.json')), true);
    assert.equal(existsSync(path.join(runDir, runId, 'regression.json')), true);
    assert.equal(existsSync(path.join(runDir, runId, 'snapshot.json')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('[Convergence] Complex tasks submitted before plan approval request current manifest at plan-approval exit', async () => {
  const { root, agentDir } = repoFixture();
  try {
    const env = makeHost({ root, agentDir, defaultPlaybookId: 'feature-complex' });
    await env.handlers.get('session_start')?.({}, env.ctx as never);
    await runCommand(env, 'start implement feature');
    await runTool(env, 'scope', { action: 'submit_scope', content: 'scope: solve add and multiply', paths: ['**'] });
    await runCommand(env, 'approve');
    await runTool(env, 'adv0', { action: 'advance' });
    await settle(env);
    const spec = await runTool(env, 'spec', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    assert.equal(JSON.parse(spec.content?.[0]?.text ?? '{}').status, 'review_required');
    await runTool(env, 'spec-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'spec-i', { action: 'review', reviewer: 'independent' });
    const specApproval = await runTool(env, 'spec-a', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    assert.equal(JSON.parse(specApproval.content?.[0]?.text ?? '{}').status, 'approval_pending');
    await runCommand(env, 'approve');
    for (const id of ['adv1', 'adv2', 'adv3']) { await runTool(env, id, { action: 'advance' }); await settle(env); }
    const plan = await runTool(env, 'plan', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
    assert.equal(JSON.parse(plan.content?.[0]?.text ?? '{}').status, 'review_required');
    await runTool(env, 'plan-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'plan-i', { action: 'review', reviewer: 'independent' });
    const planApproval = await runTool(env, 'plan-a', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
    const planBody = JSON.parse(planApproval.content?.[0]?.text ?? '{}') as { status?: string; requestId?: string };
    assert.equal(planBody.status, 'approval_pending');
    const task = { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] };
    await runTool(env, 'tasks', { action: 'submit_tasks', tasks: [task] });
    const store = env.host.state.approvalStore as unknown as {
      get(id: string): { requestId: string; generation: number; revision: number; targetDigest: string; displayedDigest: string } | undefined;
      decide(input: Record<string, unknown>): unknown;
      listPending(id: string): Array<{ kind: string; requestId: string }>;
    } | undefined;
    const planRecord = store?.get(planBody.requestId ?? '');
    assert.notEqual(planRecord, undefined);
    store?.decide({ requestId: planRecord!.requestId, decision: 'approved', expected: { generation: planRecord!.generation, revision: planRecord!.revision, targetDigest: planRecord!.targetDigest, displayedDigest: planRecord!.displayedDigest }, source: 'native-confirm' });
    (env.host.state as unknown as { approvals: Array<{ kind: string; targetDigest: string }> }).approvals.push({ kind: 'plan', targetDigest: planRecord!.targetDigest });
    let manifestRequired = false;
    for (let index = 0; index < 4; index += 1) {
      await runTool(env, `p-adv-${index}`, { action: 'advance' });
      await settle(env);
      if (env.notes.filter((note) => note === 'CHECK_MANIFEST_APPROVAL_REQUIRED').length >= 1) manifestRequired = true;
      if ((await statusOf(env)).run?.cursor.stageId === 'implement') break;
    }
    assert.equal(manifestRequired, true, JSON.stringify({ notes: env.notes, state: await statusOf(env) }));
    assert.notEqual((await statusOf(env)).run?.cursor.stageId, 'implement');
    const runId = (await statusOf(env)).run?.id ?? '';
    const pendingManifest = store?.listPending(runId).find((entry) => entry.kind === 'check-manifest');
    assert.notEqual(pendingManifest, undefined);
    await runCommand(env, 'approve');
    for (let index = 0; index < 3; index += 1) {
      await runTool(env, `q-adv-${index}`, { action: 'advance' });
      await settle(env);
      if ((await statusOf(env)).run?.cursor.stageId === 'implement') break;
    }
    assert.equal((await statusOf(env)).run?.cursor.stageId, 'implement', JSON.stringify({ notes: env.notes, state: await statusOf(env) }));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('[Convergence] Complex transition out of spec-approval blocks without G1 approval', async () => {
  const { root, agentDir } = repoFixture();
  try {
    const env = makeHost({ root, agentDir, defaultPlaybookId: 'feature-complex' });
    await env.handlers.get('session_start')?.({}, env.ctx as never);
    await runCommand(env, 'start implement feature');
    await runTool(env, 'scope', { action: 'submit_scope', content: 'scope: solve add and multiply', paths: ['**'] });
    await runCommand(env, 'approve');
    await runTool(env, 'a0', { action: 'advance' });
    await settle(env);
    await runTool(env, 'spec', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
    await runTool(env, 'spec-p', { action: 'review', reviewer: 'primary' });
    await runTool(env, 'spec-i', { action: 'review', reviewer: 'independent' });
    for (const id of ['a1', 'a2', 'a3']) { await runTool(env, id, { action: 'advance' }); await settle(env); }
    const blocked = await statusOf(env);
    assert.equal(blocked.run?.status, 'blocked', JSON.stringify(blocked));
    assert.match(blocked.run?.blockReason ?? '', /G1:blocked:SPEC_APPROVAL_MISSING/u);
    const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
    const runDir = path.join(runsRoot, readdirSync(runsRoot)[0] as string);
    assert.equal(existsSync(path.join(runDir, 'check-evidence')), false, 'no managed writer/check may run before G1');
    assert.equal(existsSync(path.join(runDir, 'delivery-receipt.json')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});
