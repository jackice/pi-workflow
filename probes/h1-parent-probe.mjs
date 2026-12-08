// H1-05 父会话探针：注册 faux provider，记录 Task 事件；facade 场景驱动真实 packed Facade。
export default async function h1ParentProbe(pi) {
  const { appendFileSync } = await import('node:fs');
  const logFile = process.env.H1_LOG;
  const t0 = Number(process.env.H1_T0 ?? Date.now());
  const log = (event, data = {}) => {
    if (!logFile) return;
    appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`);
  };
  log('extension_load', { pid: process.pid });

  if (process.env.H1_FAUX === '1') {
    const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
    const faux = fauxProvider({ provider: 'faux-h1', api: 'faux', models: [{ id: 'faux-1', reasoning: false }] });
    pi.registerProvider('faux-h1', {
      name: 'H1 Faux',
      baseUrl: 'http://127.0.0.1:1',
      apiKey: 'faux-key',
      api: faux.api,
      models: [{ id: 'faux-1', name: 'Faux 1', reasoning: false }],
      streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
    });
    const steps = JSON.parse(process.env.H1_RESPONSES ?? '[]');
    faux.setResponses(steps.map((step) => {
      if (typeof step === 'string') return fauxAssistantMessage(step);
      const content = step.text ?? '';
      const calls = (step.calls ?? []).map((call) => fauxToolCall(call.name, call.args ?? {}));
      return fauxAssistantMessage([...(content ? [content] : []), ...calls], { stopReason: calls.length > 0 ? 'toolUse' : 'stop' });
    }));
    log('faux_registered', { responses: steps.length });
  }

  for (const event of ['tool_execution_start', 'tool_execution_end', 'tool_call', 'agent_settled', 'session_start', 'session_shutdown']) {
    pi.on(event, (payload) => {
      const summary = {};
      for (const key of ['toolName', 'toolCallId', 'isError', 'reason', 'aborted']) {
        if (payload && payload[key] !== undefined) summary[key] = payload[key];
      }
      if (event === 'tool_execution_start') summary.args = payload?.args;
      log(event, summary);
      return undefined;
    });
  }
  pi.on('tool_result', (payload) => {
    const text = Array.isArray(payload.content)
      ? payload.content.map((item) => typeof item?.text === 'string' ? item.text : '').join('\n').slice(0, 4000)
      : undefined;
    log('tool_result', { toolName: payload.toolName, isError: payload.isError, toolCallId: payload.toolCallId, ...(text === undefined ? {} : { text }) });
    return undefined;
  });

  if (process.env.H1_SCENARIO === 'facade') {
    const API_PREFIX = 'jackice:subagents:v2:';
    let call = 0;
    const request = (method, params = {}) => new Promise((resolve) => {
      const id = `h1-${++call}`;
      const topic = `${API_PREFIX}reply:${id}`;
      const off = pi.events.on(topic, (payload) => {
        off?.();
        log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
        resolve(payload);
      });
      pi.events.emit(`${API_PREFIX}request`, { v: 2, callId: id, method, params });
    });
    pi.on('session_start', () => {
      setTimeout(() => void (async () => {
        try {
          const hello = await request('hello');
          const epoch = hello?.result?.epoch;
          const emit = (method, params) => new Promise((resolve) => {
            const id = `h1-${++call}`;
            const topic = `${API_PREFIX}reply:${id}`;
            const off = pi.events.on(topic, (payload) => { off?.(); log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error }); resolve(payload); });
            pi.events.emit(`${API_PREFIX}request`, { v: 2, callId: id, method, params, epoch });
          });
          await emit('owner.open', { operationId: 'h1-owner', nonce: 'h1-nonce' });
          const spawn = await emit('spawn', { agent: 'reviewer', task: 'Return H1_CHILD_OK.', mode: 'foreground' });
          const runId = spawn?.result?.runId;
          if (typeof runId === 'string') {
            await emit('inspect', { runId });
            await emit('wait', { runId });
            await emit('owner.release', { token: 'invalid-token-for-negative' });
          }
          const background = await emit('spawn', { agent: 'reviewer', task: 'Return H1_CHILD_OK.', mode: 'background' });
          const backgroundId = background?.result?.runId;
          if (typeof backgroundId === 'string') await emit('wait', { runId: backgroundId });
          log('facade_done', { runId, backgroundId });
        } catch (error) {
          log('facade_error', { message: String(error) });
        }
      })(), 800);
    });
  }
}
