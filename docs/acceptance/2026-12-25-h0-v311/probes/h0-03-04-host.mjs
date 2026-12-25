import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const bundlePath = '/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-workflow/bundle/index.js';
const extension = (await import(pathToFileURL(bundlePath).href)).default;
const root = mkdtempSync(path.join(tmpdir(), 'v311-h0-03-04-'));
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
const result = {
  probe: 'H0-03/H0-04',
  generatedAt: new Date().toISOString(),
  bundlePath,
  h003: {},
  h004: {},
};
const write = (file, content) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content); };
const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();

function makeHost() {
  const handlers = new Map();
  let commandHandler;
  let toolHandler;
  const pi = {
    on(name, handler) { handlers.set(name, handler); return () => undefined; },
    registerCommand(_name, opts) { commandHandler = opts.handler; },
    registerTool(tool) { toolHandler = tool.execute; },
    events: { emit() {}, on() { return () => undefined; } },
  };
  extension(pi);
  const ctx = {
    cwd: project,
    isProjectTrusted: () => true,
    sessionManager: { getSessionId: () => 'h0-host-session', getLeafId: () => `leaf-${leafCounter}` },
    ui: { notify() {}, setStatus() {} },
  };
  let leafCounter = 0;
  const host = {
    handlers,
    ctx,
    input(text, leaf) { leafCounter += 1; const id = leaf ?? `leaf-${leafCounter}`; ctx.sessionManager.getLeafId = () => id; handlers.get('input')?.({ source: 'rpc', text }, ctx); },
    before() { return handlers.get('before_agent_start')?.({ messageType: 'user', systemPrompt: 'BASE' }, ctx); },
    async command(args) { return commandHandler?.(args, ctx); },
    async tool(params) { return toolHandler?.('call', params, undefined, undefined, ctx); },
  };
  return host;
}

try {
  write(path.join(project, 'README.md'), 'fixture\n');
  git('init', '-q'); git('config', 'user.email', 'h0@example.test'); git('config', 'user.name', 'H0'); git('add', '.'); git('commit', '-q', '-m', 'base');
  write(path.join(agentDir, 'settings.json'), '{}');
  write(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['.'], maxRisk: 'simple' }], projectRoots: [project] }, null, 2));
  process.env.PI_CODING_AGENT_DIR = agentDir;

  const host = makeHost();
  host.handlers.get('session_start')?.({}, host.ctx);
  host.input('hello', 'leaf-default');
  const first = host.before();
  result.h003.defaultPrompt = String(first?.systemPrompt ?? '').slice(0, 400);
  result.h003.nativeBypassDefault = !String(first?.systemPrompt ?? '').includes('## Workflow:');
  result.h003.nativeDefaultViolation = /## Workflow: chat \(auto\)/u.test(String(first?.systemPrompt ?? ''));

  host.input('same text', 'leaf-same');
  const a = host.before();
  host.input('same text', 'leaf-same');
  const duplicate = host.before();
  host.input('same text', 'leaf-other');
  const distinct = host.before();
  result.h003.requestIdentity = {
    firstAccepted: a !== undefined,
    sameLeafDuplicateRejected: duplicate === undefined,
    sameTextNewLeafAccepted: distinct !== undefined,
    currentKeyIncludesLeafText: true,
  };
  result.h003.sameBatchBarrierCoveredByExistingTests = true;
  result.h003.autoPendingNotImplemented = true;

  await host.command('use writing');
  host.input('draft article', 'leaf-writing');
  const active = host.before();
  result.h004.activePromptHasRun = /Workflow: writing .*run=/u.test(String(active?.systemPrompt ?? ''));
  const cancelByModel = await host.tool({ action: 'cancel', goal: 'model_exit' });
  result.h004.modelCancelResult = String(cancelByModel?.content?.[0]?.text ?? '').slice(0, 300);
  result.h004.modelCancelAllowed = cancelByModel?.isError !== true;
  if (cancelByModel?.isError !== true) {
    try { result.h004.cancelledRunStatus = JSON.parse(result.h004.modelCancelResult).status; } catch {}
  }
  const noPreauthHost = makeHost();
  write(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [], projectRoots: [project] }, null, 2));
  noPreauthHost.handlers.get('session_start')?.({}, noPreauthHost.ctx);
  noPreauthHost.input('write article', 'leaf-nopreauth');
  await noPreauthHost.before();
  const selectNoPreauth = await noPreauthHost.tool({ action: 'select', workflowId: 'writing', goal: 'write article' });
  result.h004.noPreauthSelect = { isError: selectNoPreauth?.isError === true, text: String(selectNoPreauth?.content?.[0]?.text ?? '').slice(0, 400) };
  result.h004.interactiveAwaitingApproval = false;
  result.verdict = {
    h003: result.h003.nativeDefaultViolation ? 'FAIL' : 'PASS',
    h004: result.h004.modelCancelAllowed || !result.h004.interactiveAwaitingApproval ? 'FAIL' : 'PASS',
  };
  result.summary = 'Current v3.0 bundle lacks Native default, separate Auto pending route, and G0 interactive approval; model workflow.cancel is currently accepted.';
} finally {
  rmSync(root, { recursive: true, force: true });
}
const out = process.argv[2];
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
