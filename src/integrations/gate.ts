import { randomUUID } from 'node:crypto';

export const GATE_ACTIVITY_PREFIX = 'jackice:approval-gate:activity:v1:';
export const GATE_ACTIVITY_REQUEST = `${GATE_ACTIVITY_PREFIX}request`;
export const gateActivityReplyTopic = (id: string): string => `${GATE_ACTIVITY_PREFIX}reply:${id}`;

export interface GateExecution {
  readonly executionId: string;
  readonly source: 'user_bash' | 'tool_bash';
  readonly sessionId: string;
  readonly cwd: string;
  readonly state: 'pending' | 'running' | 'finished' | 'unknown';
  readonly cleanup: 'pending' | 'confirmed' | 'unknown';
  readonly generation: number;
}

export interface GateLease {
  readonly leaseId: string;
  readonly ownerRef: string;
  readonly requestId: string;
  readonly generation: number;
  readonly state: 'active' | 'released';
}

export interface GateQuery {
  readonly busy: boolean;
  readonly executions: readonly GateExecution[];
  readonly leases: readonly GateLease[];
}

export type GateGrant =
  | { readonly granted: true; readonly leaseId: string; readonly token: string; readonly record: GateLease }
  | { readonly granted: false; readonly reason: 'busy' | 'lease_active' | 'corrupt' };

export interface GateClient {
  hello(): Promise<{ version: number; methods: string[] }>;
  query(): Promise<GateQuery>;
  tryAcquire(input: { ownerRef: string; requestId: string }): Promise<GateGrant>;
  release(input: { leaseId: string; token: string }): Promise<boolean>;
  recoverRelease(input: { leaseId: string; requestId: string }): Promise<GateLease>;
}

export class GateClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'GateClientError';
    this.code = code;
  }
}

interface EventsApi {
  events?: {
    on(topic: string, handler: (payload: unknown) => void): (() => void) | void;
    emit(topic: string, payload: unknown): void;
  };
}

/** Workflow 侧只使用公开事件协议；Gate 不存在时明确失败，不静默绕过。 */
export function createGateClient(pi: EventsApi, options: { timeoutMs?: number } = {}): GateClient {
  const events = pi.events;
  if (events === undefined) throw new GateClientError('GATE_UNAVAILABLE', 'host does not expose extension events');
  const timeoutMs = options.timeoutMs ?? 5000;
  const request = (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    const id = randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => {
      off?.();
      reject(new GateClientError('GATE_TIMEOUT', `gate did not answer ${method} within ${timeoutMs}ms`));
    }, timeoutMs);
    const off = events.on(gateActivityReplyTopic(id), (payload) => {
      clearTimeout(timer);
      off?.();
      const reply = payload as { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } } | null;
      if (reply?.ok === true) resolve(reply.result);
      else reject(new GateClientError(reply?.error?.code ?? 'GATE_ERROR', reply?.error?.message ?? 'gate request failed'));
    });
    events.emit(GATE_ACTIVITY_REQUEST, { v: 1, id, method, params });
    return promise;
  };

  return {
    async hello() {
      return await request('hello') as { version: number; methods: string[] };
    },
    async query() {
      return await request('query') as GateQuery;
    },
    async tryAcquire(input) {
      return await request('tryAcquire', input) as GateGrant;
    },
    async release(input) {
      const result = await request('release', input) as { released: boolean };
      return result.released;
    },
    async recoverRelease(input) {
      return await request('recoverRelease', input) as GateLease;
    },
  };
}
