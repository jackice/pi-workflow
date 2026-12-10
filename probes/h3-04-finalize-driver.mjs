export default function h3FinalizeDriver(pi) {
  const { appendFileSync } = process.getBuiltinModule('node:fs');
  const { execFileSync } = process.getBuiltinModule('node:child_process');
  const log = process.env.H3_LOG ?? '';
  const write = (event, data = {}) => { if (log) appendFileSync(log, `${JSON.stringify({ event, ...data })}\n`); };
  pi.registerCommand('h3-finalize', { description: 'H3-04 finalize probe', async handler(_args, ctx) {
    const { pathToFileURL } = await import('node:url');
    const root = process.env.H3_WORKFLOW_REPO;
    const { createSubagentsRuntimePorts } = await import(pathToFileURL(`${root}/src/integrations/runtime-ports.ts`).href);
    const { finalizeManaged } = await import(pathToFileURL(`${root}/src/execution/finalize.ts`).href);
    const runtime = createSubagentsRuntimePorts(pi);
    const ownerRef = ctx.sessionManager.getSessionId();
    const owner = await runtime.openOwner({ ownerRef, operationId: 'h3-final-owner', nonce: 'n-final' });
    const baseOid = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ctx.cwd, encoding: 'utf8' }).trim();
    const workspace = await runtime.openWorkspace({ ownerRef, operationId: 'h3-final-ws', baseOid });
    let retains = 0; let owners = 0;
    const report = { runId: 'h3-final', workspace: { ...workspace.ref, root: workspace.root, baseOid, headOid: baseOid }, tasks: ['task-a'], checksDigest: 'c'.repeat(64), reviewDigest: 'd'.repeat(64), snapshot: { ref: 'snap', digest: 'e'.repeat(64) }, changedPaths: ['calc.js'], retained: true };
    const ports = {
      async retainWorkspace(input) { retains += 1; await runtime.closeWorkspace({ operationId: 'h3-final-close', ref: input }); return { state: 'closed' }; },
      async closeOwner() { owners += 1; await runtime.closeOwner({ ownerRef, token: owner.token }); },
    };
    const first = await finalizeManaged({ runDir: ctx.cwd, report, ports });
    const second = await finalizeManaged({ runDir: ctx.cwd, report, ports });
    let closed = false;
    try { const viewed = await runtime.inspectWorkspace({ ref: workspace.ref }); closed = viewed.state === 'closed'; } catch { closed = true; }
    // cancel recovery: a canceled run never calls finalizeManaged; owner/workspace can still be released.
    const cancelOwner = await runtime.openOwner({ ownerRef, operationId: 'h3-cancel-owner', nonce: 'n-cancel' });
    const cancelWorkspace = await runtime.openWorkspace({ ownerRef, operationId: 'h3-cancel-ws', baseOid });
    await runtime.closeWorkspace({ operationId: 'h3-cancel-close', ref: cancelWorkspace.ref });
    await runtime.closeOwner({ ownerRef, token: cancelOwner.token });
    write('result', { retained: first.retained, replay: second.retained, retains, owners, closed, cancelReleased: true });
  } });
}
