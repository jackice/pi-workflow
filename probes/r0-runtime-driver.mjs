// R0 Runtime 公开契约可行性探针：经 pi-subagents v2 事件通道验证 hello/listAgents/owner 生命周期。
export default async function r0RuntimeDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R0_RUNTIME_LOG;
  const resultFile = process.env.R0_RUNTIME_RESULT;
  const log = (event, data = {}) => {
    if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`);
  };
  if (process.env.R0_PI_AI) {
    const { fauxProvider, fauxAssistantMessage } = await import(process.env.R0_PI_AI);
    const faux = fauxProvider({ provider: 'r0-faux', api: 'faux', models: [{ id: 'r0-1', reasoning: false }] });
    pi.registerProvider('r0-faux', {
      name: 'R0 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api,
      models: [{ id: 'r0-1', name: 'R0 Faux', reasoning: false }],
      streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
    });
    faux.setResponses([fauxAssistantMessage('R0_FAUX_READY')]);
  }
  let call = 0;
  const request = (method, params = {}, epoch, extra = {}) => new Promise((resolve, reject) => {
    if (pi.events === undefined) { reject(new Error('NO_EVENT_BUS')); return; }
    const callId = `r0-runtime-${++call}`;
    const topic = `jackice:subagents:v2:reply:${callId}`;
    const timer = setTimeout(() => { off?.(); reject(new Error(`TIMEOUT:${method}`)); }, 10000);
    const off = pi.events.on(topic, (payload) => {
      clearTimeout(timer);
      off?.();
      if (payload?.ok === true) resolve(payload.result);
      else reject(new Error(`${payload?.error?.code ?? 'ERROR'}:${payload?.error?.message ?? method}`));
    });
    pi.events.emit('jackice:subagents:v2:request', { v: 2, callId, method, params, ...(epoch === undefined ? {} : { epoch }), ...extra });
  });
  const rejectsWith = async (fn, code) => { try { await fn(); return false; } catch (error) { return String(error).includes(code); } };
  pi.on('session_start', () => {
    setTimeout(() => void (async () => {
      const result = { version: 1, generatedAt: new Date().toISOString(), checks: {}, errors: [] };
      try {
        const hello = await request('hello', {});
        log('hello', { methods: hello?.methods, epoch: hello?.epoch });
        result.hello = { epoch: hello?.epoch, methods: hello?.methods };
        result.checks.hello = typeof hello?.epoch === 'string' && Array.isArray(hello?.methods) && hello.methods.includes('delegate') && hello.methods.includes('getByOperation');
        const agents = await request('listAgents', {}, hello?.epoch);
        log('list_agents', { count: Array.isArray(agents) ? agents.length : -1, ids: Array.isArray(agents) ? agents.map((a) => a.id) : [] });
        result.agents = Array.isArray(agents) ? agents.map((a) => ({ id: a.id, agentDigest: a.agentDigest, source: a.source, toolCapabilities: a.toolCapabilities })) : agents;
        result.checks.listAgents = Array.isArray(agents) && agents.length > 0 && agents.every((a) => typeof a.id === 'string' && typeof a.agentDigest === 'string');
        const opened = await request('owner.open', { operationId: `r0-owner-${Date.now()}`, nonce: `r0-nonce-${Date.now()}` }, hello?.epoch);
        log('owner_open', { state: opened?.state, generation: opened?.generation, hasToken: typeof opened?.token === 'string' });
        result.owner = { state: opened?.state, generation: opened?.generation, hasToken: typeof opened?.token === 'string' };
        result.checks.ownerOpen = typeof opened?.token === 'string' && Number.isInteger(opened?.generation);
        const released = await request('owner.release', { token: opened.token }, hello?.epoch);
        log('owner_release', { released: released?.released });
        const closed = await request('owner.close', { token: opened.token }, hello?.epoch);
        log('owner_close', { state: closed?.state, ownerRef: closed?.ownerRef, generation: closed?.generation });
        result.owner.release = released;
        result.owner.close = closed;
        result.checks.ownerClose = released?.released === true && closed?.state === 'closed' && typeof closed?.ownerRef === 'string';
        result.checks.untrustedOwnerRejected = await rejectsWith(() => request('listAgents', {}, hello?.epoch, { ownerRef: 'wrong-owner' }), 'FORBIDDEN');
        result.checks.staleEpochRejected = await rejectsWith(() => request('delegate', {}, 'stale-epoch'), 'STALE_EPOCH');
        result.checks.writeWithoutWorkspaceRejected = await rejectsWith(() => request('delegate', {
          operationId: '00000000-0000-4000-8000-000000000001', goal: 'r0 admission probe', mode: 'foreground',
          tasks: [{ agent: 'reviewer', task: 'read only probe', access: 'write' }],
        }, hello?.epoch), 'INVALID_REQUEST');
        result.checks.invalidDelegateRejected = await rejectsWith(() => request('delegate', {}, hello?.epoch), 'INVALID_REQUEST');
      } catch (error) {
        result.errors.push(String(error));
        log('error', { message: String(error) });
      }
      result.allPassed = Object.values(result.checks).every(Boolean);
      result.admissionNegativeChecks = {
        untrustedOwnerRejected: result.checks.untrustedOwnerRejected,
        staleEpochRejected: result.checks.staleEpochRejected,
        writeWithoutWorkspaceRejected: result.checks.writeWithoutWorkspaceRejected,
        invalidDelegateRejected: result.checks.invalidDelegateRejected,
      };
      if (resultFile) writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`);
      log('done', { allPassed: result.allPassed });
    })(), 300);
  });
}
