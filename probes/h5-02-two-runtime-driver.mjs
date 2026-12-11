export default function twoRuntimeDriver(pi) {
  let seq = 0;
  const request = (method, params = {}, options = {}) => new Promise((resolve, reject) => {
    const id = options.id ?? `two-${++seq}`;
    const timer = setTimeout(() => { off?.(); reject(new Error(`timeout ${method}`)); }, 30000);
    const off = pi.events.on(`jackice:subagents:v2:reply:${id}`, (payload) => { clearTimeout(timer); off?.(); resolve(payload); });
    pi.events.emit('jackice:subagents:v2:request', { v: 2, callId: id, method, params, ...(options.epoch ? { epoch: options.epoch } : {}), ...(options.token ? { controllerToken: options.token } : {}) });
  });
  const fs = () => import('node:fs');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  pi.registerCommand('h5-ws-hold', { description: 'hold workspace read claim', async handler(args, ctx) {
    const [stateFile, releaseFile, doneFile] = args.trim().split(/\s+/);
    const { writeFileSync, existsSync } = await fs();
    const baseOid = (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ctx.cwd, encoding: 'utf8' }).trim();
    const hello = await request('hello'); const epoch = hello.result.epoch;
    const owner = await request('owner.open', { operationId: 'two-owner-a', nonce: 'a' }, { epoch });
    const opened = await request('workspace.open', { operationId: 'two-ws', baseOid }, { epoch, token: owner.result.token });
    const ws = opened.result.workspaceRef;
    const claim = await request('workspace.claim', { operationId: 'two-read-a', workspaceId: ws.workspaceId, generation: ws.generation, access: 'read', subjectRef: 'a' }, { epoch, token: owner.result.token });
    writeFileSync(stateFile, JSON.stringify({ workspace: ws, epoch, ownerToken: owner.result.token, claimToken: claim.result.token }));
    while (!existsSync(releaseFile)) await sleep(50);
    const released = await request('workspace.releaseClaim', { operationId: 'two-release-a', workspaceId: ws.workspaceId, generation: ws.generation, claimToken: claim.result.token }, { epoch, token: owner.result.token });
    writeFileSync(doneFile, JSON.stringify({ released: released.ok === true }));
  } });
  pi.registerCommand('h5-ws-peer', { description: 'peer runtime claim checks', async handler(args, ctx) {
    const [stateFile, readyFile, releaseFile, resultFile, holdDoneFile] = args.trim().split(/\s+/);
    const { readFileSync, writeFileSync, existsSync } = await fs();
    const state = JSON.parse(readFileSync(stateFile, 'utf8')); const ws = state.workspace;
    const hello = await request('hello'); const epoch = hello.result.epoch;
    const owner = await request('owner.open', { operationId: 'two-owner-b', nonce: 'b' }, { epoch });
    const token = owner.result.token;
    const claim = (op, access) => request('workspace.claim', { operationId: op, workspaceId: ws.workspaceId, generation: ws.generation, access, subjectRef: 'b' }, { epoch, token });
    const release = (op, claimToken) => request('workspace.releaseClaim', { operationId: op, workspaceId: ws.workspaceId, generation: ws.generation, claimToken }, { epoch, token });
    const read = await claim('two-read-b', 'read');
    const writeWhileRead = await claim('two-write-b1', 'write');
    await release('two-release-b1', read.result.token);
    const writeWhilePeerRead = await claim('two-write-b2', 'write');
    writeFileSync(readyFile, JSON.stringify({ read: read.ok === true, writeWhileRead: writeWhileRead.ok === false, writeWhilePeerRead: writeWhilePeerRead.ok === false }));
    while (!existsSync(releaseFile)) await sleep(50);
    while (holdDoneFile !== undefined && !existsSync(holdDoneFile)) await sleep(50);
    const writeAfter = await claim('two-write-b3', 'write');
    if (writeAfter.ok === true) await release('two-release-b3', writeAfter.result.token);
    writeFileSync(resultFile, JSON.stringify({ read: read.ok === true, writeWhileRead: writeWhileRead.ok === false, writeWhilePeerRead: writeWhilePeerRead.ok === false, writeAfterPeerRelease: writeAfter.ok === true, writeAfterError: writeAfter.error }));
  } });
}
