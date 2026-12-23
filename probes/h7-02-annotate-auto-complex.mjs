// H7-02 candidate-bound evidence: default annotate auto Complex spec -> plan -> tasks -> check-manifest.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidateBundles = resolveCandidateBundles(repo);
const { createWorkflowHost } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/integrations/host.ts'));
const { PlaybookRegistry } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/playbooks/schema.ts'));
const { builtinPlaybooks } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/playbooks/builtin.ts'));

const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'annotate-auto-complex');
mkdirSync(evidence, { recursive: true });
const work = mkdtempSync(path.join(tmpdir(), 'h7-annotate-auto-'));
const root = path.join(work, 'repo');
const agentDir = path.join(work, 'agent');
mkdirSync(root, { recursive: true });
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
writeFileSync(path.join(root, '.gitignore'), '.test-output/\n');
writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a - b;\n');
writeFileSync(path.join(root, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); } catch (error) { report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); process.exitCode = 1; }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\n");
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: root });
execFileSync('git', ['config', 'user.name', 'h7'], { cwd: root });
execFileSync('git', ['add', '-A'], { cwd: root });
execFileSync('git', ['commit', '-qm', 'base'], { cwd: root });
writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
  add: { id: 'add', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } },
}, null, 2));

const handlers = new Map();
const commands = new Map();
const tools = new Map();
const listeners = new Map();
const emitted = [];
const api = {
  events: {
    on(name, handler) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(handler); return () => listeners.get(name)?.delete(handler); },
    emit(name, data) { emitted.push({ name, data }); for (const handler of listeners.get(name) ?? []) handler(data); },
  },
  on(event, handler) { handlers.set(event, handler); },
  registerCommand(name, options) { commands.set(name, options.handler); },
  registerTool(tool) { tools.set(tool.name, tool); },
  sendMessage() {},
};
let reviewCount = 0;
const host = createWorkflowHost(api, {
  agentDir,
  playbooks: new PlaybookRegistry(builtinPlaybooks()),
  defaultPlaybookId: 'feature-complex',
  planPlaybookId: 'investigation-standard',
  enforceProductionGates: true,
  annotate: 'auto',
  review: {
    async review({ reviewer, digest, kind }) {
      reviewCount += 1;
      const dimensions = kind === 'spec' ? { spec: 'pass', quality: 'not_applicable' } : { spec: 'pass', quality: 'pass' };
      return { reviewer: `${reviewer}:host-${reviewCount}`, verdict: 'pass', digest, model: 'fixture-review', dimensions, attemptId: `attempt-${reviewCount}`, attemptRunId: `run-${reviewCount}`, fresh: true, reused: false, schemaValid: true };
    },
  },
  gate: {
    async query() { return { busy: false, executions: [], leases: [] }; },
    async tryAcquire() { return { granted: true, leaseId: 'lease-annotate', token: 'lease-token', record: { leaseId: 'lease-annotate', ownerRef: 'session-annotate', requestId: 'req', generation: 1, state: 'active' } }; },
    async release() { return true; },
  },
  runtime: {
    async openOwner() { return { token: 'owner-token', generation: 1 }; },
    async closeOwner() { return { state: 'closed', ownerRef: 'session-annotate', generation: 1 }; },
    async openWorkspace() { return { ref: { workspaceId: 'ws-annotate', generation: 1 }, root }; },
    async inspectWorkspace() { return { state: 'ready', claims: [] }; },
    async acquireWorkspaceClaim() { return { claimRef: 'claim-annotate', token: 'claim-token' }; },
    async releaseWorkspaceClaim() {},
    async recoverWorkspaceClaim() {},
    async closeWorkspace() { return { state: 'closed', workspaceId: 'ws-annotate', generation: 1 }; },
  },
});
const ctx = {
  cwd: root,
  hasUI: true,
  sessionManager: { getSessionId: () => 'session-annotate' },
  ui: { notify() {}, async confirm() { return true; }, setStatus() {} },
  async executeTool(_name, args) {
    const name = args?.tasks?.[0]?.name ?? '';
    if (name.startsWith('review')) {
      return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` }, outcome: { result: { cleanup: 'confirmed', state: 'succeeded', output: JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }) } } }] }, content: [{ type: 'text', text: 'pass' }] } };
    }
    return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` }, outcome: { result: { cleanup: 'confirmed', state: 'succeeded', output: 'DONE' } } }] }, content: [{ type: 'text', text: 'DONE' }] } };
  },
};
const runTool = async (id, params) => tools.get('workflow').execute(id, params, undefined, undefined, ctx);
const runCommand = async (args) => commands.get('workflow')(args, ctx);
const settle = async () => handlers.get('agent_settled')?.({}, ctx);
const status = async () => JSON.parse((await runTool('status', { action: 'status' })).content[0].text);
const text = (result) => JSON.parse(result.content?.[0]?.text ?? '{}');

