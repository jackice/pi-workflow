import { createHash } from 'node:crypto';
import { canonicalJson } from './digest.ts';

export interface RuntimeSkillManifestEntry {
  readonly id: string;
  readonly source: 'global' | 'project';
  readonly digest: string;
  readonly optional: boolean;
}

export interface RuntimeAgentBinding {
  readonly agentId: string;
  readonly source: string;
  readonly agentDigest: string;
  readonly model: string | null;
  readonly thinking: string | null;
  readonly effectiveToolCapabilities: { readonly tools: readonly string[]; readonly write: boolean };
  readonly requiredSkillManifest: readonly RuntimeSkillManifestEntry[];
  readonly allowedOptionalSkillManifest: readonly RuntimeSkillManifestEntry[];
  readonly resourceManifestDigest: string;
}

export interface RuntimeDelegateTask {
  readonly agent: string;
  readonly task: string;
  readonly name?: string;
  readonly access: 'read' | 'write';
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  readonly inputs?: readonly { readonly id: string; readonly digest: string }[];
  readonly expectedAgentDigest?: string;
}

export interface RuntimeDelegateRequest {
  readonly operationId: string;
  readonly goal: string;
  readonly mode: 'foreground' | 'background';
  readonly workspace?: { readonly workspaceId: string; readonly generation: number };
  readonly tasks: readonly RuntimeDelegateTask[];
}

export interface RuntimeReceipt {
  readonly operationId: string;
  readonly delegationId: string;
  readonly requestDigest: string;
  readonly members: readonly { readonly index: number; readonly ref: { readonly runId: string; readonly attemptId: string } }[];
}

export type RuntimeOperationStatus =
  | { readonly state: 'found'; readonly receipt: RuntimeReceipt }
  | { readonly state: 'proven_absent' }
  | { readonly state: 'unknown'; readonly reason?: string };

export interface RuntimeReply {
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}

export interface RuntimeTransport {
  request(method: string, params: Record<string, unknown>, options?: { readonly ownerRef?: string; readonly controllerToken?: string }): Promise<RuntimeReply>;
}

export class RuntimeContractError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RuntimeContractError';
    this.code = code;
  }
}

const SHA256 = /^[0-9a-f]{64}$/u;

