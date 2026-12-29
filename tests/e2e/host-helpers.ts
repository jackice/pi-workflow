import { mkdtempSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createV3WorkflowHost, type V3HostContext, type V3HostPi, type V3HostDeps } from '../../src/workflow/host.ts';

export interface TestHost {
  agentDir: string;
  project: string;
  pi: V3HostPi;
  ctx: V3HostContext;
  handlers: Map<string, (event: any, ctx: V3HostContext) => unknown>;
  notifications: string[];
  command(name: string, args: string): Promise<void>;
  tool(params: Record<string, unknown>, ctx?: V3HostContext): Promise<any>;
  researchTool(params: Record<string, unknown>, ctx?: V3HostContext): Promise<any>;
  start(trusted?: boolean, cwd?: string): unknown;
  activeTools(): string[];
  toolDefaultInactive(): boolean | undefined;
  toolDefaultActive(): boolean | undefined;
  input(source: string, text?: string, streamingBehavior?: 'steer' | 'followUp', sameLeaf?: boolean, leaf?: string, requestId?: string): void;
  messageEnd(calls: Array<{ name: string; arguments?: Record<string, unknown> }>): void;
  before(event?: any, ctx?: V3HostContext): any;
  toolCall(toolName: string, input?: unknown): any;
}

export function makeTestHost(options: { settings?: Record<string, unknown>; workflows?: Record<string, string>; deps?: Partial<V3HostDeps>; noUI?: boolean } = {}): TestHost {
  const root = mkdtempSync(path.join(tmpdir(), 'v3-host-test-'));
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify(options.settings ?? {}, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify(options.settings ?? {}, null, 2));
  if (options.workflows !== undefined) for (const [name, source] of Object.entries(options.workflows)) writeFileSync(path.join(agentDir, 'workflows', name), source);
  let trusted = false;
  let cwd = project;
  let leafId = 'leaf-0';
  let leafCounter = 0;
  const handlers = new Map<string, (event: any, ctx: V3HostContext) => unknown>();
  let commandHandler: ((args: string, ctx: V3HostContext) => Promise<void>) | undefined;
  let toolHandler: ((id: string, params: Record<string, unknown>, signal: unknown, onUpdate: unknown, ctx: V3HostContext) => Promise<any>) | undefined;
  const toolHandlers = new Map<string, ((id: string, params: Record<string, unknown>, signal: unknown, onUpdate: unknown, ctx: V3HostContext) => Promise<any>)>();
  let toolDefaultInactive: boolean | undefined;
  let toolDefaultActive: boolean | undefined;
  let activeToolNames = ['read', 'grep', 'write', 'edit', 'bash', 'task', 'debug'];
  const notifications: string[] = [];
  const pi: V3HostPi = {
    on(event, handler) { handlers.set(event, handler); return () => undefined; },
    registerCommand(_name, opts) { commandHandler = opts.handler as (args: string, ctx: V3HostContext) => Promise<void>; },
    registerTool(tool) { const handler = tool.execute as (id: string, params: Record<string, unknown>, signal: unknown, onUpdate: unknown, ctx: V3HostContext) => Promise<any>; toolHandlers.set(tool.name, handler); if (tool.name === 'workflow') toolHandler = handler; if (tool.name === 'workflow') { toolDefaultInactive = tool.defaultInactive; toolDefaultActive = tool.defaultActive; } },
    getActiveTools() { return [...activeToolNames]; },
    setActiveTools(names: string[]) { activeToolNames = [...names]; },
  };
  const ctx: V3HostContext = {
    get cwd() { return cwd; },
    isProjectTrusted: () => trusted,
    sessionManager: { getSessionId: () => 'session-test', getLeafId: () => leafId },
    ...(options.noUI === true ? {} : { ui: { notify(message) { notifications.push(message); }, setStatus() {} } }),
  };
  createV3WorkflowHost(pi, {
    agentDir,
    roleRegistry: ['architect', 'design-reviewer', 'editorial-reviewer', 'evidence-verifier', 'implementer', 'investigator', 'planner', 'reviewer', 'writer', 'custom-reviewer', 'custom-researcher', 'custom-writer'],
    ...options.deps,
  });
  return {
    agentDir, project, pi, ctx, handlers, notifications,
    activeTools() { return [...activeToolNames]; },
    toolDefaultInactive() { return toolDefaultInactive; },
    toolDefaultActive() { return toolDefaultActive; },
    async command(name, args) { if (commandHandler === undefined) throw new Error('no command'); await commandHandler(`${name} ${args}`.trim(), ctx); },
    async tool(params, context = ctx) { if (toolHandler === undefined) throw new Error('no tool'); return toolHandler('call', params, undefined, undefined, context); },
    async researchTool(params, context = ctx) { const handler = toolHandlers.get('research_read'); if (handler === undefined) throw new Error('no research tool'); return handler('call', params, undefined, undefined, context); },
    start(trust = false, newCwd = project) { trusted = trust; cwd = newCwd; return handlers.get('session_start')?.({}, ctx); },
    input(source, text = 'hello', streamingBehavior, sameLeaf = false, leaf, requestId) { if (leaf !== undefined) leafId = leaf; else if (!sameLeaf) { leafCounter += 1; leafId = `leaf-${leafCounter}`; } handlers.get('input')?.({ source, text, ...(streamingBehavior === undefined ? {} : { streamingBehavior }), ...(requestId === undefined ? {} : { requestId }) }, ctx); },
    messageEnd(calls) { handlers.get('message_end')?.({ message: { role: 'assistant', content: calls.map((call) => ({ type: 'toolCall', name: call.name, arguments: call.arguments ?? {} })) } }, ctx); },
    before(event = { messageType: 'user', systemPrompt: 'BASE' }, context = ctx) { return handlers.get('before_agent_start')?.(event, context); },
    toolCall(toolName, input) { return handlers.get('tool_call')?.({ toolName, ...(input === undefined ? {} : { input }) }, ctx); },
  };
}
