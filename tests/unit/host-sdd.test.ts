import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWorkflowHost } from '../../src/integrations/host.ts';
import { freezeConfigManifests } from '../../src/integrations/sdd-host.ts';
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
    events: undefined,
  };
  return { api, handlers, commands, tools };
}

test('[H2-05] packed Host SDD requires approvals and executes with nested tasks', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sdd-host-root-'));
  const agentDir = mkdtempSync(path.join(tmpdir(), 'sdd-host-agent-'));
  try {
    writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a - b;\n');
    writeFileSync(path.join(root, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { add } from './calc.js';\nassert.equal(add(2, 3), 5);\n");
    execFileSync('git', ['-C', root, 'init', '-q']);
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', ['-C', root, '-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-qm', 'base']);

    const config = {
      root,
      tasks: [{ id: 'task-a', title: 'fix add', briefRef: 'brief', briefDigest: 'b'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['unit'], status: 'pending', round: 1, evidenceIds: [] }],
      checks: { unit: { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } } },
      spec: { ref: 'spec', digest: 'a'.repeat(64) },
      plan: { ref: 'plan', digest: 'b'.repeat(64), dependencies: { spec: 'a'.repeat(64), 'check-manifest': 'c'.repeat(64) } },
      scope: { digest: 'd'.repeat(64), revision: 1 },
      allowedPaths: ['calc.js'],
      integrationCheck: { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['calc.js'] },
      implementer: 'task', reviewer: 'reviewer', objective: 'fix add',
    };
    const configFile = path.join(agentDir, 'sdd.json');
    (config.plan.dependencies as Record<string, string>)['check-manifest'] = freezeConfigManifests(config as never).checksDigest;
    writeFileSync(configFile, JSON.stringify(config));

    const { api, handlers, commands, tools } = fakePi();
    const host = createWorkflowHost(api as never, { agentDir, playbooks: new PlaybookRegistry(builtinPlaybooks()), defaultPlaybookId: 'feature-standard', planPlaybookId: 'plan-command' });
    const ctx = {
      cwd: root, hasUI: false, sessionManager: { getSessionId: () => 'session-sdd' }, ui: { notify() {} },
      async executeTool(_name: string, args: { tasks: Array<{ name: string }> }) {
        const name = args.tasks[0]!.name;
        if (name === 'implement-task-a-green-1') writeFileSync(path.join(root, 'calc.js'), 'export const add = (a, b) => a + b;\n');
        if (name.startsWith('review') || name === 'review-task-a-1' || name.startsWith('final')) {
          return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` } }] }, content: [{ type: 'text', text: JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] }) }] } };
        }
        return { isError: false, result: { details: { items: [{ ref: { runId: `run-${name}`, attemptId: `attempt-${name}` } }] }, content: [{ type: 'text', text: 'DONE' }] } };
      },
    };
    await handlers.get('session_start')?.({}, ctx as never);
    await commands.get('workflow')?.('start fix add', ctx as never);
    const prepared = await tools.get('workflow')!.execute('prepare', { action: 'sdd_prepare', path: configFile }, undefined, undefined, ctx as never) as { details: { pending: Array<{ requestId: string }> } };
    assert.equal(prepared.details.pending.length, 4);
    for (const record of host.state.approvalStore!.list()) {
      host.state.approvalStore!.decide({ requestId: record.requestId, decision: 'approved', expected: record, source: 'native-confirm' });
    }
    const result = await tools.get('workflow')!.execute('run', { action: 'sdd_run', path: configFile }, undefined, undefined, ctx as never) as { isError?: boolean; details?: { status?: string; reasons?: string[] } };
    assert.equal(result.details?.status, 'completed', JSON.stringify(result.details?.reasons));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
});
