export default function h3GateDriver(pi) {
  const { writeFileSync, readFileSync } = process.getBuiltinModule('node:fs');
  const state = process.env.H3_GATE_STATE ?? '';
  pi.registerCommand('h3-hold', { description: 'hold Gate lease', async handler(_args, ctx) {
    const { createGateClient } = await import(`${process.env.H3_WORKFLOW_REPO}/src/integrations/gate.ts`);
    const gate = createGateClient(pi);
    const grant = await gate.tryAcquire({ ownerRef: ctx.sessionManager.getSessionId(), requestId: 'a22-pending-bash' });
    if (!grant.granted) throw new Error(`A22_HOLD_${grant.reason}`);
    writeFileSync(state, JSON.stringify({ leaseId: grant.leaseId, token: grant.token }));
  } });
  pi.registerCommand('h3-release', { description: 'release Gate lease', async handler() {
    const { createGateClient } = await import(`${process.env.H3_WORKFLOW_REPO}/src/integrations/gate.ts`);
    const gate = createGateClient(pi);
    const record = JSON.parse(readFileSync(state, 'utf8'));
    await gate.release({ leaseId: record.leaseId, token: record.token });
  } });
}