function record(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RuntimeContractError('INVALID_RESPONSE', `${what} must be an object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new RuntimeContractError('INVALID_RESPONSE', `${what} must be a non-empty string`);
  return value;
}

function manifest(value: unknown, what: string): RuntimeSkillManifestEntry[] {
  if (!Array.isArray(value)) throw new RuntimeContractError('INVALID_RESPONSE', `${what} must be an array`);
  return value.map((item, index) => {
    const entry = record(item, `${what}[${index}]`);
    if (entry.source !== 'global' && entry.source !== 'project') throw new RuntimeContractError('INVALID_RESPONSE', `${what}[${index}].source is invalid`);
    if (typeof entry.optional !== 'boolean') throw new RuntimeContractError('INVALID_RESPONSE', `${what}[${index}].optional is invalid`);
    const digest = text(entry.digest, `${what}[${index}].digest`);
    if (!SHA256.test(digest)) throw new RuntimeContractError('INVALID_RESPONSE', `${what}[${index}].digest is invalid`);
    return { id: text(entry.id, `${what}[${index}].id`), source: entry.source, digest, optional: entry.optional };
  });
}

export function parseAgentBinding(value: unknown): RuntimeAgentBinding {
  const binding = record(value, 'AgentBinding');
  const capabilities = record(binding.effectiveToolCapabilities, 'AgentBinding.effectiveToolCapabilities');
  if (!Array.isArray(capabilities.tools) || capabilities.tools.some((tool) => typeof tool !== 'string')) throw new RuntimeContractError('INVALID_RESPONSE', 'AgentBinding.effectiveToolCapabilities.tools is invalid');
  if (typeof capabilities.write !== 'boolean') throw new RuntimeContractError('INVALID_RESPONSE', 'AgentBinding.effectiveToolCapabilities.write is invalid');
  const digest = text(binding.agentDigest, 'AgentBinding.agentDigest');
  const resourceManifestDigest = text(binding.resourceManifestDigest, 'AgentBinding.resourceManifestDigest');
  if (!SHA256.test(digest) || !SHA256.test(resourceManifestDigest)) throw new RuntimeContractError('INVALID_RESPONSE', 'AgentBinding digest is invalid');
  const required = manifest(binding.requiredSkillManifest, 'AgentBinding.requiredSkillManifest');
  const optional = manifest(binding.allowedOptionalSkillManifest, 'AgentBinding.allowedOptionalSkillManifest');
  if (required.some((entry) => entry.optional) || optional.some((entry) => !entry.optional)) throw new RuntimeContractError('INVALID_RESPONSE', 'AgentBinding skill manifest optional flags mixed');
  return {
    agentId: text(binding.agentId, 'AgentBinding.agentId'),
    source: text(binding.source, 'AgentBinding.source'),
    agentDigest: digest,
    model: binding.model === null ? null : text(binding.model, 'AgentBinding.model'),
    thinking: binding.thinking === null ? null : text(binding.thinking, 'AgentBinding.thinking'),
    effectiveToolCapabilities: { tools: capabilities.tools as string[], write: capabilities.write },
    requiredSkillManifest: required,
    allowedOptionalSkillManifest: optional,
    resourceManifestDigest,
  };
}

function parseReceipt(value: unknown, expectedOperationId?: string, expectedMembers?: number): RuntimeReceipt {
  const receipt = record(value, 'Receipt');
  const operationId = text(receipt.operationId, 'Receipt.operationId');
  if (expectedOperationId !== undefined && operationId !== expectedOperationId) throw new RuntimeContractError('CONFLICT', `receipt operationId mismatch: ${operationId}`);
  if (!Array.isArray(receipt.members) || receipt.members.length === 0) throw new RuntimeContractError('INVALID_RESPONSE', 'Receipt.members is required');
  if (expectedMembers !== undefined && receipt.members.length !== expectedMembers) throw new RuntimeContractError('CONFLICT', `receipt member count mismatch: ${receipt.members.length} !== ${expectedMembers}`);
  const requestDigest = text(receipt.requestDigest, 'Receipt.requestDigest');
  if (!SHA256.test(requestDigest)) throw new RuntimeContractError('INVALID_RESPONSE', 'Receipt.requestDigest is invalid');
  return {
    operationId,
    delegationId: text(receipt.delegationId, 'Receipt.delegationId'),
    requestDigest,
    members: receipt.members.map((item, position) => {
      const member = record(item, `Receipt.members[${position}]`);
      if (member.index !== position) throw new RuntimeContractError('INVALID_RESPONSE', 'Receipt member index is not contiguous');
      const ref = record(member.ref, `Receipt.members[${position}].ref`);
      return { index: member.index, ref: { runId: text(ref.runId, 'runId'), attemptId: text(ref.attemptId, 'attemptId') } };
    }),
  };
}

export class WorkflowRuntimeClient {
  private readonly transport: RuntimeTransport;
  constructor(transport: RuntimeTransport) { this.transport = transport; }

  async hello(): Promise<{ epoch: string; methods: readonly string[]; capabilities: Readonly<Record<string, boolean>> }> {
    const reply = await this.transport.request('hello', {});
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'hello failed');
    const result = record(reply.result, 'hello');
    if (!Array.isArray(result.methods) || result.methods.some((method) => typeof method !== 'string')) throw new RuntimeContractError('INVALID_RESPONSE', 'hello.methods is invalid');
    return {
      epoch: text(result.epoch, 'hello.epoch'),
      methods: result.methods as string[],
      capabilities: record(result.capabilities, 'hello.capabilities') as Record<string, boolean>,
    };
  }

  async listAgents(id?: string): Promise<RuntimeAgentBinding[]> {
    const reply = await this.transport.request('listAgents', id === undefined ? {} : { id });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'listAgents failed');
    if (!Array.isArray(reply.result)) throw new RuntimeContractError('INVALID_RESPONSE', 'listAgents result must be an array');
    return reply.result.map(parseAgentBinding);
  }

  async delegate(request: RuntimeDelegateRequest): Promise<RuntimeReceipt> {
    if (request.tasks.length < 1 || request.tasks.length > 4) throw new RuntimeContractError('INVALID_REQUEST', 'delegate requires 1..4 tasks');
    if (request.tasks.filter((task) => task.access === 'write').length > 1) throw new RuntimeContractError('CONFLICT', 'delegate accepts at most one writer');
    if (request.tasks.some((task) => task.access === 'write') && request.workspace === undefined) throw new RuntimeContractError('INVALID_REQUEST', 'write delegation requires workspace');
    const reply = await this.transport.request('delegate', request as unknown as Record<string, unknown>);
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'delegate failed');
    const result = record(reply.result, 'delegate');
    return parseReceipt(result.receipt, request.operationId, request.tasks.length);
  }

  async workspaceOpen(input: { readonly operationId: string; readonly baseOid: string }): Promise<{ readonly workspaceRef: { readonly workspaceId: string; readonly generation: number }; readonly root: string; readonly created: boolean }> {
    const reply = await this.transport.request('workspace.open', { operationId: input.operationId, baseOid: input.baseOid });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'workspace.open failed');
    const result = record(reply.result, 'workspace.open');
    const ref = record(result.workspaceRef, 'workspace.open.workspaceRef');
    if (typeof ref.workspaceId !== 'string' || !Number.isInteger(ref.generation)) throw new RuntimeContractError('INVALID_RESPONSE', 'workspaceRef is invalid');
    return { workspaceRef: { workspaceId: ref.workspaceId, generation: ref.generation as number }, root: text(result.root, 'workspace.open.root'), created: result.created === true };
  }

  async workspaceClose(input: { readonly operationId: string; readonly ref: { readonly workspaceId: string; readonly generation: number }; readonly disposition: 'retain' | 'remove_clean' }): Promise<{ readonly workspaceId: string; readonly generation: number; readonly state: string }> {
    const reply = await this.transport.request('workspace.close', { operationId: input.operationId, workspaceId: input.ref.workspaceId, generation: input.ref.generation, disposition: input.disposition });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'workspace.close failed');
    const result = record(reply.result, 'workspace.close');
    if (typeof result.workspaceId !== 'string' || !Number.isInteger(result.generation)) throw new RuntimeContractError('INVALID_RESPONSE', 'workspace.close result is invalid');
    return { workspaceId: result.workspaceId, generation: result.generation as number, state: text(result.state, 'workspace.close.state') };
  }

  async wait(ref: { readonly runId: string; readonly attemptId: string }): Promise<unknown> {
    const reply = await this.transport.request('wait', { runId: ref.runId, attemptId: ref.attemptId });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'wait failed');
    return reply.result;
  }

  async cancel(ref: { readonly runId: string; readonly attemptId: string }, commandId: string): Promise<unknown> {
    const reply = await this.transport.request('cancel', { runId: ref.runId, attemptId: ref.attemptId, commandId });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'cancel failed');
    return reply.result;
  }

  async confirmCleanup(ref: { readonly runId: string; readonly attemptId: string }): Promise<unknown> {
    const reply = await this.transport.request('confirmCleanup', { runId: ref.runId, attemptId: ref.attemptId });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'confirmCleanup failed');
    return reply.result;
  }

  async getByOperation(operationId: string, ownerRef?: string): Promise<RuntimeOperationStatus> {
    const reply = await this.transport.request('getByOperation', { operationId, ...(ownerRef === undefined ? {} : { ownerRef }) });
    if (!reply.ok) throw new RuntimeContractError(reply.error?.code ?? 'UNAVAILABLE', reply.error?.message ?? 'getByOperation failed');
    const result = record(reply.result, 'getByOperation');
    if (result.state === 'found') return { state: 'found', receipt: parseReceipt(result.receipt, operationId) };
    if (result.state === 'proven_absent') return { state: 'proven_absent' };
    if (result.state === 'unknown') return { state: 'unknown', ...(typeof result.reason === 'string' ? { reason: result.reason } : {}) };
    throw new RuntimeContractError('INVALID_RESPONSE', `unknown operation state: ${String(result.state)}`);
  }
}

export function runtimeDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
