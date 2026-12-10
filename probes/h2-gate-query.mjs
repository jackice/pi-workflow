// H2-02: query Gate after the Workflow holder is gone.
export default function h2GateQuery(pi) {
  const { appendFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.H2_QUERY_LOG;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ event, ...data, at: Date.now() })}\n`); };
  const request = (id, method, params = {}) => new Promise((resolve, reject) => {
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
      try { log('gate_query', { query: await request('h2-query-1', 'query') }); }
      catch (error) { log('gate_query_error', { message: String(error) }); }
    })(), 300);
  });
}