try {
  await handlers.get('session_start')?.({}, ctx);
  await runCommand('start implement feature');
  await runTool('scope', { action: 'submit_scope', content: 'scope: add and multiply', paths: ['**'] });
  await runCommand('approve');
  await runTool('adv0', { action: 'advance' });
  await settle();
  const specFirst = text(await runTool('spec-first', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' }));
  await runTool('spec-p', { action: 'review', reviewer: 'primary' });
  await runTool('spec-i', { action: 'review', reviewer: 'independent' });
  const specOpen = text(await runTool('spec-open', { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' }));
  const specRevision = (await status()).run?.revision ?? 0;
  api.events.emit('pi-annotate:review:v2:ready', { protocolVersion: 2, requestId: specOpen.requestId, generation: '1', displayedDigest: specOpen.expectedDigest });
  api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: specOpen.requestId, generation: '1', revision: specRevision, stage: 'spec', displayedDigest: specOpen.expectedDigest, action: 'approve' });
  const specRecord = host.state.approvalStore?.get(specOpen.requestId);
  for (const id of ['adv1', 'adv2', 'adv3']) { await runTool(id, { action: 'advance' }); await settle(); }
  const planStage = await status();
  const planFirst = text(await runTool('plan-first', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' }));
  await runTool('plan-p', { action: 'review', reviewer: 'primary' });
  await runTool('plan-i', { action: 'review', reviewer: 'independent' });
  const planOpen = text(await runTool('plan-open', { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n', data: { dependencyDigests: { spec: specOpen.targetDigest } } }));
  const planRevision = (await status()).run?.revision ?? 0;
  api.events.emit('pi-annotate:review:v2:ready', { protocolVersion: 2, requestId: planOpen.requestId, generation: '1', displayedDigest: planOpen.expectedDigest });
  api.events.emit('pi-annotate:review:v2:decision', { protocolVersion: 2, requestId: planOpen.requestId, generation: '1', revision: planRevision, stage: 'plan', displayedDigest: planOpen.expectedDigest, action: 'approve' });
  const planRecord = host.state.approvalStore?.get(planOpen.requestId);
  const tasks = [
    { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] },
    { id: 'task-b', title: 'add multiply', briefRef: 'brief-b', briefDigest: 'b'.repeat(64), acceptance: ['test.mjs passes'], dependencies: ['task-a'], ownedPaths: ['calc.js'], checkIds: ['add'] },
  ];
  const taskSubmit = text(await runTool('tasks', { action: 'submit_tasks', tasks }));
  const beforeManifest = host.state.approvalStore?.listPending(planStage.run.id) ?? [];
  await runCommand('approve');
  const manifestPending = beforeManifest.find((entry) => entry.kind === 'check-manifest');
  const manifestRecord = manifestPending === undefined ? undefined : host.state.approvalStore?.get(manifestPending.requestId);
  for (const id of ['p-adv1', 'p-adv2', 'p-adv3']) { await runTool(id, { action: 'advance' }); await settle(); }
  const implementStage = await status();
  const changedSpec = text(await runTool('spec-replace', { action: 'submit_artifact', kind: 'spec', content: '# Spec changed after approval\n' }));
  const invalidatedRecord = host.state.approvalStore?.get(planOpen.requestId);
  const checks = {
    specReviewRequired: specFirst.status === 'review_required',
    specAnnotateOpen: specOpen.status === 'review_requested' && emitted.some((event) => event.name === 'pi-annotate:review:v2:open' && event.data.request.stage === 'spec'),
    specAnnotateApproved: specRecord?.status === 'approved' && specRecord?.source === 'annotate',
    planStageReached: planStage.run?.cursor?.stageId === 'plan',
    planReviewRequired: planFirst.status === 'review_required',
    planAnnotateOpen: planOpen.status === 'review_requested' && emitted.some((event) => event.name === 'pi-annotate:review:v2:open' && event.data.request.stage === 'plan'),
    planDependencyBound: planRecord?.status === 'approved' && planRecord?.dependencyDigests?.spec === specOpen.targetDigest,
    tasksRecorded: taskSubmit.status === 'tasks_recorded' && tasks.length === 2,
    manifestApproved: manifestRecord?.status === 'approved',
    g2PassedToImplement: implementStage.run?.cursor?.stageId === 'implement' && implementStage.run?.status === 'running' && implementStage.run?.blockReason === undefined,
    replacedSpecInvalidates: changedSpec.status !== undefined && invalidatedRecord?.status !== 'approved' && !(host.state.approvals ?? []).some((approval) => approval.kind === 'plan' && approval.targetDigest === planOpen.targetDigest),
  };
  const result = {
    version: 1,
    schema: 'h7-annotate-auto-complex@1',
    generatedAt: new Date().toISOString(),
    binding: candidateBinding(repo, { loaded: candidateBundles.loaded }),
    checks,
    allPassed: Object.values(checks).every(Boolean),
    stages: { spec: planStage.run?.cursor?.stageId, implement: implementStage.run?.cursor?.stageId },
    debug: { specFirstStatus: specFirst.status, specOpenStatus: specOpen.status, specRequestId: specOpen.requestId, planOpenStatus: planOpen.status, annotateConfigured: host.state.annotate !== undefined },
    approvals: { spec: specRecord?.status, plan: planRecord?.status, planDependencySpec: planRecord?.dependencyDigests?.spec, manifest: manifestRecord?.status },
    annotatedEvents: emitted.filter((event) => event.name.startsWith('pi-annotate:')).map((event) => ({ name: event.name, requestId: event.data?.requestId, stage: event.data?.request?.stage, accepted: event.data?.accepted })),
  };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} finally {
  host.state.controller?.lock.release(host.state.controller.token);
  rmSync(work, { recursive: true, force: true });
}
