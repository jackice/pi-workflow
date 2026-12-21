// H3-01 packed managed-check driver: real Gate lease + Subagents workspace claim + spawn.
export default function h3ManagedCheck(pi) {
  const { appendFileSync } = process.getBuiltinModule('node:fs');
  const { execFileSync } = process.getBuiltinModule('node:child_process');
  const log = process.env.H3_LOG ?? '';
  const write = (event, data = {}) => { if (log) appendFileSync(log, `${JSON.stringify({ event, ...data })}\n`); };
  pi.registerCommand('h3-check', {
    description: 'H3 managed check probe',
    async handler(args, ctx) {
      const scenario = String(args ?? '').trim() || 'positive';
      const { pathToFileURL } = await import('node:url');
      const { readFileSync, writeFileSync } = await import('node:fs');
      const stateFile = process.env.H3_STATE ?? '';
      const root = process.env.H3_WORKFLOW_REPO;
      const { createGateClient } = await import(pathToFileURL(`${root}/src/integrations/gate.ts`).href);
      const { createSubagentsRuntimePorts } = await import(pathToFileURL(`${root}/src/integrations/runtime-ports.ts`).href);
      const { runManagedCheck, recoverManagedCheckLease } = await import(pathToFileURL(`${root}/src/execution/managed-check.ts`).href);
      const gate = createGateClient(pi);
      const runtime = createSubagentsRuntimePorts(pi);
      if (scenario === 'crash') {
        const ownerRef0 = ctx.sessionManager.getSessionId();
        const owner0 = await runtime.openOwner({ ownerRef: ownerRef0, operationId: `h3-owner-crash`, nonce: `n-crash` });
        const base0 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ctx.cwd, encoding: 'utf8' }).trim();
        const workspace0 = await runtime.openWorkspace({ ownerRef: ownerRef0, operationId: `h3-ws-crash`, baseOid: base0 });
        const claim0 = await runtime.acquireWorkspaceClaim({ ownerRef: ownerRef0, operationId: `h3-claim-crash`, ref: workspace0.ref, access: 'write' });
        const grant = await gate.tryAcquire({ ownerRef: ownerRef0, requestId: 'crash-check' });
        if (!grant.granted) throw new Error(`GATE_${grant.reason}`);
        writeFileSync(stateFile, JSON.stringify({ ownerRef: ownerRef0, requestId: 'crash-check', leaseId: grant.leaseId, workspaceRef: workspace0.ref, token: owner0.token }));
        process.kill(process.pid, 'SIGKILL');
        return;
      }
      if (scenario === 'recover') {
        const state = JSON.parse(readFileSync(stateFile, 'utf8'));
        const recovered = await recoverManagedCheckLease({ gate, ownerRef: state.ownerRef, requestId: state.requestId, cleanupConfirmed: true });
        const viewed = await runtime.inspectWorkspace({ ref: state.workspaceRef });
        write('result', { scenario, recovered, gateBusy: (await gate.query()).busy, activeClaims: viewed.claims.filter((claim) => claim.state === 'active').length });
        return;
      }
      const ownerRef = ctx.sessionManager.getSessionId();
      const owner = await runtime.openOwner({ ownerRef, operationId: `h3-owner-${scenario}`, nonce: `n-${scenario}` });
      const baseOid = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ctx.cwd, encoding: 'utf8' }).trim();
      const workspace = await runtime.openWorkspace({ ownerRef, operationId: `h3-ws-${scenario}`, baseOid });
      const definition = { id: 'h3-check', argv: ['node', '-e', "require('fs').writeFileSync('h3-marker','x')"], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: [], regression: { id: 'h3', expectedFailure: 'H3', testInputs: ['a.txt'] } };
      let spawned = false;
      let blocked = undefined;
      if (scenario === 'negative') {
        const pre = await gate.tryAcquire({ ownerRef: 'other-owner', requestId: `pre-${scenario}` });
        if (!pre.granted) throw new Error('PRE_LEASE_NOT_GRANTED');
        try {
          await runManagedCheck({
            definition, root: workspace.root,
            lease: { async acquire() { const grant = await gate.tryAcquire({ ownerRef, requestId: `check-${scenario}` }); if (!grant.granted) throw new Error(`GATE_${grant.reason}`); return { leaseId: grant.leaseId, token: grant.token }; }, async release(input) { return await gate.release(input); } },
            claim: { async acquire() { return await runtime.acquireWorkspaceClaim({ ownerRef, operationId: `h3-claim-${scenario}`, ref: workspace.ref, access: 'write' }); }, async release(input) { await runtime.releaseWorkspaceClaim({ operationId: `h3-claim-release-${scenario}`, ref: workspace.ref, claimToken: input.token }); } },
            spawn: async () => { spawned = true; throw new Error('SHOULD_NOT_SPAWN'); },
          });
        } catch (error) { blocked = error instanceof Error ? error.message : String(error); }
        await gate.release({ leaseId: pre.leaseId, token: pre.token });
      } else {
        await runManagedCheck({
          definition, root: workspace.root,
          lease: { async acquire() { const grant = await gate.tryAcquire({ ownerRef, requestId: `check-${scenario}` }); if (!grant.granted) throw new Error(`GATE_${grant.reason}`); return { leaseId: grant.leaseId, token: grant.token }; }, async release(input) { return await gate.release(input); } },
          claim: { async acquire() { return await runtime.acquireWorkspaceClaim({ ownerRef, operationId: `h3-claim-${scenario}`, ref: workspace.ref, access: 'write' }); }, async release(input) { await runtime.releaseWorkspaceClaim({ operationId: `h3-claim-release-${scenario}`, ref: workspace.ref, claimToken: input.token }); } },
          spawn: async () => { spawned = true; const { runCheck } = await import(pathToFileURL(`${root}/src/evidence/check-runner.ts`).href); return runCheck({ definition, root: workspace.root }); },
        });
      }
      const query = await gate.query();
      const viewed = await runtime.inspectWorkspace({ ref: workspace.ref });
      write('result', { scenario, spawned, blocked, gateBusy: query.busy, activeLeases: query.leases.filter((lease) => lease.state === 'active').length, activeClaims: viewed.claims.filter((claim) => claim.state === 'active').length, marker: (await import('node:fs')).existsSync(`${workspace.root}/h3-marker`) });
      await runtime.closeWorkspace({ operationId: `h3-close-${scenario}`, ref: workspace.ref });
      await runtime.closeOwner({ ownerRef, token: owner.token });
    },
  });
}
