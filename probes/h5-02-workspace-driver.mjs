export default function workspaceDriver(pi) {
  let seq = 0;
  const request = (method, params = {}, options = {}) => new Promise((resolve, reject) => {
    const id = options.id ?? `ws-${++seq}`;
    const timer = setTimeout(() => { off?.(); reject(new Error(`timeout ${method}`)); }, 20000);
    const off = pi.events.on(`jackice:subagents:v2:reply:${id}`, (payload) => { clearTimeout(timer); off?.(); resolve(payload); });
    pi.events.emit('jackice:subagents:v2:request', { v: 2, callId: id, method, params, ...(options.epoch ? { epoch: options.epoch } : {}), ...(options.token ? { controllerToken: options.token } : {}) });
  });
  pi.registerTool({
    name: 'h5_workspace_matrix',
    label: 'H5 workspace matrix',
    description: 'Test-only packed A06/A07/A08 workspace claims.',
    parameters: {},
    async execute(_id, _params, _signal, _update, ctx) {
      const { execFileSync } = await import('node:child_process');
      const { writeFileSync, readFileSync } = await import('node:fs');
      const baseOid = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ctx.cwd, encoding: 'utf8' }).trim();
      writeFileSync(`${ctx.cwd}/dirty.txt`, 'dirty-parent\n');
      const hello = await request('hello');
      const epoch = hello?.result?.epoch;
      const owner = await request('owner.open', { operationId: 'ws-owner', nonce: 'ws-nonce' }, { epoch });
      const token = owner?.result?.token;
      const open = (operationId) => request('workspace.open', { operationId, baseOid }, { epoch, token });
      const claim = (operationId, workspace, access, subjectRef) => request('workspace.claim', { operationId, workspaceId: workspace.workspaceId, generation: workspace.generation, access, subjectRef }, { epoch, token });
      const release = (operationId, workspace, claimToken) => request('workspace.releaseClaim', { operationId, workspaceId: workspace.workspaceId, generation: workspace.generation, claimToken }, { epoch, token });
      const close = (operationId, workspace, disposition = 'retain') => request('workspace.close', { operationId, workspaceId: workspace.workspaceId, generation: workspace.generation, disposition }, { epoch, token });
      const opened = await open('ws-open-1');
      const workspace = opened?.result?.workspaceRef;
      const read1 = await claim('ws-r1', workspace, 'read', 'r1');
      const read2 = await claim('ws-r2', workspace, 'read', 'r2');
      const writeBlocked = await claim('ws-w1', workspace, 'write', 'w1');
      await release('ws-rr1', workspace, read1?.result?.token);
      await release('ws-rr2', workspace, read2?.result?.token);
      const write1 = await claim('ws-w2', workspace, 'write', 'w1');
      const write2 = await claim('ws-w3', workspace, 'write', 'w2');
      const closeWithClaim = await close('ws-close-1', workspace, 'retain');
      await release('ws-wr1', workspace, write1?.result?.token);
      const closeRetain = await close('ws-close-2', workspace, 'retain');
      const opened2 = await open('ws-open-2');
      const removeClean = await close('ws-close-3', opened2?.result?.workspaceRef, 'remove_clean');
      const parentDirty = readFileSync(`${ctx.cwd}/dirty.txt`, 'utf8') === 'dirty-parent\n';
      const checks = {
        opened: opened?.ok === true && workspace?.workspaceId !== undefined,
        readRead: read1?.ok === true && read2?.ok === true,
        readBlocksWrite: writeBlocked?.ok === false,
        writeWriteBlocked: write1?.ok === true && write2?.ok === false,
        activeClaimBlocksClose: closeWithClaim?.ok === false,
        closeRetain: closeRetain?.ok === true,
        removeCleanRejected: removeClean?.ok === false,
        parentDirtyPreserved: parentDirty,
      };
      return { content: [{ type: 'text', text: JSON.stringify({ checks, errors: { writeBlocked: writeBlocked?.error, write2: write2?.error, closeWithClaim: closeWithClaim?.error, removeClean: removeClean?.error } }) }], details: { checks }, isError: !Object.values(checks).every(Boolean) };
    },
  });
}
