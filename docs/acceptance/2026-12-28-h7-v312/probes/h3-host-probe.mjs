import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const bundlePath = path.resolve('bundle/index.js');
const bundleSha = createHash('sha256').update(readFileSync(bundlePath)).digest('hex');
const extension = (await import(pathToFileURL(bundlePath).href)).default;
const root = mkdtempSync(path.join(tmpdir(), 'v312-h3-'));
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
const result = { probe: 'H3-host', generatedAt: new Date().toISOString(), bundlePath, bundleSha256: bundleSha, checks: {} };
const write = (file, content) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content); };
const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
let leaf = 'leaf-0';
let leafCounter = 0;
let activeToolNames = ['read', 'write', 'edit', 'bash', 'task', 'debug'];
let toolDefaultInactive;
let toolDefaultActive;
let toolExecute;
let commandHandler;
let selectAnswer = 'approve';
let selectPrompts = [];

function makeHost() {
  const handlers = new Map();
  const pi = {
    on(name, handler) { handlers.set(name, handler); return () => undefined; },
    registerCommand(_name, opts) { commandHandler = opts.handler; },
    registerTool(tool) { if (tool.name === 'workflow') { toolDefaultInactive = tool.defaultInactive; toolDefaultActive = tool.defaultActive; toolExecute = tool.execute; } },
    getActiveTools() { return [...activeToolNames]; },
    setActiveTools(names) { activeToolNames = [...names]; },
    events: { emit() {}, on() { return () => undefined; } },
  };
  extension(pi);
  const ctx = {
    cwd: project,
    hasUI: true,
    isProjectTrusted: () => true,
    sessionManager: { getSessionId: () => 'h3-host-session', getLeafId: () => leaf },
    ui: { notify() {}, setStatus() {}, async select(title) { selectPrompts.push(title); return selectAnswer; }, async confirm() { return selectAnswer === 'approve'; } },
  };
  return {
    handlers, ctx,
    resetLeaf() { leafCounter += 1; leaf = `leaf-${leafCounter}`; },
    input(text, requestedLeaf) { if (requestedLeaf !== undefined) leaf = requestedLeaf; else this.resetLeaf(); handlers.get('input')?.({ source: 'rpc', text }, ctx); },
    before() { return handlers.get('before_agent_start')?.({ messageType: 'user', systemPrompt: 'BASE' }, ctx); },
    toolCall(toolName) { return handlers.get('tool_call')?.({ toolName }, ctx); },
    messageEnd(calls) { handlers.get('message_end')?.({ message: { role: 'assistant', content: calls.map((call) => ({ type: 'toolCall', name: call.name, arguments: call.arguments ?? {} })) } }, ctx); },
    async command(args) { return commandHandler?.(args, ctx); },
    async tool(params) { return toolExecute?.('call', params, undefined, undefined, ctx); },
  };
}

