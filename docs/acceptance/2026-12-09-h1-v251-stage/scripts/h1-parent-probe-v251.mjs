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
    if (process.env.H1_SCENARIO === 'task-actions') {
      let step = 0;
      let foregroundRef;
      let backgroundRef;
      const call = (args) => fauxAssistantMessage([fauxToolCall('task', args)], { stopReason: 'toolUse' });
      const lastTaskText = (context) => {
        const results = context.messages.filter((message) => message.role === 'toolResult' && message.toolName === 'task');
        const last = results[results.length - 1];
        return Array.isArray(last?.content) ? last.content.map((item) => item.text ?? '').join('\n') : '';
      };
      const refOf = (text) => ({
        runId: text.match(/"runId"\s*:\s*"([^"]+)"/)?.[1],
        attemptId: text.match(/"attemptId"\s*:\s*"([^"]+)"/)?.[1],
      });
      let facadeCall = 0;
      const facade = (method, params, epoch) => new Promise((resolve) => {
        const id = `h1-task-${++facadeCall}`;
        const off = pi.events.on(`jackice:subagents:v2:reply:${id}`, (payload) => {
          off?.();
          log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
          resolve(payload);
        });
        pi.events.emit('jackice:subagents:v2:request', { v: 2, callId: id, method, params, ...(epoch === undefined ? {} : { epoch }) });
      });
      const factory = (context) => {
        const text = lastTaskText(context);
        switch (step++) {
          case 0: return call({ action: 'list' });
          case 1: return call({ action: 'run', goal: 'H1 task actions', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'H1_TASK_OK' }] });
          case 2: foregroundRef = refOf(text); return call({ action: 'status', ...foregroundRef });
          case 3: return call({ action: 'wait', ...foregroundRef });
          case 4: return call({ action: 'follow_up', ...foregroundRef, task: 'H1_FOLLOW' });
          case 5: return call({ action: 'run', goal: 'H1 delayed', mode: 'background', tasks: [{ agent: 'oracle', task: 'H1_DELAY H1_TASK_OK' }] });
          case 6: backgroundRef = refOf(text); return new Promise((resolve) => setTimeout(() => resolve(call({ action: 'steer', ...backgroundRef, message: 'H1_STEER' })), 800));
          case 7: return call({ action: 'cancel', ...backgroundRef });
          case 8: return call({ action: 'wait', ...backgroundRef });
          case 9: return (async () => {
            const hello = await facade('hello', {});
            await facade('confirmCleanup', { ...backgroundRef }, hello?.result?.epoch);
            return call({ action: 'resume', ...backgroundRef, task: 'H1_RESUME' });
          })();
          default: return fauxAssistantMessage('H1_TASK_ACTIONS_DONE');
        }
      };
      faux.setResponses(Array.from({ length: 12 }, () => factory));
      log('faux_registered', { responses: 'task-actions' });
    } else {
      const steps = JSON.parse(process.env.H1_RESPONSES ?? '[]');
      faux.setResponses(steps.map((step) => {
        if (typeof step === 'string') return fauxAssistantMessage(step);
        const content = step.text ?? '';
        const calls = (step.calls ?? []).map((call) => fauxToolCall(call.name, call.args ?? {}));
        return fauxAssistantMessage([...(content ? [content] : []), ...calls], { stopReason: calls.length > 0 ? 'toolUse' : 'stop' });
      }));
      log('faux_registered', { responses: steps.length });
    }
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
          const emit = (method, params, controllerToken) => new Promise((resolve) => {
            const id = `h1-${++call}`;
            const topic = `${API_PREFIX}reply:${id}`;
            const off = pi.events.on(topic, (payload) => { off?.(); log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error }); resolve(payload); });
            pi.events.emit(`${API_PREFIX}request`, { v: 2, callId: id, method, params, epoch, ...(controllerToken === undefined ? {} : { controllerToken }) });
          });
          await emit('listAgents', { id: 'reviewer' });
          const delegateOperation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
          await emit('delegate', { operationId: delegateOperation, goal: 'H1 packed delegate', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Return H1_CHILD_OK.', access: 'read' }] });
          await emit('getByOperation', { operationId: delegateOperation });
          await emit('delegate', { operationId: delegateOperation, goal: 'H1 packed delegate', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Return H1_CHILD_OK.', access: 'read' }] });
          if (process.env.H1_STAGE_SKILL_DIGEST !== undefined) {
            const stage = await emit('delegate', {
              operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              goal: 'H1 stage skill',
              mode: 'foreground',
              tasks: [{ agent: 'oracle', task: 'Return H1_CHILD_OK.', access: 'read', stageSkill: { id: process.env.H1_STAGE_SKILL_ID ?? 'workflow-tdd', contentDigest: process.env.H1_STAGE_SKILL_DIGEST } }],
            });
            const ref = stage?.result?.receipt?.members?.[0]?.ref;
            if (ref !== undefined) await emit('wait', ref);
          }
          const owner = await emit('owner.open', { operationId: 'h1-owner', nonce: 'h1-nonce' });
          const controllerToken = owner?.result?.token;
          const spawn = await emit('spawn', { agent: 'reviewer', task: 'Return H1_CHILD_OK.', mode: 'foreground' }, controllerToken);
          const runId = spawn?.result?.runId;
          if (typeof runId === 'string') {
            await emit('inspect', { runId });
            await emit('wait', { runId });
            await emit('owner.release', { token: 'invalid-token-for-negative' });
          }
          const background = await emit('spawn', { agent: 'reviewer', task: 'Return H1_CHILD_OK.', mode: 'background' }, controllerToken);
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
