import { randomUUID } from 'node:crypto';

export interface HostRuntimeOwner {
  readonly token: string;
  readonly generation: number;
}

export interface HostRuntimeWorkspace {
  readonly ref: { readonly workspaceId: string; readonly generation: number };
  readonly root: string;
}

export interface HostRuntimeWorkspaceClaim {
  readonly claimRef: string;
  readonly token: string;
  readonly receiptRef?: string;
  readonly receiptDigest?: string;
  readonly canonicalRoot?: string;
}

export interface HostRuntimeCloseReceipt {
  readonly state: 'closed' | 'unknown';
  readonly workspaceId?: string;
  readonly ownerRef?: string;
  readonly generation?: number;
}

export interface HostRuntimePorts {
  openOwner(input: { ownerRef: string; operationId: string; nonce: string }): Promise<HostRuntimeOwner>;
  closeOwner(input: { ownerRef: string; token: string }): Promise<HostRuntimeCloseReceipt>;
  releaseOwner?(input: { ownerRef: string; token: string }): Promise<{ state: 'released' | 'unknown' }>;
  openWorkspace(input: { ownerRef: string; operationId: string; baseOid: string }): Promise<HostRuntimeWorkspace>;
  inspectWorkspace(input: { ref: HostRuntimeWorkspace['ref'] }): Promise<{ state: string; root?: string; claims: readonly { claimRef: string; access: string; state: string }[] }>;
  acquireWorkspaceClaim(input: { ownerRef: string; operationId: string; ref: HostRuntimeWorkspace['ref']; access: 'read' | 'write'; subjectRef?: string }): Promise<HostRuntimeWorkspaceClaim>;
  releaseWorkspaceClaim(input: { operationId: string; ref: HostRuntimeWorkspace['ref']; claimToken: string }): Promise<void>;
  recoverWorkspaceClaim(input: { operationId: string; ref: HostRuntimeWorkspace['ref']; claimRef: string; cleanupConfirmed: boolean }): Promise<void>;
  closeWorkspace(input: { operationId: string; ref: HostRuntimeWorkspace['ref'] }): Promise<HostRuntimeCloseReceipt>;
}

interface EventsApi {
  events?: {
    on(topic: string, handler: (payload: unknown) => void): (() => void) | void;
    emit(topic: string, payload: unknown): void;
  };
}

const PREFIX = 'jackice:subagents:v2:';

