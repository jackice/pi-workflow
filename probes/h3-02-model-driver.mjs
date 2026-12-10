// H3-02 packed model-driven Task probe.
export default async function h3ModelDriver(pi) {
  const { appendFileSync } = await import('node:fs');
  const logFile = process.env.H3_LOG ?? '';
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ event, ...data })}\n`); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
  const faux = fauxProvider({ provider: 'faux-h1', api: 'faux', models: [{ id: 'faux-1', reasoning: false }] });
  pi.registerProvider('faux-h1', { name: 'H3 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api, models: [{ id: 'faux-1', name: 'Faux', reasoning: false }], streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options) });
  let callSeq = 0;
  const request = (method, params) => new Promise((resolve) => {
    const id = `h3m-${++callSeq}`; const off = pi.events.on(`jackice:subagents:v2:reply:${id}`, (payload) => { off?.(); resolve(payload); });
    pi.events.emit('jackice:subagents:v2:request', { v: 2, callId: id, method, params, ...(process.env.H3_EPOCH === undefined ? {} : { epoch: process.env.H3_EPOCH }) });
  });
  let step = 0; let ref; let writerTexts = [];
  const taskText = (context) => {
    const results = context.messages.filter((message) => message.role === 'toolResult' && message.toolName === 'task');
    const last = results[results.length - 1];
    return Array.isArray(last?.content) ? last.content.map((item) => item.text ?? '').join('\n') : '';
  };
  faux.setResponses(Array.from({ length: 8 }, () => async (context) => {
    const current = step++;
    if (current === 0) {
      const hello = await request('hello', {});
      const epoch = hello?.result?.epoch;
      process.env.H3_EPOCH = epoch;
      const baseOid = (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { cwd: process.cwd(), encoding: 'utf8' }).trim();
      const opened = await request('workspace.open', { operationId: 'h3-model-ws', baseOid });
      ref = opened?.result?.workspaceRef;
      log('workspace_open', { opened });
      return fauxAssistantMessage([fauxToolCall('task', { action: 'run', goal: 'H3 foreground', mode: 'foreground', workspaceRef: ref, tasks: [{ agent: 'oracle', task: 'H3_FG' }] })], { stopReason: 'toolUse' });
    }
    if (current === 1) return fauxAssistantMessage([fauxToolCall('task', { action: 'run', goal: 'H3 background', mode: 'background', workspaceRef: ref, tasks: [{ agent: 'oracle', task: 'H1_DELAY H3_BG' }] })], { stopReason: 'toolUse' });
    if (current === 2) { ref = ref ?? undefined; const text = taskText(context); const runId = /\"runId\"\s*:\s*\"([^\"]+)\"/.exec(text)?.[1]; const attemptId = /\"attemptId\"\s*:\s*\"([^\"]+)\"/.exec(text)?.[1]; return fauxAssistantMessage([fauxToolCall('task', { action: 'wait', runId, attemptId })], { stopReason: 'toolUse' }); }
    if (current === 3) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      const viewed = await request('workspace.inspect', { workspaceId: ref.workspaceId, generation: ref.generation });
      log('pre_writer', { activeClaims: (viewed?.result?.claims ?? []).filter((claim) => claim.state === 'active').length });
      return fauxAssistantMessage([fauxToolCall('task', { action: 'run', goal: 'H3 writers', mode: 'foreground', workspaceRef: ref, tasks: [{ agent: 'writer', task: 'H1_DELAY H3_W1' }, { agent: 'writer', task: 'H1_DELAY H3_W2' }] })], { stopReason: 'toolUse' });
    }
    if (current === 4) {
      const viewed = await request('workspace.inspect', { workspaceId: ref.workspaceId, generation: ref.generation });
      log('result', { ref, activeClaims: (viewed?.result?.claims ?? []).filter((claim) => claim.state === 'active').length, writerTexts });
      return fauxAssistantMessage('H3_MODEL_DONE');
    }
    return fauxAssistantMessage('H3_MODEL_DONE');
  }));
}