try {
  write(path.join(project, 'README.md'), 'fixture\n');
  git('init', '-q'); git('config', 'user.email', 'h3@example.test'); git('config', 'user.name', 'H3'); git('add', '.'); git('commit', '-q', '-m', 'base');
  write(path.join(agentDir, 'settings.json'), '{}');
  write(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [], projectRoots: [project] }, null, 2));
  const probeWorkflow = `version: 3
id: probe
name: Probe
description: probe managed workflow
execution: managed
access: read-only
delivery: report
risk: { minimum: simple }
variants:
  simple:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: PROBE_SIMPLE, output: { id: report, type: report } }
      - { id: done, kind: complete }
  standard:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: PROBE_STANDARD, output: { id: report, type: report } }
      - { id: done, kind: complete }
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: PROBE_COMPLEX, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;
  write(path.join(agentDir, 'workflows', 'probe.yaml'), probeWorkflow);
  process.env.PI_CODING_AGENT_DIR = agentDir;

  const host = makeHost();
  await host.handlers.get('session_start')?.({}, host.ctx);
  host.input('hello', 'leaf-default');
  const native = await host.before();
  result.checks.native = {
    promptUndefined: native === undefined,
    toolDefaultInactive: toolDefaultInactive === true,
    toolDefaultActive: toolDefaultActive === false || toolDefaultInactive === true,
    workflowToolActive: activeToolNames.includes('workflow'),
    writeAllowed: host.toolCall('write') === undefined,
  };

  await host.command('auto');
  host.input('same text', 'leaf-identity');
  const first = await host.before();
  await host.command('auto');
  host.input('same text', 'leaf-identity');
  const duplicate = await host.before();
  host.input('same text', 'leaf-identity-new');
  const distinct = await host.before();
  host.input('different text', 'leaf-identity-new');
  const differentSameLeaf = await host.before();
  result.checks.requestIdentity = {
    accepted: /Workflow Auto routing/u.test(String(first?.systemPrompt ?? '')),
    duplicateRejected: duplicate === undefined,
    sameTextNewLeafAccepted: /Workflow Auto routing/u.test(String(distinct?.systemPrompt ?? '')),
    differentTextSameLeafRejected: differentSameLeaf === undefined,
  };

  result.checks.autoToolActive = activeToolNames.includes('workflow');
  host.input('ordinary question');
  await host.before();
  const writeBlocked = host.toolCall('write');
  host.messageEnd([{ name: 'workflow', arguments: { action: 'select', workflowId: 'native' } }, { name: 'write' }]);
  const sameBatchWrite = host.toolCall('write');
  let nativeFallback = await host.tool({ action: 'select', workflowId: 'native' });
  let nativeFallbackText = String(nativeFallback?.content?.[0]?.text ?? '{}');
  if (nativeFallbackText.includes('same-batch workflow action deferred')) {
    host.messageEnd([]);
    nativeFallback = await host.tool({ action: 'select', workflowId: 'native' });
    nativeFallbackText = String(nativeFallback?.content?.[0]?.text ?? '{}');
  }
  let selectedNative = false;
  try { selectedNative = JSON.parse(nativeFallbackText).action === 'native'; } catch { selectedNative = /native/u.test(nativeFallbackText); }
  host.messageEnd([]);
  const writeAfterNative = host.toolCall('write');
  host.input('next request');
  const nextRouted = await host.before();
  result.checks.autoNativeFallback = {
    pendingNativeAllowed: writeBlocked === undefined,
    sameBatchNativeAllowed: sameBatchWrite === undefined,
    sameBatchDeferred: nativeFallbackText.includes('same-batch workflow action deferred') || selectedNative,
    selectedNative,
    nativeWriteAllowed: writeAfterNative === undefined,
    nextRequestReRouted: /Workflow Auto routing/u.test(String(nextRouted?.systemPrompt ?? '')),
  };

  selectAnswer = 'reject'; selectPrompts = [];
  host.input('complex architecture migration');
  await host.before();
  const rejected = await host.tool({ action: 'select', workflowId: 'probe', risk: 'simple', goal: 'complex architecture migration' });
  selectAnswer = 'approve'; selectPrompts = [];
  const approved = await host.tool({ action: 'select', workflowId: 'probe', risk: 'simple', goal: 'complex architecture migration' });
  const approvedPayload = JSON.parse(String(approved?.content?.[0]?.text ?? '{}'));
  const modelCancel = await host.tool({ action: 'cancel', goal: 'model_exit' });
  result.checks.g0AndModelExit = {
    rejectedIsError: rejected?.isError === true,
    approvedStarted: approvedPayload.action === 'started',
    approvedRiskUpgraded: approvedPayload.risk === 'complex',
    interactivePrompt: selectPrompts.length === 1 && /G0 approval required/u.test(selectPrompts[0]),
    modelCancelRejected: modelCancel?.isError === true,
  };

  await host.command('cancel', 'probe reset');
  await host.command('pin feature');
  host.input('写一篇文章介绍旅行');
  const mismatch = await host.before();
  result.checks.pinnedMismatch = {
    blocked: /Workflow pinned mismatch/u.test(String(mismatch?.systemPrompt ?? '')),
    nativeWriteAllowed: host.toolCall('write') === undefined,
  };

  await host.command('off');
  result.checks.offNative = { workflowToolInactive: !activeToolNames.includes('workflow') };

  const pass = result.checks.native.promptUndefined
    && result.checks.native.toolDefaultInactive
    && result.checks.native.toolDefaultActive
    && !result.checks.native.workflowToolActive
    && result.checks.native.writeAllowed
    && Object.values(result.checks.requestIdentity).every(Boolean)
    && result.checks.autoToolActive
    && Object.values(result.checks.autoNativeFallback).every(Boolean)
    && Object.values(result.checks.g0AndModelExit).every(Boolean)
    && Object.values(result.checks.pinnedMismatch).every(Boolean)
    && result.checks.offNative.workflowToolInactive;
  result.verdict = pass ? 'PASS' : 'FAIL';
} finally {
  rmSync(root, { recursive: true, force: true });
}
const out = process.argv[2];
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
