import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWorkflowHost } from '../../src/integrations/host.ts';
import { freezeConfigManifests } from '../../src/integrations/sdd-host.ts';
import { createHash } from 'node:crypto';
import { PlaybookRegistry } from '../../src/playbooks/schema.ts';
import { builtinPlaybooks } from '../../src/playbooks/builtin.ts';

function fakePi() {
  const handlers = new Map<string, (event: unknown, ctx: never) => unknown>();
  const commands = new Map<string, (args: string, ctx: never) => unknown>();
  const tools = new Map<string, { execute: (id: string, params: Record<string, unknown>, signal: unknown, update: unknown, ctx: never) => Promise<unknown> }>();
  const api = {
    on(event: string, handler: (event: unknown, ctx: never) => unknown) { handlers.set(event, handler); },
    registerCommand(name: string, options: { handler: (args: string, ctx: never) => unknown }) { commands.set(name, options.handler); },
    registerTool(tool: { name: string; execute: (...args: never[]) => Promise<unknown> }) { tools.set(tool.name, tool as never); },
    sendMessage() {},
    events: { on() { return () => {}; }, emit() {} },
  };
  return { api, handlers, commands, tools };
}

test('[H2-05] packed Host SDD requires approvals and executes with nested tasks', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sdd-host-root-'));
  const agentDir = mkdtempSync(path.join(tmpdir(), 'sdd-host-agent-'));
  try {
    writeFileSync(path.join(root, '.gitignore'), '.test-output/\n');
    writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a - b;\n');
    writeFileSync(path.join(root, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); console.log('pass'); } catch (error) { report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); console.error(String(error.message)); process.exitCode = 1; }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\n");
    execFileSync('git', ['-C', root, 'init', '-q']);
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', ['-C', root, '-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qm', 'base']);

    const config = {
      root,
      tasks: [{ id: 'task-a', title: 'fix add', briefRef: 'brief', briefDigest: 'b'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['unit'], status: 'pending', round: 1, evidenceIds: [] }],
      checks: { unit: { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } } },
      specContent: '# spec\n',
      planContent: '# plan\n',
      spec: { ref: 'spec', digest: createHash('sha256').update('# spec\n').digest('hex') },
      plan: { ref: 'plan', digest: createHash('sha256').update('# plan\n').digest('hex'), dependencies: { spec: createHash('sha256').update('# spec\n').digest('hex') } },
      scope: { digest: '0'.repeat(64), revision: 1 },
      allowedPaths: ['calc.js'],
      integrationCheck: { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['calc.js'] },
      implementer: 'task', reviewer: 'reviewer', objective: 'fix add',
    };
    const configFile = path.join(agentDir, 'sdd.json');
    (config.plan.dependencies as Record<string, string>)['check-manifest'] = freezeConfigManifests(config as never).checksDigest;
    config.scope.digest = '0'.repeat(64);
    writeFileSync(configFile, JSON.stringify(config));

    mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
    writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ ...config.checks, integration: config.integrationCheck }));
    const { api, handlers, commands, tools } = fakePi();
    createWorkflowHost(api as never, { agentDir, playbooks: new PlaybookRegistry(builtinPlaybooks()), defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command', annotate: 'auto', enforceProductionGates: true, gate: { async query() { return { busy: false }; }, async tryAcquire() { return { granted: true, leaseId: 'lease-h7', token: 'lease-token', record: { leaseId: 'lease-h7', ownerRef: 'session-sdd', requestId: 'req-h7', generation: 1, state: 'active' } }; }, async release() { return true; } } as never, runtime: { async openOwner() { return { token: 'owner-token', generation: 1 }; }, async closeOwner() { return { state: 'closed' as const, ownerRef: 'session-sdd', generation: 1 }; }, async openWorkspace() { return { ref: { workspaceId: 'ws-h7', generation: 1 }, root }; }, async inspectWorkspace() { return { state: 'ready', claims: [] }; }, async acquireWorkspaceClaim() { return { claimRef: 'claim-h7', token: 'claim-token' }; }, async releaseWorkspaceClaim() {}, async recoverWorkspaceClaim() {}, async closeWorkspace() { return { state: 'closed' as const, workspaceId: 'ws-h7', generation: 1 }; } } });
    const ctx = {
      cwd: root, hasUI: true, sessionManager: { getSessionId: () => 'session-sdd' }, ui: { notify() {}, async confirm() { return true; } },
      async executeTool(_name: string, args: { tasks: Array<{ name: string }> }) {
        const name = args.tasks[0]!.name;
        if (name === 'implement-task-a-red-1') writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a - b;\n');
        if (name === 'implement-task-a-green-1') writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a + b;\n');
        if (name.startsWith('review') || name === 'review-task-a-1' || name.startsWith('final')) {
          return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` }, outcome: { result: { cleanup: 'confirmed', state: 'succeeded', output: JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }) } } }] }, content: [{ type: 'text', text: 'pass' }] } };
        }
        return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` }, outcome: { result: { cleanup: 'confirmed', state: 'succeeded', output: 'DONE' } } }] }, content: [{ type: 'text', text: 'DONE' }] } };
      },
    };
    await handlers.get('session_start')?.({}, ctx as never);
    await commands.get('workflow')?.('start fix add', ctx as never);
    await tools.get('workflow')!.execute('scope', { action: 'submit_scope', content: 'scope: fix add', paths: ['**'] }, undefined, undefined, ctx as never);
    await commands.get('workflow')?.('approve', ctx as never);
    await tools.get('workflow')!.execute('plan', { action: 'submit_artifact', kind: 'plan', content: '# short plan\n' }, undefined, undefined, ctx as never);
    await commands.get('workflow')?.('approve', ctx as never);
    await tools.get('workflow')!.execute('tasks', { action: 'submit_tasks', tasks: config.tasks }, undefined, undefined, ctx as never);
    await tools.get('workflow')!.execute('adv', { action: 'advance' }, undefined, undefined, ctx as never);
    await handlers.get('agent_settled')?.({}, ctx as never);
    await tools.get('workflow')!.execute('adv2', { action: 'advance' }, undefined, undefined, ctx as never);
    await handlers.get('agent_settled')?.({}, ctx as never);
    await tools.get('workflow')!.execute('adv3', { action: 'advance' }, undefined, undefined, ctx as never);
    await handlers.get('agent_settled')?.({}, ctx as never);
    const status = await tools.get('workflow')!.execute('st', { action: 'status' }, undefined, undefined, ctx as never) as { details?: { status?: string; blockReason?: string } };
    assert.equal(status.details?.status, 'completed', JSON.stringify({ status: status.details, config: configFile }));
    const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
    const runDir = path.join(runsRoot, readdirSync(runsRoot)[0] as string);
    const checkDir = path.join(runDir, 'check-evidence');
    assert.equal(existsSync(checkDir), true, JSON.stringify({ runId: runDir, files: existsSync(runDir) ? readdirSync(runDir) : [] }));
    const entries = readdirSync(checkDir).filter((name) => name.endsWith('.json') && !name.startsWith('pending-'))
      .map((name) => JSON.parse(readFileSync(path.join(checkDir, name), 'utf8')) as { definition?: { id?: string }; report?: unknown; regression?: unknown });
    assert.equal(entries.length > 0, true);
    assert.equal(entries.every((entry) => entry.definition?.id !== undefined), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});
