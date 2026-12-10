// H2-02 Workflow holder reload probe: reload while command Plan holds Gate lease.
export default function h2HolderReload(pi) {
  const { appendFileSync, existsSync, readFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.H2_RELOAD_LOG;
  let starts = 0;
  const log = (event, data = {}) => {
    if (logFile) appendFileSync(logFile, `${JSON.stringify({ event, ...data, at: Date.now() })}\n`);
  };
  pi.registerCommand('h2-reload', { description: 'H2 holder reload', async handler(_args, ctx) { log('reload_start'); await ctx.reload(); } });
  pi.on('session_start', (_event, ctx) => {
    starts += 1;
    log('session_start', { starts });
    if (process.env.H2_AUTO_RELOAD !== '1') return;
    const stateFile = process.env.H2_RELOAD_STATE ?? '';
    const activityFile = process.env.H2_ACTIVITY_FILE ?? '';
    if (stateFile.length === 0 || activityFile.length === 0 || existsSync(stateFile)) return;
    const timer = setInterval(() => void (async () => {
      try {
        if (!existsSync(activityFile)) return;
        const activity = JSON.parse(readFileSync(activityFile, 'utf8'));
        if (!Array.isArray(activity.leases) || !activity.leases.some((lease) => lease.state === 'active')) return;
        clearInterval(timer);
        writeFileSync(stateFile, 'reloading\n');
        log('auto_reload_start');
        await ctx.reload();
      } catch (error) {
        log('auto_reload_error', { message: String(error) });
      }
    })(), 25);
  });
  pi.on('session_shutdown', (payload) => log('session_shutdown', { reason: payload?.reason }));
}
