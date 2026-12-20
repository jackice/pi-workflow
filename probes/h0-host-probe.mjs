// H0 宿主探针扩展：只依赖 Pi 公开 Extension API。
// 每次运行把事件按到达顺序写入 H0_LOG（JSONL），用于核对真实 hook 顺序与参数。
export default async function h0HostProbe(pi) {
  const { appendFileSync } = await import('node:fs');
  const logFile = process.env.H0_LOG;
  const t0 = Number(process.env.H0_T0 ?? Date.now());
  const log = (event, data = {}) => {
    if (!logFile) return;
    appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`);
  };
  const blocked = new Set((process.env.H0_BLOCK_TOOLS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  let providerCalls = 0;
  let settleContinued = false;
  let settledWoke = false;

  log('extension_load', { pid: process.pid, cwd: process.cwd() });

  if (process.env.H0_FAUX === '1') {
    const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H0_PI_AI);
    const faux = fauxProvider({ provider: 'faux-h0', api: 'faux', models: [{ id: 'faux-1', reasoning: false, contextWindow: 128000, maxTokens: 8192 }] });
    pi.registerProvider('faux-h0', {
      name: 'H0 Faux',
      baseUrl: 'http://127.0.0.1:1',
      apiKey: 'faux-key',
      api: faux.api,
      models: [{ id: 'faux-1', name: 'Faux 1', reasoning: false, contextWindow: 128000, maxTokens: 8192 }],
      streamSimple: (model, context, options) => {
        providerCalls += 1;
        log('provider_call', { call: providerCalls, pending: faux.getPendingResponseCount() });
        if (process.env.H0_FAUX_DELAY) faux.setResponses([fauxAssistantMessage('delayed')]);
        return faux.provider.streamSimple(model, context, options);
      },
    });
    const steps = JSON.parse(process.env.H0_FAUX_RESPONSES ?? '[]');
    faux.setResponses(steps.map((step) => {
      if (typeof step === 'string') return fauxAssistantMessage(step);
      const content = step.text ?? '';
      const calls = (step.calls ?? []).map((call) => fauxToolCall(call.name, call.args ?? {}));
      return fauxAssistantMessage([...content ? [content] : [], ...calls], { stopReason: calls.length > 0 ? 'toolUse' : 'stop' });
    }));
    log('faux_registered', { responses: steps.length });
  }

  for (const event of ['session_start', 'before_agent_start', 'agent_start', 'agent_end', 'agent_before_settle', 'agent_settled', 'turn_start', 'turn_end', 'message_start', 'message_end', 'tool_execution_start', 'tool_execution_end', 'session_before_switch', 'session_before_fork', 'session_shutdown', 'input', 'user_bash']) {
    pi.on(event, (payload, ctx) => {
      if (event === 'input') {
        log('input', { text: payload.text, source: payload.source, streamingBehavior: payload.streamingBehavior });
        if (process.env.H0_BLOCK_INPUT === '1' && payload.text.includes('H0_BLOCK_INPUT')) {
          log('input_blocked', { text: payload.text });
          return { action: 'handled' };
        }
        return undefined;
      }
      if (event === 'user_bash') {
        log('user_bash', { command: payload.command, cwd: payload.cwd, excludeFromContext: payload.excludeFromContext, mode: ctx.mode });
        if (process.env.H0_USER_BASH_OPERATIONS === '1') {
          log('user_bash_operations_returned', { command: payload.command });
          return {
            operations: {
              async exec(command, cwd, options) {
                log('user_bash_ops_exec_start', { command, cwd });
                try {
                  const { execFileSync } = await import('node:child_process');
                  const output = execFileSync('/bin/sh', ['-c', command], { cwd, encoding: 'utf8', timeout: options?.timeoutMs ?? 30000 });
                  return { output, exitCode: 0, cancelled: false, truncated: false };
                } catch (error) {
                  return { output: String(error?.stdout ?? error?.message ?? error), exitCode: Number(error?.status ?? 1), cancelled: false, truncated: false };
                } finally {
                  log('user_bash_ops_exec_end', { command });
                }
              },
            },
          };
        }
        if (process.env.H0_HANDLE_USER_BASH === '1') {
          log('user_bash_handled', { command: payload.command });
          return { result: { output: 'H0_USER_BASH_HANDLED', exitCode: 0, cancelled: false, truncated: false } };
        }
        return undefined;
      }
      const summary = {};
      for (const key of ['type', 'toolName', 'toolCallId', 'parentToolCallId', 'isError', 'stopReason', 'aborted', 'turnIndex', 'outcome', 'reason']) {
        if (payload && payload[key] !== undefined) summary[key] = payload[key];
      }
      if (payload && payload.message && typeof payload.message === 'object' && payload.message.role) summary.role = payload.message.role;
      if (event === 'tool_execution_start') summary.args = payload?.args;
      if (event === 'tool_execution_end' || event === 'tool_result') {
        const content = payload?.result?.content ?? payload?.content;
        if (Array.isArray(content)) summary.resultText = content.map((item) => item?.text ?? '').join('').slice(0, 2000);
      }
      if (event === 'turn_end') summary.toolResults = payload?.toolResults?.length ?? 0;
      if (event === 'agent_before_settle') {
        summary.continue = payload?.continue;
        summary.outcome = payload?.outcome;
        summary.entries = payload?.entries?.length ?? 0;
      }
      if (event === 'session_start') {
        summary.sessionId = ctx?.sessionManager?.getSessionId?.();
        if (typeof pi.getActiveTools === 'function') summary.activeTools = pi.getActiveTools();
      }
      log(event, summary);
      if (event === 'agent_before_settle' && process.env.H0_SETTLE_CONTINUE === '1' && !settleContinued) {
        settleContinued = true;
        log('settle_continue_requested', {});
        return {
          entries: [...(payload?.entries ?? []), { type: 'custom_message', customType: 'h0-continue', content: 'H0_SETTLE_CONTINUE', display: false }],
          continue: true,
        };
      }
      if (event === 'agent_before_settle' && process.env.H0_SETTLE_CONTINUE_ONLY === '1' && !settleContinued) {
        settleContinued = true;
        log('settle_continue_only_requested', {});
        return { continue: true };
      }
      if (event === 'agent_settled' && process.env.H0_AUTO_CONTINUE === '1' && !settledWoke) {
        settledWoke = true;
        log('settled_send_trigger_turn', { triggerTurn: true });
        pi.sendMessage({ customType: 'h0-auto', content: 'H0_AUTO_CONTINUE', display: false }, { triggerTurn: true });
      }
      if (event === 'agent_settled' && process.env.H0_SEND_NO_TURN === '1' && !settledWoke) {
        settledWoke = true;
        log('settled_send_no_turn', { triggerTurn: false });
        pi.sendMessage({ customType: 'h0-auto', content: 'H0_NO_TURN', display: false }, { triggerTurn: false });
      }
      if (event === 'agent_settled') log('provider_calls_total', { providerCalls });
      return undefined;
    });
  }

  pi.on('tool_call', (event) => {
    log('tool_call', { toolName: event.toolName, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId, input: event.input });
    if (blocked.has(event.toolName) || blocked.has('*')) {
      log('tool_call_blocked', { toolName: event.toolName });
      return { block: true, reason: `H0 probe blocks ${event.toolName}` };
    }
    return undefined;
  });

  pi.on('tool_result', (event) => {
    log('tool_result', { toolName: event.toolName, toolCallId: event.toolCallId, isError: event.isError, parentToolCallId: event.parentToolCallId });
    return undefined;
  });

  pi.registerTool({
    name: 'h0_probe_tool',
    label: 'H0 Probe',
    description: 'H0 probe tool. Returns its input so host wiring can be verified.',
    parameters: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false },
    async execute(toolCallId, params) {
      log('h0_probe_tool_execute', { toolCallId, params });
      return { content: [{ type: 'text', text: `PROBE_OK:${params?.value ?? ''}` }], details: {} };
    },
  });

  const slowTool = (name, delayMs) => pi.registerTool({
    name,
    label: name,
    description: `H0 parallel probe ${name}`,
    parameters: { type: 'object', properties: { tag: { type: 'string' } }, additionalProperties: false },
    executionMode: 'parallel',
    async execute(toolCallId, params) {
      log(`${name}_start`, { toolCallId, params });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      log(`${name}_end`, { toolCallId, params });
      return { content: [{ type: 'text', text: `${name}:${params?.tag ?? ''}` }], details: {} };
    },
  });
  slowTool('h0_slow_tool', 250);
  slowTool('h0_fast_tool', 10);

  pi.registerCommand('h0-probe-command', {
    description: 'H0 command probe: waits for idle, logs, sends a no-turn message',
    async handler(args, ctx) {
      log('command_start', { args, idle: ctx.isIdle(), mode: ctx.mode, cwd: ctx.cwd });
      try {
        if (process.env.H0_CMD_WAIT_IDLE === '1') await ctx.waitForIdle();
        log('command_after_wait_idle', { idle: ctx.isIdle() });
      } catch (error) {
        log('command_wait_idle_error', { message: String(error) });
      }
      if (process.env.H0_CMD_SEND === '1') {
        pi.sendMessage({ customType: 'h0-probe', content: 'H0_COMMAND_MESSAGE', display: true }, { triggerTurn: false });
        log('command_sent_message', { triggerTurn: false });
      }
      log('command_end', {});
    },
  });

  pi.registerCommand('h0-reload-command', {
    description: 'H0 reload probe',
    async handler(_args, ctx) {
      log('command_reload_start', { idle: ctx.isIdle() });
      try {
        await ctx.reload();
        log('command_reload_done', {});
      } catch (error) {
        log('command_reload_error', { message: String(error) });
      }
    },
  });

  log('extension_ready', {});
}
