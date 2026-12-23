import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { PlanCoverageSpec } from '../plan/coverage.ts';
import type { PlanDelegationPort, PlanDelegateResult, PlanLeasePort } from '../plan/runner.ts';
import { createGateClient } from './gate.ts';

interface EventsApi {
  events?: {
    on(topic: string, handler: (payload: unknown) => void): (() => void) | void;
    emit(topic: string, payload: unknown): void;
  };
}

export interface PackedPlanPorts {
  readonly spec: PlanCoverageSpec;
  readonly delegation: PlanDelegationPort;
  readonly gate: PlanLeasePort;
  readonly root?: string;
}

const SUBAGENTS_PREFIX = 'jackice:subagents:v2:';
const READ_ONLY_TOOLS = new Set(['read', 'grep', 'find', 'ls']);

export function loadPlanSpec(file: string): PlanCoverageSpec {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<PlanCoverageSpec>;
  if (parsed.version !== 1 || typeof parsed.scopeDigest !== 'string' || !Number.isInteger(parsed.scopeRevision) || !Array.isArray(parsed.questions) || !Array.isArray(parsed.sources)) {
    throw new Error('INVALID_PLAN_SPEC: expected version 1, scopeDigest, scopeRevision, questions, sources');
  }
  return parsed as PlanCoverageSpec;
}

/** 通过公开事件协议请求 subagents facade；缺 peer 时失败而不是伪造结果。 */
function createSubagentsDelegation(pi: EventsApi, options: { agentId: string; timeoutMs: number }): PlanDelegationPort {
  const events = pi.events;
  const request = (method: string, params: Record<string, unknown>, epoch?: string): Promise<unknown> => {
    if (events === undefined) return Promise.reject(new Error('SUBAGENTS_UNAVAILABLE: no extension event bus'));
    return new Promise((resolve, reject) => {
      const callId = randomUUID();
      const timer = setTimeout(() => { off?.(); reject(new Error(`SUBAGENTS_TIMEOUT:${method}`)); }, options.timeoutMs);
      const off = events.on(`${SUBAGENTS_PREFIX}reply:${callId}`, (payload) => {
        clearTimeout(timer);
        off?.();
        const reply = payload as { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } } | null;
        if (reply?.ok === true) resolve(reply.result);
        else reject(new Error(reply?.error?.code ?? 'SUBAGENTS_ERROR'));
      });
      events.emit(`${SUBAGENTS_PREFIX}request`, { v: 2, callId, method, params, ...(epoch === undefined ? {} : { epoch }) });
    });
  };
  return {
    async delegate(input): Promise<PlanDelegateResult> {
      try {
        const hello = await request('hello', {}) as { epoch?: string; methods?: string[] };
        if (typeof hello.epoch !== 'string' || !hello.methods?.includes('spawn') || !hello.methods.includes('wait') || !hello.methods.includes('listAgents')) {
          return { status: 'failed', cleanup: 'unknown', summary: 'SUBAGENTS_PROTOCOL_UNAVAILABLE' };
        }
        if (options.agentId.length === 0) return { status: 'failed', cleanup: 'unknown', summary: 'PLAN_AGENT_NOT_CONFIGURED' };
        const agents = await request('listAgents', {}, hello.epoch) as Array<{ id?: string; tools?: string[] }>;
        const agent = agents.find((candidate) => candidate.id === options.agentId);
        if (agent === undefined) return { status: 'failed', cleanup: 'unknown', summary: `PLAN_AGENT_NOT_FOUND:${options.agentId}` };
        if ((agent.tools ?? []).some((tool) => !READ_ONLY_TOOLS.has(tool))) return { status: 'failed', cleanup: 'unknown', summary: `PLAN_AGENT_NOT_READ_ONLY:${options.agentId}` };
        const prompt = [
          `Plan investigation: ${input.goal}`,
          `Root: ${input.root}`,
          `Inputs: ${input.inputs.map((item) => item.path).join(', ') || '(none)'}`,
          `Questions:\n${input.questions.map((question, index) => `${index + 1}. ${question}`).join('\n') || '(none)'}`,
          'Read-only investigation. Return a concise summary with evidence; do not edit files.',
        ].join('\n\n');
        const spawned = await request('spawn', { agent: options.agentId, task: prompt, mode: 'background' }, hello.epoch) as { runId?: string; attemptId?: string; state?: string; cleanup?: string; output?: string };
        let final = spawned;
        if (typeof spawned.runId === 'string' && typeof spawned.attemptId === 'string' && spawned.state !== 'succeeded' && spawned.state !== 'failed' && spawned.state !== 'cancelled' && spawned.state !== 'interrupted') {
          final = await request('wait', { runId: spawned.runId, attemptId: spawned.attemptId }, hello.epoch) as typeof spawned;
        }
        return {
          status: final.state === 'succeeded' ? 'succeeded' : final.state === 'failed' ? 'failed' : 'unknown',
          cleanup: final.cleanup === 'confirmed' ? 'confirmed' : 'unknown',
          ...(typeof final.output === 'string' ? { summary: final.output } : {}),
        };
      } catch (error) {
        return { status: 'failed', cleanup: 'unknown', summary: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** 可选 command Plan 端口：必须有显式 spec 文件；Gate/subagents 缺失时 fail-closed。 */
export function createPackedPlanPorts(pi: EventsApi, input: { specPath?: string; agentId?: string; timeoutMs?: number }): PackedPlanPorts | undefined {
  if (input.specPath === undefined || input.specPath.length === 0 || !existsSync(input.specPath)) return undefined;
  const spec = loadPlanSpec(input.specPath);
  const gateClient = (() => {
    try { return createGateClient(pi as never, { timeoutMs: input.timeoutMs ?? 5_000 }); } catch { return undefined; }
  })();
  const gate: PlanLeasePort = {
    async tryAcquire(request) {
      if (gateClient === undefined) return { granted: false, reason: 'corrupt' };
      try {
        const granted = await gateClient.tryAcquire(request);
        return granted.granted
          ? { granted: true, leaseId: granted.leaseId, token: granted.token, ...(Number.isInteger(granted.record?.generation) ? { record: { generation: granted.record.generation } } : {}) }
          : { granted: false, reason: granted.reason };
      } catch {
        // 丢 grant ACK：查询同一 owner/request 的持久 active lease；不重新签发 token。
        try {
          const query = await gateClient.query();
          const lease = query.leases.find((entry) => entry.state === 'active' && entry.ownerRef === request.ownerRef && entry.requestId === request.requestId);
          if (lease !== undefined) return { granted: true, leaseId: lease.leaseId, recovered: true, ...(Number.isInteger(lease.generation) ? { record: { generation: lease.generation } } : {}) };
        } catch { /* fall through corrupt */ }
        return { granted: false, reason: 'corrupt' };
      }
    },
    async release(request) {
      if (gateClient === undefined) return false;
      try {
        if (request.token === undefined) return false;
        return await gateClient.release({ leaseId: request.leaseId, token: request.token });
      } catch { return false; }
    },
    ...(gateClient === undefined ? {} : { async recoverRelease(request: { leaseId: string; requestId: string }) { return gateClient.recoverRelease(request); } }),
  };
  return {
    spec,
    delegation: createSubagentsDelegation(pi, { agentId: input.agentId ?? process.env.PI_WORKFLOW_PLAN_AGENT ?? '', timeoutMs: input.timeoutMs ?? 5_000 }),
    gate,
  };
}
