// V3.2.0 H0 真实 Pi 宿主探针驱动：注册 faux provider、探针工具、事件日志与状态导出命令。
import { appendFileSync, writeFileSync } from 'node:fs';

export default async function v320H0Driver(pi) {
  const logFile = process.env.V320_LOG;
  const t0 = Date.now();
  const log = (event, data = {}) => {
    if (!logFile) return;
    try {
      appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`);
    } catch {
      // 探针日志失败不影响宿主验证
    }
  };
  log('extension_load', { pid: process.pid });

  const piAi = process.env.V320_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(piAi);
  const contextWindow = Number(process.env.V320_CONTEXT_WINDOW ?? 128000);
  const faux = fauxProvider({
    provider: 'v320-faux',
    api: 'faux',
    models: [{ id: 'h0', reasoning: false, contextWindow, maxTokens: 8192 }],
  });
  pi.registerProvider('v320-faux', {
    name: 'V320 Faux',
    baseUrl: 'http://127.0.0.1:1',
    apiKey: 'faux-key',
    api: faux.api,
    models: [{ id: 'h0', name: 'H0', reasoning: false, contextWindow, maxTokens: 8192 }],
    streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
  });
  const steps = JSON.parse(process.env.V320_RESPONSES ?? '["DONE"]');
  const responses = steps.map((step) => {
    if (typeof step === 'string') return fauxAssistantMessage(step);
    const calls = (step.calls ?? []).map((call) => fauxToolCall(call.name, call.args ?? {}));
    const blocks = [];
    if (typeof step.text === 'string' && step.text.length > 0) blocks.push({ type: 'text', text: step.text });
    blocks.push(...calls);
    return fauxAssistantMessage(blocks.length > 0 ? blocks : 'DONE', { stopReason: calls.length > 0 ? 'toolUse' : 'stop' });
  });
  while (responses.length < 24) responses.push(fauxAssistantMessage('V320_DEFAULT_DONE'));
  faux.setResponses(responses);
  log('faux_registered', { steps: steps.length });

  pi.registerTool({
    name: 'probe_unknown_tool',
    label: 'Probe Unknown Tool',
    description: 'H0 probe extension tool used to verify unknown-tool handling.',
    parameters: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false },
    async execute(toolCallId, params) {
      log('probe_tool_execute', { toolCallId, params });
      return { content: [{ type: 'text', text: `PROBE_TOOL_OK:${params?.value ?? ''}` }], details: {} };
    },
  });
  log('tool_registered', { name: 'probe_unknown_tool' });

  const safeMessage = (message) => {
    if (message === null || typeof message !== 'object') return message;
    const record = message;
    const content = Array.isArray(record.content)
      ? record.content.map((part) => {
        if (part === null || typeof part !== 'object') return part;
        if (part.type === 'text') return { type: 'text', text: String(part.text ?? '').slice(0, 400) };
        if (part.type === 'toolCall') return { type: 'toolCall', id: part.id, name: part.name, arguments: part.arguments };
        return { type: part.type };
      })
      : undefined;
    return {
      role: record.role,
      id: record.id,
      entryId: record.entryId,
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      isError: record.isError,
      ...(content === undefined ? {} : { content }),
    };
  };

  pi.on('session_start', (payload, ctx) => {
    log('session_start', {
      reason: payload?.reason,
      sessionId: ctx?.sessionManager?.getSessionId?.(),
      leaf: ctx?.sessionManager?.getLeafId?.(),
      mode: ctx?.mode,
      cwd: ctx?.cwd,
      hasUI: ctx?.hasUI,
    });
  });
  pi.on('input', (payload, ctx) => {
    log('input', {
      source: payload?.source,
      text: payload?.text,
      hasRequestId: payload?.requestId !== undefined,
      keys: payload && typeof payload === 'object' ? Object.keys(payload) : [],
      leaf: ctx?.sessionManager?.getLeafId?.(),
    });
  });
  pi.on('before_agent_start', (payload, ctx) => {
    const prompt = String(payload?.systemPrompt ?? '');
    log('before_agent_start', {
      messageType: payload?.messageType,
      leaf: ctx?.sessionManager?.getLeafId?.(),
      promptLength: prompt.length,
      containsWorkflow: prompt.includes('Workflow'),
      containsAutoRouting: prompt.includes('Workflow Auto routing'),
      containsAutoReadOnly: prompt.includes('Workflow Plan (read-only)'),
      containsWritingPrompt: prompt.includes('workflow advanced'),
      promptTail: prompt.slice(-500),
    });
  });
  for (const event of ['agent_start', 'agent_end', 'agent_settled', 'turn_start', 'turn_end', 'tool_call', 'tool_execution_start', 'tool_execution_end', 'tool_result', 'user_bash', 'session_tree', 'session_compact', 'session_before_compact', 'session_shutdown']) {
    pi.on(event, (payload, ctx) => {
      const data = {};
      for (const key of ['toolName', 'toolCallId', 'isError', 'reason', 'aborted', 'args', 'input', 'toolCall']) {
        if (payload && payload[key] !== undefined) data[key] = payload[key];
      }
      if (event === 'tool_result' && Array.isArray(payload?.content)) {
        data.contentText = payload.content.map((entry) => String(entry?.text ?? '')).join('\n').slice(0, 8000);
      }
      if (event.includes('session_')) data.keys = payload && typeof payload === 'object' ? Object.keys(payload) : [];
      if (event === 'turn_end' && payload?.message) data.message = safeMessage(payload.message);
      log(event, data);
    });
  }
  pi.on('message_end', (payload) => {
    log('message_end', { message: safeMessage(payload?.message) });
  });
  pi.on('resources_discover', (payload) => {
    log('resources_discover', { keys: payload && typeof payload === 'object' ? Object.keys(payload) : [] });
  });
  if (typeof pi.events?.on === 'function') {
    pi.events.on('workflow:projection:v2', (payload) => {
      log('projection_v2', {
        keys: payload && typeof payload === 'object' ? Object.keys(payload) : [],
        workflowId: payload?.workflowId,
        status: payload?.status,
        stageId: payload?.stageId,
        target: payload?.target,
        selection: payload?.selection,
        revision: payload?.revision,
        tasks: payload?.tasks,
        blockReason: payload?.blockReason,
      });
    });
  }

  pi.registerCommand('v320-dump', {
    description: 'Write a V3.2.0 H0 probe state snapshot',
    async handler(args, ctx) {
      const activeTools = typeof pi.getActiveTools === 'function' ? pi.getActiveTools() : null;
      const allTools = typeof pi.getAllTools === 'function' ? pi.getAllTools() : null;
      const snapshot = {
        args,
        mode: ctx.mode,
        hasUI: ctx.hasUI,
        cwd: ctx.cwd,
        activeTools,
        allTools,
        sessionId: ctx.sessionManager?.getSessionId?.(),
        leaf: ctx.sessionManager?.getLeafId?.(),
      };
      log('v320_dump', snapshot);
      if (process.env.V320_DUMP_FILE) writeFileSync(process.env.V320_DUMP_FILE, `${JSON.stringify(snapshot, null, 2)}\n`);
      ctx.ui?.notify?.('V320_DUMP_OK', 'info');
    },
  });

  pi.registerCommand('v320-gate-probe', {
    description: 'Query approval-gate activity protocol through the public extension event bus',
    async handler(_args, ctx) {
      if (typeof pi.events?.emit !== 'function' || typeof pi.events?.on !== 'function') {
        log('gate_probe_unavailable', { reason: 'pi.events missing' });
        ctx.ui?.notify?.('V320_GATE_EVENTS_UNAVAILABLE', 'error');
        return;
      }
      const gateRequest = (method, params = {}) => new Promise((resolve) => {
        const id = `v320-gate-${method}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          off?.();
          resolve({ timeout: true });
        }, 5000);
        const off = pi.events.on(`jackice:approval-gate:activity:v1:reply:${id}`, (payload) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(payload);
        });
        pi.events.emit('jackice:approval-gate:activity:v1:request', { v: 1, id, method, params });
      });
      const hello = await gateRequest('hello');
      const query = await gateRequest('query');
      const lease = await gateRequest('tryAcquire', { ownerRef: 'h0-probe', requestId: 'h0-lease-1' });
      let released = null;
      if (lease?.ok === true && lease.result?.granted === true) {
        released = await gateRequest('release', { leaseId: lease.result.leaseId, token: lease.result.token });
      }
      log('gate_probe_reply', { hello, query, lease: lease?.ok === true ? { ok: true, granted: lease.result?.granted, reason: lease.result?.reason, leaseId: lease.result?.leaseId } : lease, released });
      ctx.ui?.notify?.(hello?.ok === true && released?.ok === true ? 'V320_GATE_PROBE_OK' : 'V320_GATE_PROBE_FAILED', hello?.ok === true && released?.ok === true ? 'info' : 'error');
    },
  });

  let heldLease = null;
  const gateRequest2 = (method, params = {}) => new Promise((resolve) => {
    if (typeof pi.events?.emit !== 'function' || typeof pi.events?.on !== 'function') {
      resolve({ ok: false, error: 'pi.events unavailable' });
      return;
    }
    const id = `v320-gate-${method}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      off?.();
      resolve({ timeout: true });
    }, 5000);
    const off = pi.events.on(`jackice:approval-gate:activity:v1:reply:${id}`, (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    });
    pi.events.emit('jackice:approval-gate:activity:v1:request', { v: 1, id, method, params });
  });

  pi.registerCommand('v320-gate-hold', {
    description: 'Acquire and hold an approval-gate quiescence lease for contention probing',
    async handler(_args, ctx) {
      const reply = await gateRequest2('tryAcquire', { ownerRef: 'h0-lease-hold', requestId: `h0-hold-${Date.now()}` });
      if (reply?.ok === true && reply.result?.granted === true) {
        heldLease = { leaseId: reply.result.leaseId, token: reply.result.token };
        log('gate_hold', { ok: true, leaseId: heldLease.leaseId });
        ctx.ui?.notify?.('V320_GATE_HELD', 'info');
      } else {
        log('gate_hold', { ok: false, reply });
        ctx.ui?.notify?.('V320_GATE_HOLD_FAILED', 'error');
      }
    },
  });

  pi.registerCommand('v320-gate-release', {
    description: 'Release the held approval-gate quiescence lease',
    async handler(_args, ctx) {
      if (heldLease === null) {
        ctx.ui?.notify?.('V320_GATE_NO_HELD_LEASE', 'error');
        return;
      }
      const reply = await gateRequest2('release', heldLease);
      heldLease = null;
      log('gate_release', { ok: reply?.ok === true, reply });
      ctx.ui?.notify?.(reply?.ok === true ? 'V320_GATE_RELEASED' : 'V320_GATE_RELEASE_FAILED', reply?.ok === true ? 'info' : 'error');
    },
  });
}