/** 通过 subagents 公开事件协议接入 owner/workspace；缺 peer 时失败而不是回退到无管理执行。 */
export function createSubagentsRuntimePorts(pi: EventsApi, options: { timeoutMs?: number } = {}): HostRuntimePorts {
  const events = pi.events;
  let epoch: string | undefined;
  const request = (method: string, params: Record<string, unknown>, useEpoch = true): Promise<unknown> => {
    if (events === undefined) return Promise.reject(new Error('SUBAGENTS_UNAVAILABLE: no extension event bus'));
    return new Promise((resolve, reject) => {
      const callId = randomUUID();
      const timeout = options.timeoutMs ?? 10_000;
      const timer = setTimeout(() => { off?.(); reject(new Error(`SUBAGENTS_TIMEOUT:${method}`)); }, timeout);
      const off = events.on(`${PREFIX}reply:${callId}`, (payload) => {
        clearTimeout(timer);
        off?.();
        const reply = payload as { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } } | null;
        if (reply?.ok === true) resolve(reply.result);
        else reject(new Error(reply?.error?.code ?? 'SUBAGENTS_ERROR'));
      });
      events.emit(`${PREFIX}request`, { v: 2, callId, method, params, ...(useEpoch && epoch !== undefined ? { epoch } : {}) });
    });
  };
  const ensureEpoch = async (): Promise<string> => {
    if (epoch !== undefined) return epoch;
    const hello = await request('hello', {}, false) as { epoch?: string; methods?: string[] };
    if (typeof hello.epoch !== 'string' || !hello.methods?.includes('owner.open') || !hello.methods.includes('workspace.open')) {
      throw new Error('SUBAGENTS_RUNTIME_PROTOCOL_UNAVAILABLE');
    }
    epoch = hello.epoch;
    return epoch;
  };
  return {
    async openOwner(input) {
      await ensureEpoch();
      const result = await request('owner.open', { operationId: input.operationId, nonce: input.nonce }) as { token?: string; generation?: number; state?: string };
      if (typeof result.token === 'string' && Number.isInteger(result.generation)) return { token: result.token, generation: result.generation as number };
      if (result.state === 'released') {
        const acquired = await request('owner.acquire', { operationId: input.operationId, nonce: input.nonce }) as { token?: string; generation?: number };
        if (typeof acquired.token === 'string' && Number.isInteger(acquired.generation)) return { token: acquired.token, generation: acquired.generation as number };
      }
      throw new Error('OWNER_OPEN_INVALID');
    },
    async releaseOwner(input) {
      await ensureEpoch();
      const released = await request('owner.release', { token: input.token }) as { released?: unknown };
      return released.released === true ? { state: 'released' } : { state: 'unknown' };
    },
    async closeOwner(input) {
      await ensureEpoch();
      const released = await request('owner.release', { token: input.token }) as { released?: unknown };
      if (released.released !== true) return { state: 'unknown' };
      const closed = await request('owner.close', { token: input.token }) as { state?: unknown; ownerRef?: unknown; generation?: unknown };
      if (closed.state !== 'closed' || typeof closed.ownerRef !== 'string' || !Number.isInteger(closed.generation)) return { state: 'unknown' };
      return { state: 'closed', ownerRef: closed.ownerRef, generation: closed.generation as number };
    },
    async openWorkspace(input) {
      await ensureEpoch();
      const result = await request('workspace.open', { operationId: input.operationId, baseOid: input.baseOid }) as { workspaceRef?: { workspaceId?: string; generation?: number }; root?: string };
      if (result.workspaceRef?.workspaceId === undefined || !Number.isInteger(result.workspaceRef.generation) || typeof result.root !== 'string') throw new Error('WORKSPACE_OPEN_INVALID');
      return { ref: { workspaceId: result.workspaceRef.workspaceId, generation: result.workspaceRef.generation as number }, root: result.root };
    },
    async inspectWorkspace(input) {
      await ensureEpoch();
      const result = await request('workspace.inspect', { workspaceId: input.ref.workspaceId, generation: input.ref.generation }) as { state?: string; root?: string; claims?: Array<{ claimRef?: string; access?: string; state?: string }> };
      if (typeof result.state !== 'string' || !Array.isArray(result.claims)) throw new Error('WORKSPACE_INSPECT_INVALID');
      return { state: result.state, ...(typeof result.root === 'string' ? { root: result.root } : {}), claims: result.claims.filter((claim) => typeof claim.claimRef === 'string' && typeof claim.access === 'string' && typeof claim.state === 'string') as never };
    },
    async acquireWorkspaceClaim(input) {
      await ensureEpoch();
      const result = await request('workspace.claim', { operationId: input.operationId, workspaceId: input.ref.workspaceId, generation: input.ref.generation, access: input.access, ...(input.subjectRef === undefined ? {} : { subjectRef: input.subjectRef }) }) as { claim?: { claimRef?: string }; token?: string; receipt?: { ref?: string; digest?: string; canonicalRoot?: string } };
      if (typeof result.token !== 'string' || typeof result.claim?.claimRef !== 'string') throw new Error('WORKSPACE_CLAIM_INVALID');
      return { claimRef: result.claim.claimRef, token: result.token, ...(typeof result.receipt?.ref === 'string' ? { receiptRef: result.receipt.ref } : {}), ...(typeof result.receipt?.digest === 'string' ? { receiptDigest: result.receipt.digest } : {}), ...(typeof result.receipt?.canonicalRoot === 'string' ? { canonicalRoot: result.receipt.canonicalRoot } : {}) };
    },
    async releaseWorkspaceClaim(input) {
      await ensureEpoch();
      const released = await request('workspace.releaseClaim', { operationId: input.operationId, workspaceId: input.ref.workspaceId, generation: input.ref.generation, claimToken: input.claimToken }) as { state?: unknown };
      if (released.state !== 'released') throw new Error('WORKSPACE_CLAIM_RELEASE_UNCONFIRMED');
    },
    async recoverWorkspaceClaim(input) {
      await ensureEpoch();
      const recovered = await request('workspace.recoverClaim', { operationId: input.operationId, workspaceId: input.ref.workspaceId, generation: input.ref.generation, claimRef: input.claimRef, cleanupConfirmed: input.cleanupConfirmed }) as { state?: unknown };
      if (recovered.state !== 'released') throw new Error('WORKSPACE_CLAIM_RECOVER_UNCONFIRMED');
    },
    async closeWorkspace(input) {
      await ensureEpoch();
      const closed = await request('workspace.close', { operationId: input.operationId, workspaceId: input.ref.workspaceId, generation: input.ref.generation, disposition: 'retain' }) as { state?: unknown; workspaceId?: unknown; generation?: unknown };
      if (closed.state !== 'closed' || typeof closed.workspaceId !== 'string' || !Number.isInteger(closed.generation)) return { state: 'unknown' };
      return { state: 'closed', workspaceId: closed.workspaceId, generation: closed.generation as number };
    },
  };
}
