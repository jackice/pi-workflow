// H2-02 Gate broker: acquire/release a real quiescence lease from the packed Gate.
export default async function h2GateLeaseDriver(pi) {
  const { appendFileSync, existsSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.H2_LOG;
  const t0 = Number(process.env.H2_T0 ?? Date.now());
  const log = (event, data = {}) => {
    if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`);
  };
  const marker = process.env.H2_TOOL_MARKER ?? '';
  if (process.env.H2_PI_AI) {
    const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H2_PI_AI);
    const faux = fauxProvider({ provider: 'h2-faux', api: 'faux', models: [{ id: 'h2-1', reasoning: false }] });
    pi.registerProvider('h2-faux', {
      name: 'H2 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api,
      models: [{ id: 'h2-1', name: 'H2 Faux', reasoning: false }],
      streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
    });
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: `echo H2_TOOL > ${marker}` })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('H2_TOOL_DONE'),
      fauxAssistantMessage([fauxToolCall('bash', { command: `echo H2_TOOL > ${marker}` })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('H2_TOOL_DONE'),
    ]);
  }
  for (const event of ['tool_execution_start', 'tool_execution_end', 'tool_result', 'agent_settled']) {
    pi.on(event, (payload) => log(event, { toolName: payload?.toolName, isError: payload?.isError, text: Array.isArray(payload?.content) ? payload.content.map((item) => item?.text ?? '').join('').slice(0, 200) : undefined }));
  }
  const stateFile = process.env.H2_STATE_FILE;
  pi.registerCommand('h2-reload', { description: 'H2 reload probe', async handler(_args, ctx) { await ctx.reload(); } });
  pi.on('session_shutdown', (payload) => log('session_shutdown', { reason: payload?.reason }));
  let call = 0;
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const id = `h2-gate-${++call}`;
    const topic = `jackice:approval-gate:activity:v1:reply:${id}`;
    const timer = setTimeout(() => { off?.(); reject(new Error(`timeout ${method}`)); }, 5000);
    const off = pi.events.on(topic, (payload) => {
      clearTimeout(timer);
      off?.();
      if (payload?.ok === true) resolve(payload.result);
      else reject(new Error(payload?.error?.message ?? `${method} failed`));
    });
    pi.events.emit('jackice:approval-gate:activity:v1:request', { v: 1, id, method, params });
  });
  pi.on('session_start', () => {
    setTimeout(() => void (async () => {
      try {
        if (stateFile !== undefined && existsSync(stateFile)) {
          const query = await request('query');
          log('reload_lease_visible', { query });
          return;
        }
        const hello = await request('hello');
        const grant = await request('tryAcquire', { ownerRef: 'h2-probe', requestId: 'h2-request' });
        if (stateFile !== undefined) writeFileSync(stateFile, 'granted\n');
        log('lease_granted', { hello, grant: { granted: grant?.granted, leaseId: grant?.leaseId, record: grant?.record } });
        if (process.env.H2_SCENARIO === 'reload') return;
        if (process.env.H2_SCENARIO === 'stale') {
          const released = await request('release', { leaseId: grant.leaseId, token: grant.token });
          let oldTokenAfterReleaseRejected = false;
          try { await request('release', { leaseId: grant.leaseId, token: grant.token }); } catch { oldTokenAfterReleaseRejected = true; }
          const second = await request('tryAcquire', { ownerRef: 'h2-probe', requestId: 'h2-request-2' });
          let wrongTokenRejected = false;
          try { await request('release', { leaseId: second.leaseId, token: grant.token }); } catch { wrongTokenRejected = true; }
          const recovered = await request('recoverRelease', { leaseId: second.leaseId, requestId: 'h2-request-2' });
          let oldRecoveredTokenRejected = false;
          try { await request('release', { leaseId: second.leaseId, token: second.token }); } catch { oldRecoveredTokenRejected = true; }
          const after = await request('query');
          log('stale_completed', { released, secondGranted: second?.granted, recovered, after, oldTokenAfterReleaseRejected, wrongTokenRejected, oldRecoveredTokenRejected });
          return;
        }
        if (process.env.H2_SCENARIO === 'recover') {
          const before = await request('query');
          const recovered = await request('recoverRelease', { leaseId: grant.leaseId, requestId: 'h2-request' });
          const after = await request('query');
          log('recover_completed', { before, recovered, after });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const query = await request('query');
        const released = await request('release', { leaseId: grant.leaseId, token: grant.token });
        log('lease_released', { query, released });
      } catch (error) {
        log('gate_error', { message: String(error) });
      }
    })(), 300);
  });
}
