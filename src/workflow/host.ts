import { appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildRegistrySnapshot, type RegistrySnapshot, type SelectedWorkflow, type SelectionPolicy } from './registry.ts';
import { createHash, randomUUID } from 'node:crypto';
import { WorkflowEngine, legacyRunProblem, type AgentPort, type AgentResult, type G0Receipt, type GateLeasePort, type GoalSnapshot, type ManagedRun, type OperationLookupPort, type ReviewerPort, type ReviewerResult, type WorkspaceClosePort } from './engine.ts';
import { WorkflowRuntimeClient, RuntimeContractError, type RuntimeTransport } from './runtime.ts';
import { compileVariant, rolesUsedByStages, type ManagedDefinition, type Risk, type Target } from './schema.ts';
import { extractFileLikeTokens, resolveTarget, type TargetResolution } from './target.ts';
import { classifyToolCapability, PLAN_READ_ONLY_TOOLS } from './capabilities.ts';
import { captureGitBaseline, validateScope } from './scope.ts';
import { normalizeAllowedPattern, validateFormalWritePaths } from './workspace-baseline.ts';
import { buildContextSummary, projectRun, renderProjectionLines } from './projection.ts';
import { buildFlowV320, safeIconKey, type FlowV320 } from './ui/view-model.ts';
import { renderHeadless, renderHud, renderPendingHud, styleHudLines } from './ui/hud.ts';
import { renderHistory } from './ui/flow-view.ts';
import type { HistoryEntry } from './ui/view-model.ts';
import { WorkflowUiController, createOverlayComponent } from './ui/controller.ts';
import { flowProfile, titleOf, type IconProfile } from './ui/tokens.ts';
import { fromPiTheme, plainTheme } from '@jackice/pi-ui';

const READ_ONLY_TOOLS = new Set(['read', 'grep', 'find', 'glob', 'ls', 'web_search']);
const RESEARCH_TOOLS = new Set(['surf_read', 'surf_oracle_status', 'surf_oracle_result', 'surf_oracle_ask']);
const WORKFLOW_TOOLS = new Set(['workflow']);
const RESEARCH_READ_TOOL = 'research_read';
const SURF_ORACLE_ALLOWED_KEYS = new Set(['prompt', 'model', 'effort', 'follow']);

export interface V3HostContext {
  cwd: string;
  hasUI?: boolean;
  sessionManager?: { getSessionId?(): string; getLeafId?(): string | null; getBranch?(): unknown[]; getEntries?(): unknown[] };
  isProjectTrusted?: () => boolean;
  ui?: { notify?(message: string, type?: string): void; setStatus?(key: string, text: string | undefined): void; setWidget?(key: string, content: unknown, options?: { placement?: 'aboveEditor' | 'belowEditor' }): void; custom?<T>(factory: (tui: unknown, theme: unknown, keybindings: unknown, done: (result: T) => void) => any, options?: { overlay?: boolean; overlayOptions?: Record<string, unknown> }): Promise<T>; select?(title: string, options: string[]): Promise<string | undefined>; confirm?(title: string, message: string): Promise<boolean> };
  mode?: string;
  reload?(): Promise<void>;
}
export interface V3HostPi {
  on(event: string, handler: (event: any, ctx: V3HostContext) => unknown): unknown;
  registerCommand(name: string, options: { description: string; handler: (args: string, ctx: V3HostContext) => unknown }): void;
  registerTool(tool: { name: string; label: string; description: string; parameters: Record<string, unknown>; defaultActive?: boolean; defaultInactive?: boolean; execute: (id: string, params: Record<string, unknown>, signal: unknown, onUpdate: unknown, ctx: V3HostContext) => Promise<unknown> }): void;
  getActiveTools?(): string[];
  setActiveTools?(toolNames: string[]): Promise<void> | void;
  events?: { emit?(name: string, data: unknown): unknown; on?(name: string, handler: (data: unknown) => unknown): unknown };
  sendMessage?(message: { customType: string; content: string; display: boolean }, options?: { triggerTurn?: boolean }): void;
}
export interface PreauthorizedScope { readonly root: string; readonly allowedPaths: readonly string[]; readonly maxRisk?: Risk }
export type WorkflowMode = 'native' | 'auto' | 'pinned';
export interface V3HostDeps { agentDir: string; packageWorkflows?: string; mode?: WorkflowMode; pinnedId?: string; projectRoots?: readonly string[]; engine?: WorkflowEngine; reviewer?: ReviewerPort; agentPort?: AgentPort; roleRegistry?: readonly string[] | (() => Promise<readonly string[]>) | undefined; gateLease?: GateLeasePort; operationLookup?: OperationLookupPort; workspacePort?: { open(root: string, baseOid: string, operationId?: string): Promise<{ path: string; baseOid: string; workspaceRef: { workspaceId: string; generation: number } }>; close?: WorkspaceClosePort['close'] }; preauthorizedScopes?: readonly PreauthorizedScope[] }

function settings(agentDir: string): { projectRoots: string[]; mode?: WorkflowMode; pinnedId?: string; preauthorizedScopes: PreauthorizedScope[]; iconProfile?: IconProfile } {
  try {
    const raw = JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'settings.json'), 'utf8')) as Record<string, unknown>;
    const projectRoots = Array.isArray(raw.projectRoots) ? raw.projectRoots.filter((root): root is string => typeof root === 'string') : [];
    const mode = raw.mode === 'native' || raw.mode === 'auto' || raw.mode === 'pinned' ? raw.mode : undefined;
    const pinnedId = typeof raw.pinnedId === 'string' ? raw.pinnedId : typeof raw.pinnedWorkflowId === 'string' ? raw.pinnedWorkflowId : undefined;
    const uiRaw = raw.ui !== null && typeof raw.ui === 'object' && !Array.isArray(raw.ui) ? raw.ui as Record<string, unknown> : undefined;
    const iconProfileRaw = uiRaw?.iconProfile ?? raw.iconProfile;
    const iconProfile: IconProfile | undefined = iconProfileRaw === 'unicode' || iconProfileRaw === 'ascii' || iconProfileRaw === 'nerd' ? iconProfileRaw : undefined;
    const preauthorizedScopes = Array.isArray(raw.preauthorizedScopes) ? raw.preauthorizedScopes.flatMap((entry) => {
      if (entry === null || typeof entry !== 'object') return [];
      const value = entry as Record<string, unknown>;
      if (typeof value.root !== 'string' || !Array.isArray(value.allowedPaths) || value.allowedPaths.some((item) => typeof item !== 'string')) return [];
      const maxRisk: Risk | undefined = value.maxRisk === 'simple' || value.maxRisk === 'standard' || value.maxRisk === 'complex' ? value.maxRisk : undefined;
      return [{ root: value.root, allowedPaths: value.allowedPaths as string[], ...(maxRisk === undefined ? {} : { maxRisk }) }];
    }) : [];
    return { projectRoots, preauthorizedScopes, ...(mode === undefined ? {} : { mode }), ...(pinnedId === undefined ? {} : { pinnedId }), ...(iconProfile === undefined ? {} : { iconProfile }) };
  } catch { return { projectRoots: [], preauthorizedScopes: [] }; }
}
function canonical(value: string): string | undefined { try { return realpathSync(value); } catch { return undefined; } }
function normalizeProjectPath(root: string, raw: string): string | undefined {
  const cleaned = raw.trim().replace(/\\/gu, '/');
  if (cleaned.length === 0 || cleaned.includes('\0')) return undefined;
  const absolute = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(root, cleaned);
  const relative = path.relative(root, absolute);
  if (relative.length === 0 || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join('/');
}
function isPublicResearchUrl(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/u, '');
  if (host.length === 0 || host === '::' || host === '::1' || host === '0.0.0.0' || host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host.startsWith('::ffff:')) return false;
  if (host.includes(':') && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'))) return false;
  if (/^127\./u.test(host) || /^10\./u.test(host) || /^192\.168\./u.test(host) || /^169\.254\./u.test(host) || /^172\.(1[6-9]|2\d|3[01])\./u.test(host) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./u.test(host)) return false;
  return true;
}
function appendDebug(text: string): void { if (process.env.R4_WORKSPACE_DEBUG) { try { appendFileSync(process.env.R4_WORKSPACE_DEBUG, text); } catch { /* ignore */ } } }

function writeWorkspaceIntent(agentDir: string, intent: Record<string, unknown> & { operationId: string }): void {
  const dir = path.join(agentDir, 'workflows', 'v3', 'workspace-intents');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, `${intent.operationId}.json`), `${JSON.stringify(intent, null, 2)}\n`, { mode: 0o600 });
}

export function createEventTransport(pi: V3HostPi): RuntimeTransport | undefined {
  if (pi.events?.emit === undefined || pi.events?.on === undefined) return undefined;
  let epoch = '';
  const send = (method: string, params: Record<string, unknown>): Promise<any> => new Promise((resolve) => {
    const callId = randomUUID();
    const topic = `jackice:subagents:v2:reply:${callId}`;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: unknown;
    const cleanup = (): void => {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (typeof unsubscribe === 'function') (unsubscribe as () => void)();
      unsubscribe = undefined;
    };
    const finish = (reply: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      const value = reply as { v?: number; callId?: string; epoch?: string; ok?: boolean; result?: unknown; error?: { code?: string; message?: string } };
      if (typeof value.epoch === 'string' && value.epoch.length > 0) epoch = value.epoch;
      resolve({
        ok: value.ok === true,
        ...(value.result === undefined ? {} : { result: value.result }),
        ...(value.error === undefined ? {} : { error: { code: value.error.code ?? 'UNKNOWN', message: value.error.message ?? 'runtime error' } }),
      });
    };
    unsubscribe = pi.events!.on!(topic, (data: unknown) => finish(data));
    timer = setTimeout(() => finish({ ok: false, error: { code: 'UNAVAILABLE', message: `runtime timeout: ${method}` } }), 120000);
    timer.unref?.();
    const envelope = {
      v: 2, callId,
      ...(epoch === '' || method === 'hello' ? {} : { epoch }),
      method, params,
    };
    try { pi.events!.emit!(`jackice:subagents:v2:request`, envelope); } catch (error) { finish({ ok: false, error: { code: 'UNAVAILABLE', message: String(error) } }); }
  });
  return {
    async request(method, params) {
      if (method !== 'hello' && epoch === '') {
        const hello = await send('hello', {});
        if (!hello.ok) return hello;
      }
      return send(method, params);
    },
  };
}

function createGateLeasePort(pi: V3HostPi): GateLeasePort | undefined {
  if (pi.events?.emit === undefined || pi.events?.on === undefined) return undefined;
  const request = (method: string, params: Record<string, unknown>): Promise<any> => new Promise((resolve, reject) => {
    const id = randomUUID();
    let settled = false;
    const finish = (done: () => void) => { if (settled) return; settled = true; done(); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: unknown;
    const cleanup = (): void => {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (typeof unsubscribe === 'function') (unsubscribe as () => void)();
      unsubscribe = undefined;
    };
    const finishOnce = (done: () => void): void => { cleanup(); finish(done); };
    unsubscribe = pi.events!.on!(`jackice:approval-gate:activity:v1:reply:${id}`, (data: unknown) => {
      finishOnce(() => {
        const reply = data as { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } };
        if (reply.ok === true) resolve(reply.result);
        else reject(new Error(`${reply.error?.code ?? 'GATE_LEASE_ERROR'}: ${reply.error?.message ?? method}`));
      });
    });
    timer = setTimeout(() => finishOnce(() => reject(new Error('GATE_LEASE_TIMEOUT'))), 10000);
    timer.unref?.();
    try { pi.events!.emit!('jackice:approval-gate:activity:v1:request', { v: 1, id, method, params }); } catch (error) { finishOnce(() => reject(error instanceof Error ? error : new Error(String(error)))); }
  });
  return {
    async tryAcquire(input) {
      const result = await request('tryAcquire', { ownerRef: input.ownerRef, requestId: input.requestId }) as { granted?: boolean; leaseId?: string; token?: string; reason?: string };
      return { granted: result.granted === true, ...(result.leaseId === undefined ? {} : { leaseId: result.leaseId }), ...(result.token === undefined ? {} : { token: result.token }), ...(result.reason === undefined ? {} : { reason: result.reason }) };
    },
    async release(input) {
      const result = await request('release', { leaseId: input.leaseId, token: input.token }) as { released?: boolean };
      return { released: result.released === true };
    },
    async recoverRelease(input) {
      const result = await request('recoverRelease', { leaseId: input.leaseId, requestId: input.requestId }) as { state?: string };
      return { ...(result.state === undefined ? {} : { state: result.state }) };
    },
  };
}

function createRuntimeWorkspace(pi: V3HostPi): NonNullable<V3HostDeps['workspacePort']> | undefined {
  const transport = createEventTransport(pi);
  if (transport === undefined) return undefined;
  const client = new WorkflowRuntimeClient(transport);
  return {
    async open(_root, baseOid, operationId) {
      const opened = await client.workspaceOpen({ operationId: operationId ?? randomUUID(), baseOid });
      return { path: opened.root, baseOid, workspaceRef: opened.workspaceRef };
    },
    async close(input) {
      return client.workspaceClose({ operationId: input.operationId, ref: input.ref, disposition: input.disposition });
    },
  };
}

function createRuntimeOperationLookup(pi: V3HostPi): OperationLookupPort | undefined {
  const transport = createEventTransport(pi);
  if (transport === undefined) return undefined;
  const client = new WorkflowRuntimeClient(transport);
  return {
    async getByOperation(operationId, ownerRef) {
      const result = await client.getByOperation(operationId, ownerRef);
      if (result.state === 'found') {
        return {
          state: result.state,
          receipt: {
            members: result.receipt.members.map((entry) => ({ index: entry.index, ref: entry.ref })),
          },
        };
      }
      return { state: result.state, ...(result.state === 'unknown' && result.reason !== undefined ? { reason: result.reason } : {}) };
    },
    async cancel(ref, commandId) {
      const result = await client.cancel(ref, commandId);
      return result !== null && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : {};
    },
    async wait(ref) {
      const result = await client.wait(ref);
      return result !== null && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : {};
    },
    async confirmCleanup(ref) {
      const result = await client.confirmCleanup(ref);
      return result !== null && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : {};
    },
  };
}

const RUNTIME_ACTIVE_STATES = new Set(['queued', 'starting', 'running', 'cancelling']);
const RUNTIME_TERMINAL_STATES = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

export async function waitRuntimeTerminal(client: WorkflowRuntimeClient, ref: { readonly runId: string; readonly attemptId: string }, timeoutMs = 120000): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  for (let round = 0; round < 10000; round += 1) {
    const raw = await client.wait(ref);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new RuntimeContractError('INVALID_RESPONSE', 'wait result must be an object');
    const result = raw as Record<string, unknown>;
    const state = typeof result.state === 'string' ? result.state : '';
    if (RUNTIME_TERMINAL_STATES.has(state)) {
      if (result.runId !== ref.runId || result.attemptId !== ref.attemptId) {
        throw new RuntimeContractError('ATTEMPT_MISMATCH', `ATTEMPT_MISMATCH: terminal result identity mismatch: ${String(result.runId)}/${String(result.attemptId)}`);
      }
      return result;
    }
    if (!RUNTIME_ACTIVE_STATES.has(state)) throw new RuntimeContractError('INVALID_RESPONSE', `INVALID_RESPONSE: unexpected task state: ${state || 'missing'}`);
    if (Date.now() - startedAt > timeoutMs) throw new RuntimeContractError('TIMEOUT', `TIMEOUT: agent task timeout: ${ref.runId}/${ref.attemptId}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new RuntimeContractError('TIMEOUT', `TIMEOUT: agent task wait limit: ${ref.runId}/${ref.attemptId}`);
}

function createRuntimeAgentPort(pi: V3HostPi): AgentPort | undefined {
  const transport = createEventTransport(pi);
  if (transport === undefined) return undefined;
  const client = new WorkflowRuntimeClient(transport);
  return {
    requiresReceiptFields: true,
    async listRoles(): Promise<readonly string[]> {
      const agents = await client.listAgents();
      return agents.map((agent) => agent.agentId);
    },
    async listBindings(): Promise<readonly { readonly agentId: string; readonly agentDigest: string; readonly resourceManifestDigest?: string }[]> {
      const agents = await client.listAgents();
      return agents.map((agent) => ({ agentId: agent.agentId, agentDigest: agent.agentDigest, ...(agent.resourceManifestDigest === undefined ? {} : { resourceManifestDigest: agent.resourceManifestDigest }) }));
    },
    async run(input): Promise<AgentResult> {
      const agents = await client.listAgents(input.agent);
      const binding = agents[0];
      if (binding === undefined) throw new RuntimeContractError('NOT_FOUND', `agent role not available: ${input.agent}`);
      if (binding.agentId !== input.agent) throw new RuntimeContractError('CONFLICT', 'AGENT_BINDING_ROLE_MISMATCH: listAgents returned another role');
      if (input.expectedAgentDigest !== undefined && binding.agentDigest !== input.expectedAgentDigest) throw new RuntimeContractError('ROLE_DIGEST_DRIFT', `agent digest drifted for ${input.agent}`);
      if (input.agent === 'main') throw new RuntimeContractError('INVALID_REQUEST', 'main must not be delegated');
      const operationId = input.operationId ?? randomUUID();
      const redGreenCheckIds = Object.entries(input.run.checks).filter(([, check]) => check.phase === 'red-green').map(([id]) => id);
      const availableChecks = input.output.type === 'plan' ? redGreenCheckIds.join(', ') : Object.keys(input.run.checks).join(', ');
      const editRequirement = input.task.includes('implement green')
        ? '\nYou MUST modify only the implementation source files for the current task using edit/write so the named checks pass. Do NOT modify or add test files unless the current task explicitly requires test changes; keep existing tests unchanged when they already define the expected behavior. Do NOT implement behavior belonging to other plan tasks.'
        : input.task.includes('write failing test')
          ? '\nThis is the RED phase: do NOT modify implementation source files. Keep all files unchanged when the existing test already fails; if a failing test is missing, create only the test file and never implementation code. Report red.'
          : '';
      const requirementInput = input.inputs.find((value) => value !== null && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as Record<string, unknown>).acceptance));
      const exactAcceptance = (input.output.type === 'spec' || input.output.type === 'plan') && requirementInput !== undefined
        ? input.output.type === 'spec'
          ? ` The spec acceptance array MUST contain exactly these requirement strings verbatim (same wording, no paraphrase): ${JSON.stringify((requirementInput as Record<string, unknown>).acceptance)}.`
          : ` Plan tasks MUST cover acceptance strings verbatim (same wording, no paraphrase) across tasks[].acceptance: ${JSON.stringify((requirementInput as Record<string, unknown>).acceptance)}.${input.run.delivery === 'code' ? ' Plan tasks MUST also assign each available checkId to exactly one task in tasks[].checkIds (never assign the same red-green checkId to multiple tasks); keep integration checkIds only on the final integration task if available.' : ''}`
        : '';
      const planRule = input.output.type === 'plan'
        ? (input.run.delivery === 'code'
          ? ` Allowed paths: ${JSON.stringify(input.run.allowedPaths)}. Every task ownedPaths must stay within allowedPaths and use existing repository paths. Do NOT create test-only tasks or put test-only ownedPaths; every task must implement behavior in an implementation source path and include at least one red-green checkId. Do not instruct tasks to add or modify tests unless the user goal explicitly requires test changes. Use ONLY these red-green checkIds in plan tasks: ${redGreenCheckIds.join(', ') || '(none)'}; assign each red-green checkId to exactly one task and never reuse one checkId across tasks. Do NOT mention or require integration verification, integration checks, or integration.tap in plan task acceptance/checkIds; the verify stage runs integration checks.`
          : ` Allowed paths: ${JSON.stringify(input.run.allowedPaths)}. This is a document delivery plan; list concrete document delivery tasks with acceptance criteria and keep ownedPaths within allowedPaths. Do not invent code test checkIds for document delivery.`)
        : '';
      const prompt = `${input.task}${editRequirement}\nReturn only a JSON object for artifact type ${input.output.type} with shape ${artifactShape(input.output.type)}${availableChecks.length === 0 ? '' : `. Available checkIds: ${availableChecks}`}${input.inputs.length === 0 ? '' : `. Inputs: ${JSON.stringify(input.inputs)}`}.${planRule}${exactAcceptance} Do not add markdown fences.`;
      if (input.access === 'write' && input.run.workspaceRef === undefined) throw new RuntimeContractError('INVALID_REQUEST', 'write delegation requires managed workspaceRef');
      if (input.authorizeOperation !== undefined && !(await input.authorizeOperation())) {
        throw new RuntimeContractError('OPERATION_CANCELLED', 'operation admission revoked before delegate');
      }
      const receipt = await client.delegate({
        operationId,
        goal: `${input.run.workflowId} ${input.stageId}`,
        mode: 'foreground',
        ...(input.run.workspaceRef === undefined ? {} : { workspace: input.run.workspaceRef }),
        tasks: [{ agent: input.agent, task: prompt, access: input.access, expectedAgentDigest: input.expectedAgentDigest ?? binding.agentDigest }],
      });
      const member = receipt.members[0];
      if (member === undefined) throw new RuntimeContractError('INVALID_RESPONSE', 'agent delegation receipt missing member');
      const run = await waitRuntimeTerminal(client, member.ref) as { runId?: string; attemptId?: string; agentId?: string; state?: string; structured?: unknown; output?: string; agentDigest?: string; error?: string };
      if (run.runId !== member.ref.runId || run.attemptId !== member.ref.attemptId || (run.agentId !== undefined && run.agentId !== input.agent)) {
        throw new RuntimeContractError('AGENT_RECEIPT_ATTEMPT_MISMATCH', `agent attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.state !== 'succeeded') {
        throw new RuntimeContractError(run.state === 'failed' ? 'AGENT_STATE_FAILED' : run.state === 'cancelled' || run.state === 'interrupted' ? 'AGENT_STATE_CANCELLED' : 'AGENT_STATE_UNKNOWN', `agent attempt ${String(run.state)}: ${String(run.error ?? '')}`);
      }
      if (run.agentId !== input.agent) {
        throw new RuntimeContractError('AGENT_RECEIPT_ATTEMPT_MISMATCH', `agent attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.agentDigest !== undefined && run.agentDigest !== binding.agentDigest) throw new RuntimeContractError('AGENT_RECEIPT_DIGEST_MISMATCH', 'agent digest drifted');
      let content: unknown = run.structured;
      if (content === undefined && typeof run.output === 'string') content = parseJsonOutput(run.output);
      return {
        content,
        attempt: member.ref,
        role: input.agent,
        epoch: (input.run as unknown as { epoch?: number }).epoch ?? 1,
        agentDigest: binding.agentDigest,
        state: 'succeeded',
      };
    },
  };
}

function createRuntimeReviewer(pi: V3HostPi): ReviewerPort | undefined {
  const transport = createEventTransport(pi);
  if (transport === undefined) return undefined;
  const client = new WorkflowRuntimeClient(transport);
  return {
    requiresReceiptFields: true,
    async review(input) {
      const reviewerId = input.agent;
      const agents = await client.listAgents(reviewerId);
      const reviewer = agents[0];
      if (reviewer === undefined) throw new RuntimeContractError('NOT_FOUND', `reviewer role not available: ${reviewerId}`);
      if (reviewer.agentId !== reviewerId) throw new RuntimeContractError('CONFLICT', 'REVIEWER_BINDING_ROLE_MISMATCH: listAgents returned another role');
      if (input.expectedAgentDigest !== undefined && reviewer.agentDigest !== input.expectedAgentDigest) throw new RuntimeContractError('ROLE_DIGEST_DRIFT', `reviewer digest drifted for ${reviewerId}`);
      const operationId = input.operationId ?? randomUUID();
      const targetArtifact = input.run.artifacts.find((entry) => entry.id === input.target);
      const targetBytes = targetArtifact === undefined ? '' : ` targetArtifact=${JSON.stringify({ id: targetArtifact.id, type: targetArtifact.type, digest: targetArtifact.digest, content: targetArtifact.content })}`;
      const inputBytes = input.inputs === undefined || input.inputs.length === 0 ? '' : ` inputs=${JSON.stringify(input.inputs)}`;
      const spec = [...input.run.artifacts].reverse().find((entry) => entry.type === 'spec');
      const plan = [...input.run.artifacts].reverse().find((entry) => entry.type === 'plan');
      const requirements = [...input.run.artifacts].reverse().find((entry) => entry.type === 'requirements');
      const reviewContext = JSON.stringify({
        allowedPaths: input.run.allowedPaths,
        acceptance: requirements?.content ?? null,
        spec: spec?.content ?? null,
        plan: plan?.content ?? null,
        checks: input.run.checkRecords.slice(-30).map((record) => ({
          checkId: record.checkId, phase: record.phase, passed: record.passed, exitCode: record.evidence.exitCode,
          cleanup: record.evidence.cleanup,
          ...(record.evidence.commandDigest === undefined ? {} : { commandDigest: record.evidence.commandDigest }),
          ...(record.inputDigests === undefined ? {} : { inputDigests: record.inputDigests }),
        })),
      }).slice(0, 16000);
      const planReviewRule = input.target.split('@')[0] === 'plan'
        ? ' Plan review rule: integration-phase checks are executed by the verify stage after the task loop; plan tasks must assign only red-green checks and must not be failed merely for omitting integration-phase checks from tasks. Do not require integration tap during task execution.'
        : input.target.split('@')[0] === 'changeset'
          ? ' Changeset/task review rule: integration-phase checks are executed by the verify stage after all plan tasks complete. Do not fail a task changeset review because integration.tap or integration check is not yet present; evaluate the task implementation and its assigned red-green checks only.'
          : '';
      const contextBytes = ` reviewContext=${reviewContext}`;
      const prompt = `Independently review ${input.target} at ${input.run.root}. packageDigest=${input.packageDigest}. changedPaths=${input.changedPaths.join(', ')}.${targetBytes}${inputBytes}${contextBytes}${planReviewRule} Return only JSON: {"version":1,"verdict":"pass|fail|blocked","dimensions":{"spec":"pass|fail|not_applicable","quality":"pass|fail|not_applicable"},"summary":"...","findings":[{"id":"string","severity":"low|medium|high|critical","message":"string","evidenceRefs":["string"]}],"coverage":[${input.changedPaths.map((entry) => JSON.stringify(entry)).join(',')}${input.changedPaths.length === 0 ? '' : ','}"${input.target.split('@')[0]}"],"reviewedPackageDigest":"${input.packageDigest}"}. findings severity must be exactly one of low|medium|high|critical; findings must be [] when there are no problems. coverage must contain the target id and every changed path; if there are no problems use verdict pass, both dimensions pass (quality may be not_applicable only for document review), and findings MUST be exactly []. If you include any finding, every finding object MUST contain non-empty string id, severity, message, evidenceRefs array; findings without id are invalid.`;
      if (input.authorizeOperation !== undefined && !(await input.authorizeOperation())) {
        throw new RuntimeContractError('OPERATION_CANCELLED', 'operation admission revoked before delegate');
      }
      const receipt = await client.delegate({
        operationId,
        goal: `independent review ${input.stageId}`,
        mode: 'foreground',
        ...(input.run.workspaceRef === undefined ? {} : { workspace: input.run.workspaceRef }),
        tasks: [{ agent: reviewerId, task: prompt, access: 'read', expectedAgentDigest: input.expectedAgentDigest ?? reviewer.agentDigest }],
      });
      const member = receipt.members[0];
      if (member === undefined) throw new RuntimeContractError('INVALID_RESPONSE', 'review delegation receipt missing member');
      const run = await waitRuntimeTerminal(client, member.ref) as { runId?: string; attemptId?: string; agentId?: string; state?: string; structured?: unknown; output?: string; agentDigest?: string; error?: string };
      if (run.runId !== member.ref.runId || run.attemptId !== member.ref.attemptId || (run.agentId !== undefined && run.agentId !== reviewerId)) {
        throw new RuntimeContractError('REVIEW_RECEIPT_ATTEMPT_MISMATCH', `review attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.state !== 'succeeded') {
        throw new RuntimeContractError(run.state === 'failed' ? 'REVIEWER_FAILED' : run.state === 'cancelled' || run.state === 'interrupted' ? 'REVIEWER_CANCELLED' : 'REVIEWER_UNKNOWN', `review attempt ${String(run.state)}: ${String(run.error ?? '')}`);
      }
      if (run.agentId !== reviewerId) {
        throw new RuntimeContractError('REVIEW_RECEIPT_ATTEMPT_MISMATCH', `review attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.agentDigest !== undefined && run.agentDigest !== reviewer.agentDigest) {
        throw new RuntimeContractError('REVIEW_RECEIPT_DIGEST_MISMATCH', 'reviewer agent digest drifted');
      }
      let raw: unknown = run.structured;
      if (raw === undefined && typeof run.output === 'string') raw = parseJsonOutput(run.output);
      return {
        raw,
        attempt: member.ref,
        fresh: true,
        role: reviewerId,
        epoch: (input.run as unknown as { epoch?: number }).epoch ?? 1,
        reviewerDigest: reviewer.agentDigest,
      };
    },
  };
}
function text(value: string, details: unknown = null, isError = false) { return { content: [{ type: 'text' as const, text: value }], details, isError }; }

function parseJsonOutput(value: string): unknown {
  const text = value.trim();
  const candidates = [text];
  const withoutThinking = text.replace(/<thinking>[\s\S]*?<\/thinking>/giu, '').trim();
  if (withoutThinking !== text) candidates.push(withoutThinking);
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(withoutThinking);
  if (fenced?.[1] !== undefined) candidates.push(fenced[1].trim());
  const start = withoutThinking.indexOf('{');
  const end = withoutThinking.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(withoutThinking.slice(start, end + 1));
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch { /* try next extraction */ }
  }
  return undefined;
}

function artifactShape(type: string): string {
  if (type === 'requirements') return '{"goal":"string","acceptance":["string"],"scopeProposal":["path"]}';
  if (type === 'spec') return '{"summary":"string","design":"string","acceptance":["string"],"risks":["string"]}';
  if (type === 'plan') return '{"tasks":[{"id":"string","title":"string","brief":"string","dependencies":["taskId"],"ownedPaths":["path"],"acceptance":["string"],"checkIds":["checkId"]}]}';
  if (type === 'report' || type === 'document') return '{"body":"string","coverage":["string"],"evidenceRefs":["string"]}';
  if (type === 'findings') return '{"findings":[{"id":"string","severity":"low|medium|high|critical","message":"string","evidenceRefs":["string"]}]}';
  return 'JSON object';
}

export function createV3WorkflowHost(pi: V3HostPi, deps: V3HostDeps): void {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(moduleDir, '..', '..', 'workflows'), path.resolve(moduleDir, '..', 'workflows'), path.resolve(moduleDir, 'workflows')];
  const defaultPackageWorkflows = candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
  const packageWorkflows = deps.packageWorkflows ?? defaultPackageWorkflows;
  let snapshot: RegistrySnapshot = buildRegistrySnapshot({ layers: [{ source: 'bundled', directory: packageWorkflows }, { source: 'global', directory: path.join(deps.agentDir, 'workflows') }], projectTrusted: false });
  let executionConstraint: 'default' | 'plan' = 'default';
  let explicitlyOff = false;
  let sessionSettings = settings(deps.agentDir);
  const initialMode = sessionSettings.mode ?? deps.mode ?? 'native';
  const initialPinned = sessionSettings.pinnedId ?? deps.pinnedId;
  let selection: SelectionPolicy = initialMode === 'pinned'
    ? { kind: 'pinned', workflowId: initialPinned ?? '' }
    : initialMode === 'auto' ? { kind: 'auto' } : { kind: 'native' };
  let modeBeforePin: 'native' | 'auto' = initialMode === 'auto' ? 'auto' : 'native';
  let pendingUse: { workflowId: string; goal?: string; awaitingClarification?: boolean } | undefined;
  let activeAdmission: { readonly sessionId: string; readonly generation: number; readonly requestId: number; readonly admissionId: string } | undefined;
  let autoNativeRequest: number | undefined;
  let explicitUseGuard = false;
  let pinnedMismatchGuard = false;
  let selectionBlockedGuard = false;
  let currentRequest: { id: number; identity?: string; source: string; streaming?: boolean; consumed?: boolean; text?: string; trusted?: boolean } | undefined;
  let requestSequence = 0;
  let sessionGeneration = 0;
  const seenRequestIdentities = new Set<string>();
  let batchHasSelect = false;
  let batchHasNativeSideEffect = false;
  let sessionId = 'unknown-session';
  let activeRun: ManagedRun | undefined;
  let stagePrompt: string | undefined;
  const terminalNotified = new Set<string>();
  let widgetShown = false;
  let projectionSeq = 0;
  let pendingGoal: string | undefined;
  let selectedRisk: Risk | undefined;
  let selectedTarget: Target | undefined;
  let activeCtx: V3HostContext | undefined;
  const presentedApprovals = new Map<string, string>();
  let managedObligation: { readonly requestId: number; readonly goal: string; readonly reason: string; sideEffect: boolean } | undefined;
  type DurableAdmissionHandle = { readonly key: string; readonly token: string; complete(runId: string): void; release(): void };
  const acquireDurableRequestAdmission = (admissionId?: string): { readonly ok: true; readonly handle: DurableAdmissionHandle } | { readonly ok: false; readonly reason: string } => {
    const identity = currentRequest?.identity;
    if (identity === undefined) return { ok: false, reason: 'REQUEST_IDENTITY_UNAVAILABLE' };
    const key = createHash('sha256').update(`${sessionId}\u0000${identity}`).digest('hex');
    const dir = path.join(deps.agentDir, 'workflows', 'v3', 'admissions');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const admissionPath = path.join(dir, `${key}.json`);
    const token = admissionId ?? randomUUID();
    const tempPath = path.join(dir, `.${key}.${process.pid}.${token}.tmp`);
    writeFileSync(tempPath, JSON.stringify({ schema: 1, key, sessionId, identity, admissionId: token, pid: process.pid, status: 'pending', createdAt: Date.now() }), { mode: 0o600 });
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          linkSync(tempPath, admissionPath);
          return {
            ok: true,
            handle: {
              key,
              token,
              complete: (runId: string) => {
                try {
                  const raw = JSON.parse(readFileSync(admissionPath, 'utf8')) as Record<string, unknown>;
                  if (raw.admissionId !== token) return;
                  const next = { ...raw, status: 'active', runId, updatedAt: Date.now() };
                  const tmp = `${admissionPath}.${process.pid}.${token}.tmp`;
                  writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
                  renameSync(tmp, admissionPath);
                } catch { /* record remains pending; duplicate still blocked */ }
              },
              release: () => {
                try {
                  const raw = JSON.parse(readFileSync(admissionPath, 'utf8')) as { admissionId?: string };
                  if (raw.admissionId === token) unlinkSync(admissionPath);
                } catch { /* already released */ }
              },
            },
          };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          let existing: { pid?: number; runId?: string; admissionId?: string } | undefined;
          try { existing = JSON.parse(readFileSync(admissionPath, 'utf8')) as { pid?: number; runId?: string; admissionId?: string }; } catch { existing = undefined; }
          if (existing?.runId !== undefined) return { ok: false, reason: `REQUEST_ALREADY_ADMITTED:${existing.runId}` };
          if (existing?.pid !== undefined && typeof existing.pid === 'number') {
            let alive = true;
            try { process.kill(existing.pid, 0); } catch (killError) { alive = (killError as NodeJS.ErrnoException).code !== 'ESRCH'; }
            if (!alive && attempt === 0) {
              const matchingRun = (() => {
                try {
                  const runsDir = path.join(deps.agentDir, 'workflows', 'v3', 'runs');
                  for (const entry of readdirSync(runsDir)) {
                    try {
                      const state = JSON.parse(readFileSync(path.join(runsDir, entry, 'state.json'), 'utf8')) as { run?: { admissionId?: string; id?: string } };
                      const candidate = state.run;
                      if (candidate !== undefined && candidate.admissionId === existing.admissionId && typeof candidate.id === 'string') return candidate.id;
                    } catch { /* ignore */ }
                  }
                } catch { /* ignore */ }
                return undefined;
              })();
              if (matchingRun !== undefined) return { ok: false, reason: `REQUEST_ALREADY_ADMITTED:${matchingRun}` };
              try {
                const current = JSON.parse(readFileSync(admissionPath, 'utf8')) as { admissionId?: string; runId?: string };
                if (current.runId === undefined && current.admissionId === existing.admissionId) unlinkSync(admissionPath);
              } catch { /* raced */ }
              continue;
            }
          }
          return { ok: false, reason: existing?.runId !== undefined ? `REQUEST_ALREADY_ADMITTED:${existing.runId}` : 'REQUEST_ALREADY_ADMITTED:pending' };
        }
      }
      return { ok: false, reason: 'REQUEST_ALREADY_ADMITTED:pending' };
    } finally {
      try { unlinkSync(tempPath); } catch { /* temp already removed */ }
    }
  };
  let pendingCustomReport: { readonly runId: string; readonly body: string; readonly beforeLeaf?: string; readonly sessionId: string } | undefined;
  let pendingDeliveryCandidate: {
    readonly runId: string;
    readonly text: string;
    readonly normalizedText: string;
    readonly stopReason?: string;
    readonly leafId?: string;
    readonly sessionId: string;
    readonly createdAt: number;
  } | undefined;
  const recordUrlsFromToolResult = (event: any): void => {
    if (activeRun === undefined) return;
    const urls = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value === 'string') {
        for (const match of value.matchAll(/https?:\/\/[^\s"'<>]+/giu)) urls.add(match[0].replace(/[),.;]+$/u, ''));
      } else if (Array.isArray(value)) {
        for (const entry of value) collect(entry);
      } else if (value !== null && typeof value === 'object') {
        for (const entry of Object.values(value as Record<string, unknown>)) collect(entry);
      }
    };
    const toolName = String(event?.toolName ?? '');
    const refs: string[] = [];
    for (const candidate of urls) {
      try { refs.push(new URL(candidate).href); } catch { /* ignore malformed URL */ }
    }
    if (['read', 'grep', 'find', 'glob', 'ls'].includes(toolName) && event?.input !== null && typeof event?.input === 'object' && !Array.isArray(event.input)) {
      const input = event.input as Record<string, unknown>;
      for (const key of ['path', 'filePath', 'file_path', 'filename', 'file']) {
        const value = input[key];
        if (typeof value === 'string' && value.trim().length > 0) refs.push(value);
      }
    }
    if (refs.length > 0) engine.recordObservedEvidence(activeRun, refs);
  };

  const assistantTextOf = (message: any): string => {
    if (message === null || typeof message !== 'object') return '';
    const content = Array.isArray(message.content) ? message.content : [];
    return content.filter((part: any) => part?.type === 'text' && typeof part.text === 'string').map((part: any) => String(part.text)).join('\n').trim();
  };
  const persistedAssistantEntry = (ctx: V3HostContext | undefined, expectedNormalized: string, afterLeafId?: string): { readonly id?: string; readonly text?: string; readonly stopReason?: string; readonly found: boolean } => {
    const manager = ctx?.sessionManager;
    let entries: unknown[] = [];
    try {
      if (typeof manager?.getBranch === 'function') entries = manager.getBranch();
      else if (typeof manager?.getEntries === 'function') entries = manager.getEntries();
    } catch { entries = []; }
    let searchEntries = entries;
    if (afterLeafId !== undefined) {
      const boundary = entries.findIndex((entry) => entry !== null && typeof entry === 'object' && (entry as Record<string, any>).id === afterLeafId);
      if (boundary >= 0) searchEntries = entries.slice(boundary + 1);
    }
    const assistants = searchEntries.filter((entry): entry is Record<string, any> => entry !== null && typeof entry === 'object'
      && ((entry as Record<string, any>).message?.role === 'assistant' || (entry as Record<string, any>).role === 'assistant'));
    if (assistants.length === 0) return { found: true };
    const match = [...assistants].reverse().find((entry) => {
      const message = entry.message ?? entry;
      return assistantTextOf(message).replace(/\r\n/gu, '\n') === expectedNormalized;
    });
    if (match !== undefined) {
      const message = match.message ?? match;
      return {
        found: true,
        ...(typeof match.id === 'string' && match.id.length > 0 ? { id: match.id } : {}),
        text: assistantTextOf(message),
        ...(typeof message.stopReason === 'string' ? { stopReason: message.stopReason } : {}),
      };
    }
    const latest = assistants[assistants.length - 1]!;
    const latestMessage = latest.message ?? latest;
    return {
      found: true,
      ...(typeof latest.id === 'string' && latest.id.length > 0 ? { id: latest.id } : {}),
      text: assistantTextOf(latestMessage),
      ...(typeof latestMessage.stopReason === 'string' ? { stopReason: latestMessage.stopReason } : {}),
    };
  };
  const currentSessionSnapshot = (): { readonly sessionId: string; readonly generation: number } => ({ sessionId, generation: sessionGeneration });
  const sessionStillCurrent = (snapshot: { readonly sessionId: string; readonly generation: number }): boolean => sessionId === snapshot.sessionId && sessionGeneration === snapshot.generation;
  const reviewer = deps.reviewer ?? createRuntimeReviewer(pi);
  const agentPort = deps.agentPort ?? createRuntimeAgentPort(pi);
  const workspacePort = deps.workspacePort ?? createRuntimeWorkspace(pi);
  const gateLease = deps.gateLease ?? createGateLeasePort(pi);
  const operationLookup = deps.operationLookup ?? createRuntimeOperationLookup(pi);
  const engine = deps.engine ?? new WorkflowEngine({
    agentDir: deps.agentDir,
    ...(reviewer === undefined ? {} : { reviewer }),
    ...(agentPort === undefined ? {} : { agentPort }),
    ...(gateLease === undefined ? {} : { gateLease }),
    ...(workspacePort?.close === undefined ? {} : { workspaceClose: { close: workspacePort.close.bind(workspacePort) } }),
    ...(operationLookup === undefined ? {} : { operationLookup }),
    onRunChanged: (run) => {
      if (activeCtx === undefined || run.sessionId !== sessionId) return;
      if (legacyRunProblem(run) !== undefined) return;
      emitProjection(activeCtx, run);
    },
  });
  const riskAllowed = (preauth: PreauthorizedScope, risk: Risk): boolean => {
    const order: readonly Risk[] = ['simple', 'standard', 'complex'];
    const max = preauth.maxRisk ?? 'simple';
    return order.indexOf(risk) <= order.indexOf(max);
  };
  const finalCopyBodyOf = (run: ManagedRun): string | undefined => {
    const finalCopy = [...run.artifacts].reverse().find((entry) => entry.id === 'final-copy' && entry.type === 'document')
      ?? [...run.artifacts].reverse().find((entry) => entry.type === 'document')
      ?? [...run.artifacts].reverse().find((entry) => entry.type === 'report')
      ?? [...run.artifacts].reverse().find((entry) => entry.type !== 'review' && entry.type !== 'findings');
    const raw = finalCopy?.content !== null && typeof finalCopy?.content === 'object' && !Array.isArray(finalCopy.content)
      ? (finalCopy.content as Record<string, unknown>).body
      : undefined;
    return typeof raw === 'string' ? raw.replace(/\r\n/gu, '\n') : undefined;
  };
  const pendingDeliveryPrompt = (run: ManagedRun): string => {
    const body = finalCopyBodyOf(run);
    return `awaiting visible assistant response delivery. Reply with the approved final-copy body verbatim${body === undefined ? '.' : `:\n${body}`}`;
  };
  const promptForStage = (run: ManagedRun, result: { readonly action?: string; readonly prompt?: string }): string | undefined => {
    if (run.status === 'completed' || run.status === 'cancelled') return result.prompt;
    const stagePrompt = stagePromptOf(run);
    if (result.action === 'awaiting-approval') return `${result.prompt ?? stagePrompt}\nSTOP_AND_WAIT_FOR_APPROVAL: end your turn now without calling tools or editing files. Wait for /workflow approve ${run.cursor.stageId}.`;
    const reason = result.prompt !== undefined && result.prompt !== stagePrompt && !result.prompt.startsWith('stage ') ? `${result.prompt}\n` : '';
    return `${reason}${stagePrompt}`;
  };
  const isPendingResponseDelivery = (run: ManagedRun | undefined): run is ManagedRun => run !== undefined
    && (run.delivery === 'document' || run.delivery === 'report')
    && run.target === 'response'
    && run.status === 'finalizing'
    && run.deliveryReceipt?.deliveryStatus === 'pending'
    && ((run.delivery === 'document' && run.deliveryReceipt?.kind === 'response') || (run.delivery === 'report' && run.deliveryReceipt?.kind === 'report'));
  const stagePromptOf = (run: ManagedRun): string => {
    const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
    if (stage === undefined) return 'workflow stage unavailable';
    if (stage.kind === 'task-loop') {
      if (run.delivery === 'document') {
        const htmlTarget = (run.requestedPaths ?? []).some((item) => item.toLowerCase().endsWith('.html'));
        return `stage ${stage.id}: document delivery. Write the approved final-copy content to the authorized requested path with edit/write tools, then call workflow submit to continue. The written file content must match the final-copy body exactly after newline normalization; do not wrap, reformat, or add content during file writing.${htmlTarget ? ' Because the requested path is HTML, the final-copy body itself must already be the complete HTML document.' : ''}`;
      }
      if (stage.agent !== 'main') {
        const nextPhase = run.cursor.step === 'green' ? ' with phase=green' : run.cursor.step === 'red' ? ' with phase=red' : '';
        return `stage ${stage.id}: delegated task-loop ${stage.strategy} (executor ${stage.agent}, step=${run.cursor.step}). Call workflow tool action=submit${nextPhase} to run or continue this delegated stage; do not implement this delegated stage directly in main.`;
      }
      return `stage ${stage.id}: task-loop ${stage.strategy}. Inline main must use edit/write tools as needed, then call workflow submit with phase=red when the failing test exists, and phase=green after implementation; non-main stages run automatically.`;
    }
    if (stage.kind === 'agent' && stage.agent !== 'main') {
      const inputs = (stage.inputs ?? []).map((id) => ({ id, content: run.artifacts.find((a) => a.id === id)?.content }));
      return `stage ${stage.id}: ${stage.task} (delegated executor ${stage.agent}). Call workflow tool action=submit to execute or retry this delegated stage; do not implement this stage directly in main.${inputs.length === 0 ? '' : ` INPUTS:${JSON.stringify(inputs)}`}`;
    }
    if (stage.kind === 'agent' && stage.agent === 'main') {
      const inputs = (stage.inputs ?? []).map((id) => ({ id, content: run.artifacts.find((a) => a.id === id)?.content }));
      const htmlTarget = (run.requestedPaths ?? []).some((item) => item.toLowerCase().endsWith('.html'));
      const documentRule = run.delivery === 'document'
        ? ` Do not create or modify the final deliverable file in this stage; return the artifact content via workflow submit only. The file may be written only in deliver-file after review.${htmlTarget ? ' The final-copy document body must be the exact complete HTML document required by the goal.' : ''}`
        : '';
      const polishRule = stage.id === 'polish' && run.delivery === 'document'
        ? ' If the independent editorial review produced no blocking findings, copy the reviewed draft body verbatim as final-copy; the subsequent review/final-review stage verifies the final-copy digest before delivery, so changes after polish cannot bypass review.'
        : '';
      const shape = artifactShape(stage.output.type);
      return `stage ${stage.id}: ${stage.task}${inputs.length === 0 ? '' : ` INPUTS:${JSON.stringify(inputs)}`}. Call workflow tool action=submit with content strictly matching ${shape}; every listed field is required and extra alternative shapes are invalid.${documentRule}${polishRule}`;
    }
    if (stage.kind === 'review') return `stage ${stage.id}: independent review (runs automatically)`;
    if (stage.kind === 'approval') {
      const challengeId = run.approvalChallenge?.challengeId;
      if (challengeId !== undefined) presentedApprovals.set(`${run.id}:${stage.id}`, challengeId);
      return `stage ${stage.id}: approval required for ${stage.target} approvalDigest=${run.approvalChallenge?.digest ?? 'missing'} approvalChallenge=${challengeId ?? 'missing'}; STOP_AND_WAIT_FOR_APPROVAL: end your turn now without calling tools or editing files; wait for /workflow approve ${stage.id} ${challengeId ?? ''}`.trim();
    }
    return `stage ${stage.id}: ${stage.kind}`;
  };
  const canWriteInline = (): boolean => activeRun !== undefined && activeRun.strategy === 'inline' && (activeRun.status === 'running' || activeRun.status === 'repairing') && activeRun.stages.find((stage) => stage.id === activeRun?.cursor.stageId)?.kind === 'task-loop' && executionConstraint !== 'plan';
  const inlineWriteBlocked = (input: unknown): { readonly block: true; readonly reason: string } | undefined => {
    if (activeRun === undefined) return { block: true, reason: 'v3 workflow guard: inline write requires an active run' };
    let rawPath: string | undefined;
    if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      const record = input as Record<string, unknown>;
      for (const key of ['path', 'filePath', 'file_path', 'target', 'filename', 'file']) {
        const value = record[key];
        if (typeof value === 'string' && value.trim().length > 0) { rawPath = value; break; }
      }
    }
    if (rawPath === undefined) return undefined;
    const enforceRequested = activeRun.delivery === 'document' && activeRun.target === 'project-file' && activeRun.requestedPaths !== undefined && activeRun.requestedPaths.length > 0;
    const validation = validateFormalWritePaths({
      root: activeRun.root,
      paths: [rawPath],
      allowedPaths: activeRun.allowedPaths,
      ...(enforceRequested ? { requestedPaths: activeRun.requestedPaths } : {}),
    });
    if (!validation.ok) return { block: true, reason: `v3 workflow guard: inline write path rejected: ${validation.reason}` };
    return undefined;
  };

  const rebuild = (ctx: V3HostContext): void => {
    const trusted = typeof ctx.isProjectTrusted === 'function' ? ctx.isProjectTrusted() : false;
    sessionSettings = settings(deps.agentDir);
    const projectRoots = deps.projectRoots ?? sessionSettings.projectRoots;
    let projectDirectory: string | undefined;
    if (trusted) {
      const cwd = canonical(ctx.cwd);
      if (cwd !== undefined && projectRoots.some((root) => canonical(root) === cwd)) projectDirectory = path.join(ctx.cwd, '.pi', 'workflows');
    }
    snapshot = buildRegistrySnapshot({
      layers: [
        { source: 'bundled', directory: packageWorkflows },
        { source: 'global', directory: path.join(deps.agentDir, 'workflows') },
        ...(projectDirectory === undefined ? [] : [{ source: 'project' as const, directory: projectDirectory }]),
      ],
      projectTrusted: trusted,
      revision: snapshot.revision + 1,
    });
  };
  const activeSelection = () => {
    if (pendingUse !== undefined) return snapshot.select({ selection: { kind: 'explicit', workflowId: pendingUse.workflowId } });
    if (selection.kind === 'pinned') return snapshot.select({ selection });
    return undefined;
  };
  const uiProfile = (): IconProfile => sessionSettings.iconProfile ?? 'unicode';
  const historyEntriesOf = (run: ManagedRun): HistoryEntry[] => {
    const currentRevision = run.goalRevision ?? run.revision ?? 1;
    const entries = new Map<number, HistoryEntry>();
    for (const revision of run.revisions ?? []) {
      entries.set(revision.revision, { revision: revision.revision, displayStatus: 'Superseded', target: revision.target });
    }
    entries.set(currentRevision, {
      revision: currentRevision,
      displayStatus: run.status === 'completed' ? 'Completed' : run.status === 'cancelled' ? 'Cancelled' : 'In progress',
      target: run.target,
    });
    return [...entries.values()].sort((a, b) => b.revision - a.revision);
  };
  const clearHud = (ctx: V3HostContext): void => {
    if (typeof ctx.ui?.setWidget === 'function') {
      if (widgetShown) ctx.ui.setWidget('workflow', undefined);
      widgetShown = false;
      ctx.ui.setStatus?.('workflow', undefined);
      return;
    }
    ctx.ui?.setStatus?.('workflow', undefined);
  };
  const hudLinesFor = (flow: FlowV320 | undefined, width: number): string[] => {
    const profile = uiProfile();
    if (flow === undefined) {
      if (pendingUse !== undefined) {
        const loaded = snapshot.get(pendingUse.workflowId);
        const icon = safeIconKey(loaded?.definition.ui?.icon);
        return renderPendingHud(loaded?.definition.name ?? titleOf(pendingUse.workflowId), icon, 'use', width, profile);
      }
      if (selection.kind === 'pinned') {
        const loaded = snapshot.get(selection.workflowId);
        const icon = safeIconKey(loaded?.definition.ui?.icon);
        return renderPendingHud(loaded?.definition.name ?? titleOf(selection.workflowId), icon, 'pin', width, profile);
      }
      return [];
    }
    const elapsed = flow.startedAt === undefined ? undefined : Date.now() - flow.startedAt;
    const time = elapsed === undefined ? undefined : formatElapsedHud(elapsed);
    return renderHud(flow, { width, profile, now: Date.now(), ...(time === undefined ? {} : { time }), ...(activeRun?.target === 'project-file' && activeRun.requestedPaths !== undefined && activeRun.requestedPaths.length > 0 ? { path: activeRun.requestedPaths.join(', ') } : {}) });
  };
  const updateHud = (ctx: V3HostContext, overrideFlow?: FlowV320): void => {
    const flow = overrideFlow ?? (activeRun === undefined || activeRun.status === 'completed' || activeRun.status === 'cancelled' ? undefined : buildFlowV320(activeRun, snapshot.revision));
    const terminal = activeRun !== undefined && (activeRun.status === 'completed' || activeRun.status === 'cancelled');
    const hasPending = pendingUse !== undefined || selection.kind === 'pinned';
    if (terminal && !hasPending) { clearHud(ctx); return; }
    if (flow === undefined && !hasPending) { clearHud(ctx); return; }
    if (typeof ctx.ui?.setWidget === 'function') {
      const profile = uiProfile();
      if (ctx.mode === 'tui') {
        ctx.ui.setWidget('workflow', (tui: unknown, theme: unknown) => {
          let timer: ReturnType<typeof setInterval> | undefined;
          const ensureTimer = (): void => {
            if (timer !== undefined || flow === undefined || !ctx.hasUI) return;
            timer = setInterval(() => { (tui as { requestRender?: () => void } | undefined)?.requestRender?.(); }, 1000);
            timer.unref?.();
          };
          return {
          render(width: number): string[] {
            ensureTimer();
            const lines = hudLinesFor(flow, width);
            try {
              const themeLike = theme as { fg?: (token: string, text: string) => string; bold?: (text: string) => string } | undefined;
              if (themeLike !== undefined && typeof themeLike.fg === 'function' && typeof themeLike.bold === 'function') {
                return styleHudLines(lines, fromPiTheme(themeLike as never), profile);
              }
            } catch { /* fallback plain text */ }
            return lines;
          },
          invalidate(): void { /* stateless render except elapsed time */ },
          dispose(): void { if (timer !== undefined) { clearInterval(timer); timer = undefined; } },
          requestRender(): void { (tui as { requestRender?: () => void } | undefined)?.requestRender?.(); },
          };
        }, { placement: 'aboveEditor' });
      } else {
        ctx.ui.setWidget('workflow', hudLinesFor(flow, 120), { placement: 'aboveEditor' });
      }
      widgetShown = true;
      ctx.ui.setStatus?.('workflow', undefined);
      return;
    }
    const lines = hudLinesFor(flow, 120);
    ctx.ui?.setStatus?.('workflow', lines.length === 0 ? undefined : lines.join(' | '));
  };
  const formatElapsedHud = (ms: number): string => {
    const total = Math.max(0, Math.floor(ms / 1000));
    const pad = (value: number): string => String(value).padStart(2, '0');
    const hours = Math.floor(total / 3600);
    return hours > 0 ? `${pad(hours)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}` : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
  };
  const emitProjection = (ctx: V3HostContext, run: ManagedRun | undefined = activeRun): void => {
    if (run === undefined) return;
    const projection = projectRun(run, snapshot.revision, {
      selection: selection.kind === 'pinned' ? `pinned:${selection.workflowId}` : selection.kind,
      executionConstraint,
      definitionSource: run.workflowId,
      seq: (projectionSeq += 1),
    });
    pi.events?.emit?.('workflow:projection:v2', projection);
    if (run.status === 'completed' || run.status === 'cancelled') {
      if (!terminalNotified.has(run.id)) {
        terminalNotified.add(run.id);
        const summary = run.status === 'completed'
          ? (run.target === 'project-file' && run.requestedPaths !== undefined && run.requestedPaths.length > 0 ? run.requestedPaths.join(', ') : 'response')
          : (run.cancelReason ?? 'requested by user');
        notify(ctx, `${run.status === 'completed' ? 'Completed' : 'Cancelled'} · ${summary}`);
      }
      updateHud(ctx, undefined);
      return;
    }
    updateHud(ctx, projection.flowV320);
  };
  const statusLine = (ctx: V3HostContext): string => {
    const base = `workflow: mode=${selection.kind}${selection.kind === 'pinned' ? `(${selection.workflowId})` : ''} plan=${executionConstraint} revision=${snapshot.revision}`;
    if (activeRun === undefined) return base;
    const projection = projectRun(activeRun, snapshot.revision, { selection: selection.kind, executionConstraint });
    return `${base} ${renderProjectionLines(projection, 120)[0] ?? ''}`;
  };

  type ActivationResult = { ok: true; run: ManagedRun; stagePrompt: string } | { ok: false; reason: string };
  const withUiTimeout = <T>(start: () => Promise<T> | T, timeoutMs: number): Promise<T | undefined> => new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: T | undefined): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => finish(undefined), timeoutMs);
    Promise.resolve().then(start).then((value) => finish(value), () => finish(undefined));
  });
  const g0TimeoutMs = (): number => {
    const parsed = Number(process.env.PI_WORKFLOW_G0_TIMEOUT_MS ?? '');
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 300000;
  };
  const riskFloorFromGoal = (goal: string): Risk => {
    if (/(complex|architecture|migration|refactor across|architecture-wide|system-wide|multi-module|系统级|跨模块重构|迁移|并发|安全审计|公开\s*api|public\s*api)/iu.test(goal)) return 'complex';
    if (/(multiple files|integration|cross-module|多文件|集成|模块间)/iu.test(goal)) return 'standard';
    return 'simple';
  };
  const maxRisk = (a: Risk, b: Risk): Risk => {
    const order: readonly Risk[] = ['simple', 'standard', 'complex'];
    return order.indexOf(a) >= order.indexOf(b) ? a : b;
  };
  const autoNativeBlockReason = (goal: string): string | undefined => {
    const risk = riskFloorFromGoal(goal);
    if (risk !== 'simple') return `risk=${risk}`;
    if (selectedRisk !== undefined && selectedRisk !== 'simple') return `selected_risk=${selectedRisk}`;
    let normalizedGoal = goal.trim();
    const frames = [
      /^(?:(?:please|kindly)\s+)?(?:(?:can|could|would|will)\s+you(?:\s+please)?)\s+/iu,
      /^how\s+about\s+/iu,
      /^what\s+about\s+/iu,
      /^(?:请问\s*)?(?:能不能|可不可以|能否|可以)(?:帮我|帮忙)?\s*/iu,
      /^(?:请帮我|请帮忙|麻烦你?|帮我)\s*/iu,
      /^请问\s*/iu,
    ];
    for (let round = 0; round < 4; round += 1) {
      let changed = false;
      for (const frame of frames) {
        const next = normalizedGoal.replace(frame, '');
        if (next !== normalizedGoal) { normalizedGoal = next; changed = true; }
      }
      if (!changed) break;
    }
    const actionAfterReadOnly = /(?:\bafter|\bfollowing)\s+(?:fixing|modifying|updating|implementing|refactoring|changing|editing|optimizing|writing)\b|(?:修改|修复|重构|优化|实现|改造).{0,8}(?:后|之后)|(?:整个项目|项目).{0,8}代码质量|\b(?:codebase|project)\s+code\s+quality\b/iu.test(normalizedGoal);
    if (actionAfterReadOnly) return 'write_intent_requires_managed_workflow';
    const readOnlyIntent = /^\s*(?:(?:please|请帮我|麻烦你|可以帮我|请问|请|麻烦|你能|能否|可以|帮我)\s*)*(?:(?:(?:can|could|would|will)\s+you\s+)?(?:what|why|how|explain|describe|summari[sz]e|compare|clarify|answer|question|hello|hi|thanks?|thank\s+you|ordinary|tell|show|list|read|is|are|does|do|who|when|where|which)\b|(?:问|解释|说明|介绍|总结|分析|查看|看看|什么|为什么|怎么|如何|是否|你好|谢谢|回答|列举|列出|比较|多少|哪里|哪个|是什么))/iu;
    const writeIntent = /(?:\b(?:add|adding|update|updating|remove|change|improve|modify|modifying|rename|patch|build|configure|deploy|install|upgrade|downgrade|setup|create|creating|delete|implement|implementing|fix|fixing|refactor|optimi[sz]e|feature|api|endpoint|component|page|script|config|file|test|code|write|writing|edit|editing|migrate|replace|integrate|support|draft|generate|develop|enhance|extend|make|adjust|tweak|insert|move|copy|put|set|apply|run|execute|launch|rewrite|rework|restructure|simplify|cleanup|clean\s+up|tidy|organize|organise|polish)\b)|(?:添加|新增|更新|修改|删除|移除|创建|写入|实现|修复|重构|迁移|改造|优化|配置|部署|安装|升级|接入|替换|支持|构建|开发|增强|扩展|生成|起草|编写|补丁|功能|接口|端点|页面|组件|脚本|测试|代码|文件|写|加|改|删|做|画|建|移|装|修|跑|调整|去掉|清理|补充|完善|合并|拆分|改写|整理|简化|格式化|复制|重命名|减少|导入|导出)/iu;
    const saveIntent = /(?:\b(?:save|export|store|dump|write\s+(?:to|into)|output\s+to)\b|保存到|保存|存入|存到|存为|写到|写入|落盘|另存)/iu;
    const clauseParts = normalizedGoal.split(/(?:并(?:且)?|然后|同时|接着|顺便|再|[,，;；]|\b(?:and|then)\b)/iu);
    if (readOnlyIntent.test(normalizedGoal)) {
      if (clauseParts.slice(1).some((part) => writeIntent.test(part) || saveIntent.test(part))) return 'mixed_intent_requires_managed_workflow';
      return undefined;
    }
    if (writeIntent.test(normalizedGoal)) return 'write_intent_requires_managed_workflow';
    if (clauseParts.slice(1).some((part) => writeIntent.test(part))) return 'mixed_intent_requires_managed_workflow';
    if (!readOnlyIntent.test(normalizedGoal)) return 'uncertain_intent_requires_managed_workflow';
    return undefined;
  };
  type HostAdmission = { readonly sessionId: string; readonly generation: number; readonly requestId: number; readonly admissionId: string };
  const activateManagedSelection = async (
    chosen: SelectedWorkflow,
    goal: string,
    ctx: V3HostContext,
    trustedGoal: string = goal,
    requestRisk?: Risk,
    targetOverride?: TargetResolution,
  ): Promise<ActivationResult> => {
    if (activeAdmission !== undefined) return { ok: false, reason: 'ACTIVATION_IN_PROGRESS' };
    if (activeRun !== undefined && activeRun.status !== 'completed' && activeRun.status !== 'cancelled') return { ok: false, reason: `ACTIVE_RUN_EXISTS:${activeRun.id}` };
    const admission: HostAdmission = { sessionId, generation: sessionGeneration, requestId: currentRequest?.id ?? 0, admissionId: randomUUID() };
    let durableAdmission: ReturnType<typeof acquireDurableRequestAdmission>;
    if (currentRequest?.identity !== undefined) {
      try { durableAdmission = acquireDurableRequestAdmission(admission.admissionId); } catch (error) { return { ok: false, reason: `REQUEST_ADMISSION_ERROR:${error instanceof Error ? error.message : String(error)}` }; }
      if (!durableAdmission.ok) return { ok: false, reason: durableAdmission.reason };
    } else {
      durableAdmission = { ok: false, reason: 'REQUEST_IDENTITY_UNAVAILABLE' };
    }
    activeAdmission = admission;
    try {
      const result = await activateManagedSelectionWithAdmission(admission, chosen, goal, ctx, trustedGoal, requestRisk, targetOverride);
      if (durableAdmission.ok) {
        if (result.ok) durableAdmission.handle.complete(result.run.id);
        else durableAdmission.handle.release();
      }
      return result;
    } catch (error) {
      if (durableAdmission.ok) durableAdmission.handle.release();
      throw error;
    } finally {
      if (activeAdmission === admission) activeAdmission = undefined;
    }
  };
  const activateManagedSelectionWithAdmission = async (
    admission: HostAdmission,
    chosen: SelectedWorkflow,
    goal: string,
    ctx: V3HostContext,
    trustedGoal: string = goal,
    requestRisk?: Risk,
    targetOverride?: TargetResolution,
  ): Promise<ActivationResult> => {
    const ownershipError = (allowActiveRunId?: string): string | undefined => {
      if (sessionId !== admission.sessionId || sessionGeneration !== admission.generation) return 'SESSION_CHANGED';
      if ((currentRequest?.id ?? 0) !== admission.requestId) return 'REQUEST_CHANGED';
      if (activeRun !== undefined && activeRun.status !== 'completed' && activeRun.status !== 'cancelled' && activeRun.id !== allowActiveRunId) return `ACTIVE_RUN_EXISTS:${activeRun.id}`;
      return undefined;
    };
    const initialOwnership = ownershipError();
    if (initialOwnership !== undefined) return { ok: false, reason: initialOwnership };
    const root = canonical(ctx.cwd) ?? ctx.cwd;
    const definition = chosen.loaded.definition;
    const isDocumentWrite = definition.delivery === 'document' && definition.access === 'write';
    const explicitUserTarget = isDocumentWrite ? selectedTarget : undefined;
    selectedTarget = undefined;
    const riskOrder: readonly Risk[] = ['simple', 'standard', 'complex'];
    const baseRisk = maxRisk(definition.risk.minimum, maxRisk(selectedRisk ?? definition.risk.minimum, requestRisk ?? definition.risk.minimum));
    const requestedRisk = maxRisk(maxRisk(baseRisk, riskFloorFromGoal(trustedGoal)), riskFloorFromGoal(goal));
    const chosenRisk: Risk = riskOrder.includes(requestedRisk) ? requestedRisk : definition.risk.minimum;
    const frozenGoal = trustedGoal.trim().length > 0 ? trustedGoal : goal;
    const targetResolution = targetOverride ?? resolveTarget({
      goal: frozenGoal,
      definition,
      ...(explicitUserTarget === undefined ? {} : { explicitTarget: explicitUserTarget }),
    });
    if (targetResolution.error !== undefined) return { ok: false, reason: targetResolution.error };
    if (targetResolution.ambiguous || targetResolution.requiresClarification) {
      const candidateText = targetResolution.candidates.length === 0 ? '' : ` candidates=${targetResolution.candidates.join('|')}`;
      const pathText = targetResolution.requestedPaths.length === 0 ? '' : ` requestedPaths=${JSON.stringify(targetResolution.requestedPaths)}`;
      return { ok: false, reason: `TARGET_CLARIFICATION_REQUIRED:${targetResolution.reason}${candidateText}${pathText}` };
    }
    const resolvedTarget = targetResolution.target;
    const normalizedRequestedPaths: string[] = [];
    const seenRequestedPaths = new Set<string>();
    for (const requested of targetResolution.requestedPaths) {
      const normalized = normalizeProjectPath(root, requested);
      if (normalized === undefined) return { ok: false, reason: `REQUESTED_PATH_OUTSIDE_ROOT:${requested}` };
      if (!seenRequestedPaths.has(normalized)) {
        seenRequestedPaths.add(normalized);
        normalizedRequestedPaths.push(normalized);
      }
    }
    let codeUnparsedCandidates = false;
    if (definition.delivery === 'code' && normalizedRequestedPaths.length === 0) {
      for (const candidate of extractFileLikeTokens(frozenGoal)) {
        const normalized = normalizeProjectPath(root, candidate);
        if (normalized === undefined) {
          codeUnparsedCandidates = true;
          continue;
        }
        if (!seenRequestedPaths.has(normalized)) {
          seenRequestedPaths.add(normalized);
          normalizedRequestedPaths.push(normalized);
        }
      }
    }
    const compiledPreview = compileVariant(definition, chosenRisk, resolvedTarget);
    const requiredRoles = rolesUsedByStages(compiledPreview.stages);
    if (requiredRoles.length > 0) {
      let availableRoles: readonly string[] | undefined;
      try {
        if (deps.roleRegistry !== undefined) availableRoles = typeof deps.roleRegistry === 'function' ? await deps.roleRegistry() : deps.roleRegistry;
        else if (agentPort?.listRoles !== undefined) availableRoles = await agentPort.listRoles();
      } catch (error) {
        return { ok: false, reason: `ROLE_REGISTRY_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` };
      }
      const ownership = ownershipError();
      if (ownership !== undefined) return { ok: false, reason: ownership };
      if (availableRoles === undefined) return { ok: false, reason: `ROLE_REGISTRY_UNAVAILABLE:${requiredRoles.join(',')}` };
      const available = new Set(availableRoles);
      const missingRoles = requiredRoles.filter((role) => !available.has(role));
      if (missingRoles.length > 0) return { ok: false, reason: `ROLE_UNAVAILABLE:${missingRoles.join(',')}` };
    }
    let roleDigests: Record<string, string> | undefined;
    if (requiredRoles.length > 0 && agentPort?.listBindings !== undefined) {
      let bindings: readonly { readonly agentId: string; readonly agentDigest: string }[];
      try { bindings = await agentPort.listBindings(); } catch (error) { return { ok: false, reason: `ROLE_BINDING_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` }; }
      const ownership = ownershipError();
      if (ownership !== undefined) return { ok: false, reason: ownership };
      const byRole = new Map(bindings.map((entry) => [entry.agentId, entry.agentDigest]));
      const frozen: Record<string, string> = {};
      for (const role of requiredRoles) {
        const digest = byRole.get(role);
        if (digest === undefined || !/^[0-9a-f]{64}$/u.test(digest)) return { ok: false, reason: `ROLE_BINDING_MISSING:${role}` };
        frozen[role] = digest;
      }
      roleDigests = frozen;
    }
    const planDigest = createHash('sha256').update(JSON.stringify({
      definitionDigest: chosen.loaded.definitionDigest,
      risk: chosenRisk,
      target: resolvedTarget,
      effectiveStrategy: compiledPreview.effectiveStrategy,
      stages: compiledPreview.stages.map((stage) => ({ id: stage.id, kind: stage.kind })),
      ...(roleDigests === undefined ? {} : { roleDigests }),
    })).digest('hex');
    const scopes = deps.preauthorizedScopes ?? sessionSettings.preauthorizedScopes;
    const rootScopes = scopes.filter((scope) => canonical(scope.root) === root);
    const normalizeAllowedPattern = (pattern: string): string => {
      if (pattern === '.' || pattern === '**') return pattern;
      if (pattern.endsWith('/**')) {
        const base = normalizeProjectPath(root, pattern.slice(0, -3));
        return base === undefined ? pattern : `${base}/**`;
      }
      return normalizeProjectPath(root, pattern) ?? pattern;
    };
    const requirePathCoverage = resolvedTarget === 'project-file' || definition.delivery === 'code';
    const coversRequested = (scope: PreauthorizedScope): boolean => {
      if (codeUnparsedCandidates) return false;
      if (!requirePathCoverage) return true;
      if (normalizedRequestedPaths.length === 0) return true;
      return validateScope({ allowedPaths: scope.allowedPaths.map(normalizeAllowedPattern), changedPaths: normalizedRequestedPaths }).ok;
    };
    let preauth = rootScopes.find((scope) => riskAllowed(scope, chosenRisk) && coversRequested(scope));
    let g0Source: G0Receipt['source'] = 'settings-preauthorized';
    if (preauth === undefined) {
      const proposedPaths = rootScopes.length === 0
        ? (normalizedRequestedPaths.length > 0 ? [...normalizedRequestedPaths] : ['.'])
        : [...new Set([...rootScopes.flatMap((scope) => scope.allowedPaths), ...normalizedRequestedPaths])];
      const hasUI = ctx.hasUI !== false;
      const prompt = `G0 approval required: workflow=${definition.id} risk=${chosenRisk} root=${root} allowedPaths=${JSON.stringify(proposedPaths)} target=${resolvedTarget} targetSource=${targetResolution.source} targetReason=${targetResolution.reason} requestedPaths=${JSON.stringify(normalizedRequestedPaths)} definitionDigest=${chosen.loaded.definitionDigest} planDigest=${planDigest} goal=${frozenGoal}`;
      let approved = false;
      let interactionAttempted = false;
      if (hasUI && typeof ctx.ui?.select === 'function') {
        interactionAttempted = true;
        const answer = await withUiTimeout(() => ctx.ui!.select!(prompt, ['approve', 'reject']), g0TimeoutMs());
        const ownership = ownershipError();
        if (ownership !== undefined) return { ok: false, reason: ownership };
        if (answer === 'reject') return { ok: false, reason: 'G0 approval rejected' };
        if (answer !== 'approve') return { ok: false, reason: 'G0 approval cancelled or timed out' };
        approved = true;
      } else if (hasUI && typeof ctx.ui?.confirm === 'function') {
        interactionAttempted = true;
        const confirmed = await withUiTimeout(() => ctx.ui!.confirm!(prompt, 'Approve this workflow scope?'), g0TimeoutMs());
        const ownership = ownershipError();
        if (ownership !== undefined) return { ok: false, reason: ownership };
        if (confirmed !== true) return { ok: false, reason: 'G0 approval rejected' };
        approved = true;
      }
      if (!approved) {
        const reason = interactionAttempted ? 'G0 approval rejected' : `Managed workflow requires G0 scope authorization for ${root} risk=${chosenRisk}`;
        return { ok: false, reason };
      }
      preauth = { root, allowedPaths: [...proposedPaths], maxRisk: chosenRisk };
      g0Source = 'interactive-user';
    }
    const g0Receipt: G0Receipt = {
      version: 1,
      receiptId: randomUUID(),
      workflowId: chosen.loaded.id,
      definitionDigest: chosen.loaded.definitionDigest,
      goal: frozenGoal,
      risk: chosenRisk,
      target: resolvedTarget,
      requestedPaths: normalizedRequestedPaths,
      allowedPaths: [...preauth.allowedPaths],
      root,
      decision: 'approve',
      source: g0Source,
      approvedAt: new Date().toISOString(),
      planDigest,
      ...(roleDigests === undefined ? {} : { roleDigests }),
    };
    const intent = definition.delivery === 'code'
      ? 'code-change'
      : definition.delivery === 'document'
        ? (resolvedTarget === 'project-file' ? 'deliver-document-file' : 'deliver-document-response')
        : (definition.id === 'review' ? 'review' : 'report');
    const goalSnapshot: GoalSnapshot = {
      goal: frozenGoal,
      intent,
      delivery: definition.delivery,
      target: resolvedTarget,
      requestedPaths: normalizedRequestedPaths,
      source: targetResolution.source,
      reason: targetResolution.reason,
      risk: chosenRisk,
      scope: { root, allowedPaths: [...preauth.allowedPaths] },
      revision: 1,
      definitionDigest: chosen.loaded.definitionDigest,
      planDigest,
    };
    const createRun = (
      worktree?: { path: string; baseOid: string },
      workspaceRef?: { workspaceId: string; generation: number },
    ): ActivationResult | Promise<ActivationResult> => {
      const ownership = ownershipError();
      if (ownership !== undefined) return { ok: false, reason: ownership };
      activeRun = engine.create({
        sessionId: admission.sessionId,
        goal: frozenGoal,
        loaded: { id: chosen.loaded.id, definition },
        risk: chosenRisk,
        root,
        allowedPaths: preauth.allowedPaths,
        ...(resolvedTarget === 'project-file' ? { target: 'project-file' as const } : {}),
        requestedPaths: normalizedRequestedPaths,
        goalSnapshot,
        g0Receipt,
        ...(roleDigests === undefined ? {} : { roleDigests }),
        ...(worktree === undefined ? {} : { worktree }),
        ...(workspaceRef === undefined ? {} : { workspaceRef }),
        admissionId: admission.admissionId,
      });
      selectedTarget = undefined;
      const firstStage = activeRun.stages.find((entry) => entry.id === activeRun?.cursor.stageId);
      const requiresAdvance = firstStage !== undefined && !(firstStage.kind === 'agent' && firstStage.agent === 'main') && !(firstStage.kind === 'task-loop' && firstStage.strategy === 'inline');
      const finish = (): ActivationResult => {
        emitProjection(ctx);
        return { ok: true, run: activeRun!, stagePrompt: stagePrompt ?? '' };
      };
      if (!requiresAdvance) {
        stagePrompt = stagePromptOf(activeRun);
        return finish();
      }
      return engine.advance(activeRun).then((advanced) => {
        const ownership = ownershipError(advanced.run.id);
        if (ownership !== undefined) return { ok: false as const, reason: ownership };
        activeRun = advanced.run;
        stagePrompt = promptForStage(activeRun, advanced);
        return finish();
      });
    };
    const needsWorkspace = compiledPreview.effectiveStrategy === 'serial-sdd';
    if (!needsWorkspace) return createRun();
    if (workspacePort === undefined) return { ok: false, reason: 'managed workspace unavailable for serial-sdd workflow' };
    try {
      const head = execFileSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], { encoding: 'utf8' }).trim();
      const operationId = randomUUID();
      const intent: Record<string, unknown> & { operationId: string } = { operationId, root, head, state: 'opening', createdAt: new Date().toISOString() };
      writeWorkspaceIntent(deps.agentDir, intent);
      if (process.env.R4_WORKSPACE_DEBUG) appendDebug(`${JSON.stringify({ opening: root, head, operationId })}\n`);
      return workspacePort.open(root, head, operationId).then(async (ws) => {
        const ownership = ownershipError();
        if (ownership !== undefined) {
          try { await workspacePort.close?.({ operationId: randomUUID(), ref: ws.workspaceRef, disposition: 'retain' }); } catch { /* best effort cleanup for superseded activation */ }
          return { ok: false as const, reason: ownership };
        }
        intent.state = 'opened';
        intent.path = ws.path;
        intent.workspaceRef = ws.workspaceRef;
        writeWorkspaceIntent(deps.agentDir, intent);
        if (process.env.R4_WORKSPACE_DEBUG) appendDebug(`${JSON.stringify({ opened: ws })}\n`);
        try {
          const created = await Promise.resolve(createRun({ path: ws.path, baseOid: ws.baseOid }, ws.workspaceRef));
          intent.state = 'active';
          intent.runId = activeRun?.id;
          writeWorkspaceIntent(deps.agentDir, intent);
          return created;
        } catch (error) {
          intent.state = 'cleanup_pending';
          intent.reason = error instanceof Error ? error.message : String(error);
          writeWorkspaceIntent(deps.agentDir, intent);
          throw error;
        }
      }).catch((error) => {
        if (intent.state !== 'cleanup_pending') {
          intent.state = 'cleanup_pending';
          intent.reason = error instanceof Error ? error.message : String(error);
          writeWorkspaceIntent(deps.agentDir, intent);
        }
        return { ok: false, reason: `managed workspace unavailable: ${error instanceof Error ? error.message : String(error)}` };
      });
    } catch (error) {
      return { ok: false, reason: `G0 git/workspace error: ${error instanceof Error ? error.message : String(error)}` };
    }
  };

  const runIsUnresolved = (run: ManagedRun | undefined): boolean => run !== undefined && run.status !== 'completed' && run.status !== 'cancelled';
  const latestUnresolvedRun = (): { run: ManagedRun; id: string } | undefined => {
    let latest: { run: ManagedRun; id: string; updatedAt: number } | undefined;
    for (const id of engine.runIds()) {
      try {
        const run = engine.load(id);
        if (run === undefined) continue;
        const legacy = legacyRunProblem(run);
        if (legacy !== undefined) {
          const raw = run as unknown as Record<string, unknown>;
          const status = typeof raw.status === 'string' ? raw.status : 'unknown';
          if (status === 'completed' || status === 'cancelled') continue;
          if (status === 'blocked' && typeof raw.blockReason === 'string' && raw.blockReason.startsWith('LEGACY_RUN_EXPLICIT_RESTART_REQUIRED')) continue;
          if (typeof raw.sessionId === 'string' && raw.sessionId !== sessionId) continue;
          const updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : 0;
          if (latest === undefined || updatedAt > latest.updatedAt) latest = { run, id, updatedAt };
          continue;
        }
        if (run.sessionId !== sessionId || !runIsUnresolved(run)) continue;
        if (latest === undefined || run.updatedAt > latest.updatedAt) latest = { run, id, updatedAt: run.updatedAt };
      } catch { /* corrupt run requires explicit recovery */ }
    }
    return latest === undefined ? undefined : { run: latest.run, id: latest.id };
  };
  const activeRunIsOpen = (): boolean => runIsUnresolved(activeRun);
  const autoNativeRouted = (): boolean => selection.kind === 'auto' && currentRequest !== undefined && autoNativeRequest === currentRequest.id && !activeRunIsOpen();
  const activeRunBlocked = (): boolean => activeRun !== undefined && activeRun.status === 'blocked';
  const guardActive = (): boolean => executionConstraint === 'plan' || explicitUseGuard || ((selection.kind === 'auto' || selection.kind === 'pinned') && !autoNativeRouted()) || activeRunIsOpen();
  const needsWorkflowTool = (): boolean => selection.kind !== 'native' || activeRunIsOpen() || pendingUse !== undefined;
  const syncToolVisibility = async (): Promise<void> => {
    if (typeof pi.getActiveTools !== 'function' || typeof pi.setActiveTools !== 'function') return;
    const active = pi.getActiveTools();
    const next = new Set(active);
    const setTool = (name: string, need: boolean): void => { if (need) next.add(name); else next.delete(name); };
    setTool('workflow', needsWorkflowTool());
    setTool(RESEARCH_READ_TOOL, guardActive() && (selection.kind !== 'native' || executionConstraint === 'plan' || activeRunIsOpen()));
    const nextList = [...next];
    if (nextList.length !== active.length || nextList.some((name, index) => name !== active[index])) await pi.setActiveTools(nextList);
  };
  const pinnedMismatchReason = (definition: ManagedDefinition, goal: string): string | undefined => {
    const text = goal.toLowerCase();
    const codeIntent = /(implement|fix|bug|refactor|optimi[sz]e|code change|feature|feature work|api|修复|实现|重构|性能|缺陷|代码|新功能|功能开发)/iu.test(text);
    const docIntent = /(write|article|essay|document|draft|文章|写作|文档|稿件)/iu.test(text);
    const investigationIntent = /(investigat|research|调查|排查|研究|核实事实)/iu.test(text);
    const reviewIntent = /(review|audit|审查|评审)/iu.test(text);
    if (definition.delivery === 'code' && docIntent && !codeIntent) return 'pinned code workflow does not match document intent';
    if (definition.delivery === 'code' && investigationIntent && !codeIntent) return 'pinned code workflow does not match investigation intent';
    if (definition.delivery === 'document' && codeIntent && !docIntent) return 'pinned document workflow does not match code change intent';
    if (definition.delivery === 'report' && definition.access === 'read-only' && codeIntent && !reviewIntent && !investigationIntent) return 'pinned read-only workflow does not match code change intent';
    if (definition.id === 'investigation' && docIntent && !investigationIntent && !reviewIntent) return 'pinned investigation workflow does not match document intent';
    if (definition.id === 'review' && docIntent && !reviewIntent) return 'pinned review workflow does not match document intent';
    return undefined;
  };
  pi.on('session_start', async (_event, ctx) => {
    activeCtx = ctx;
    const nextSessionId = ctx.sessionManager?.getSessionId?.() ?? sessionId;
    if (nextSessionId !== sessionId) {
      activeRun = undefined;
      stagePrompt = undefined;
      clearHud(ctx);
      pendingUse = undefined;
      pendingGoal = undefined;
      selectedTarget = undefined;
      selectedRisk = undefined;
      explicitUseGuard = false;
    }
    sessionId = nextSessionId;
    sessionGeneration += 1;
    const recoveryGuard = currentSessionSnapshot();
    seenRequestIdentities.clear();
    currentRequest = undefined;
    autoNativeRequest = undefined;
    pendingGoal = undefined;
    explicitUseGuard = false;
    rebuild(ctx);
    if (activeRun === undefined) {
      const candidate = latestUnresolvedRun();
      if (candidate !== undefined) {
        const legacy = legacyRunProblem(candidate.run);
        if (legacy !== undefined) {
          notify(ctx, `legacy workflow run blocked run=${candidate.id} reason=${legacy}; explicit restart required`, 'error');
          try { await engine.recover(candidate.id); } catch { /* legacy state stays non-resumable */ }
          if (!sessionStillCurrent(recoveryGuard)) return undefined;
        } else {
          let restoredRun = candidate.run;
          if (restoredRun.status === 'finalizing' || (restoredRun.status === 'blocked' && restoredRun.finalize !== undefined) || (restoredRun.status === 'running' && (restoredRun.inflight !== undefined || restoredRun.pendingLease !== undefined))) {
            try {
              const recovered = await engine.recover(candidate.id);
              if (!sessionStillCurrent(recoveryGuard) || recovered.run.sessionId !== sessionId) return undefined;
              restoredRun = recovered.run;
              if (recovered.action === 'blocked') notify(ctx, `workflow recover blocked run=${candidate.id} reason=${recovered.reason ?? restoredRun.blockReason ?? 'unknown'}`, 'error');
            } catch (error) {
              if (!sessionStillCurrent(recoveryGuard)) return undefined;
              notify(ctx, `workflow recover failed run=${candidate.id} reason=${error instanceof Error ? error.message : String(error)}`, 'error');
            }
          }
          if (!sessionStillCurrent(recoveryGuard) || restoredRun.sessionId !== sessionId) return undefined;
          activeRun = restoredRun;
          stagePrompt = isPendingResponseDelivery(restoredRun) ? pendingDeliveryPrompt(restoredRun) : stagePromptOf(restoredRun);
        }
      }
    }
    if (activeRun !== undefined) emitProjection(ctx);
    else updateHud(ctx);
    await syncToolVisibility();
    return undefined;
  });
  pi.on('session_tree', async (_event: unknown, ctx?: V3HostContext) => {
    if (ctx !== undefined) activeCtx = ctx;
    sessionGeneration += 1;
    currentRequest = undefined;
    autoNativeRequest = undefined;
    pendingGoal = undefined;
    explicitUseGuard = false;
    managedObligation = undefined;
    // 切换分支后不把旧分支 Run 自动注入新分支；需要恢复时由用户显式 recover。
    activeRun = undefined;
    stagePrompt = undefined;
    pendingDeliveryCandidate = undefined;
    if (ctx !== undefined) clearHud(ctx);
    await syncToolVisibility();
    return undefined;
  });
  pi.on('input', (event: any, ctx: V3HostContext) => {
    activeCtx = ctx;
    const source = String(event?.source ?? 'unknown');
    const streaming = event?.streamingBehavior;
    if (source !== 'interactive' && source !== 'rpc') { currentRequest = undefined; return undefined; }
    if (streaming === 'steer' || streaming === 'followUp') {
      currentRequest = { id: currentRequest?.id ?? requestSequence, source, streaming: true };
      return undefined;
    }
    const explicitIdentityRaw = event?.requestId ?? event?.id ?? event?.messageId ?? event?.message?.id;
    let identity: string | undefined;
    if (typeof explicitIdentityRaw === 'string' && explicitIdentityRaw.length > 0) {
      identity = `explicit:${explicitIdentityRaw}`;
    } else if (typeof ctx?.sessionManager?.getLeafId === 'function') {
      let leafRaw: string | null | undefined;
      try { leafRaw = ctx.sessionManager.getLeafId(); } catch { leafRaw = undefined; }
      if (leafRaw === null || typeof leafRaw === 'string') {
        const leafKey = typeof leafRaw === 'string' && leafRaw.length > 0 ? leafRaw : 'root';
        identity = `leaf:${sessionGeneration}:${leafKey}`;
      }
    }
    if (identity !== undefined) {
      const key = `${sessionId}:${identity}`;
      if (seenRequestIdentities.has(key)) {
        if (currentRequest !== undefined && currentRequest.consumed !== true && currentRequest.streaming !== true && currentRequest.identity === identity) {
          currentRequest = { ...currentRequest, source, text: typeof event?.text === 'string' ? event.text : undefined };
        }
        return undefined;
      }
      seenRequestIdentities.add(key);
      if (seenRequestIdentities.size > 256) { const first = seenRequestIdentities.values().next().value; if (first !== undefined) seenRequestIdentities.delete(first); }
    }
    requestSequence += 1;
    managedObligation = undefined;
    autoNativeRequest = undefined;
    explicitUseGuard = false;
    pinnedMismatchGuard = false;
    selectionBlockedGuard = false;
    pendingGoal = undefined;
    pendingDeliveryCandidate = undefined;
    currentRequest = { id: requestSequence, ...(identity === undefined ? {} : { identity }), source, consumed: false, trusted: identity !== undefined, text: typeof event?.text === 'string' ? event.text : undefined };
    return undefined;
  });
  pi.on('before_agent_start', (event: any, ctx: V3HostContext) => {
    activeCtx = ctx;
    if (event?.messageType !== 'user') return undefined;
    if (currentRequest === undefined || currentRequest.consumed === true || currentRequest.streaming === true || (currentRequest.source !== 'interactive' && currentRequest.source !== 'rpc')) return undefined;
    if (executionConstraint !== 'plan' && selection.kind === 'native' && pendingUse === undefined && !activeRunIsOpen()) return undefined;
    currentRequest.consumed = true;
    const base = typeof event?.systemPrompt === 'string' ? event.systemPrompt : '';
    try {
      if (executionConstraint === 'plan') {
        pendingUse = undefined;
        pendingGoal = undefined;
        return { systemPrompt: `${base}\n\n## Workflow Plan (read-only)\nOnly read-only inspection is allowed; writes and side effects are blocked.` };
      }
      if (activeRunIsOpen()) {
        pendingUse = undefined;
        pendingGoal = undefined;
        const context = buildContextSummary(activeRun!, 4096, 120).text;
        const activePrompt = isPendingResponseDelivery(activeRun) ? pendingDeliveryPrompt(activeRun) : stagePrompt ?? '';
        return { systemPrompt: `${base}\n\n## Workflow: ${activeRun!.workflowId} (active)\nrun=${activeRun!.id} stage=${activeRun!.cursor.stageId} step=${activeRun!.cursor.step}\n${context}\n${activePrompt}` };
      }
      if (currentRequest.trusted !== true) {
        const requestedUse = pendingUse !== undefined;
        pendingUse = undefined;
        pendingGoal = undefined;
        if (requestedUse) explicitUseGuard = true;
        if (selection.kind === 'native' && !requestedUse) return undefined;
        return { systemPrompt: `${base}\n\n## Workflow identity unavailable\nHost request identity is unavailable; workflow activation is blocked for this request. No run or write was started.` };
      }
      const clarificationText = currentRequest.text !== undefined && !currentRequest.text.startsWith('/') ? currentRequest.text.trim() : '';
      const awaitingClarification = pendingUse?.awaitingClarification === true && pendingUse.goal !== undefined;
      if (awaitingClarification) {
        pendingGoal = pendingUse!.goal;
      } else if (pendingUse?.goal !== undefined) {
        pendingGoal = clarificationText.length > 0 && !pendingUse.goal.includes(clarificationText) ? `${pendingUse.goal}\n${clarificationText}` : pendingUse.goal;
      } else if (currentRequest.text !== undefined && !currentRequest.text.startsWith('/')) pendingGoal = currentRequest.text;
      if (selection.kind === 'pinned' && pendingUse === undefined) {
        const pinned = snapshot.get(selection.workflowId);
        const goalText = pendingGoal ?? String((event as { prompt?: string }).prompt ?? '');
        if (pinned !== undefined) {
          const mismatch = pinnedMismatchReason(pinned.definition, goalText);
          if (mismatch !== undefined) { pinnedMismatchGuard = true; pendingGoal = undefined; return { systemPrompt: `${base}\n\n## Workflow pinned mismatch\n${mismatch}. Clarify the task or run /workflow pin <id>; no run or write was started.` }; }
        }
      }
      if (selection.kind === 'auto' && pendingUse === undefined && !activeRunIsOpen()) {
        const autoGoalText = pendingGoal ?? currentRequest.text ?? String((event as { prompt?: string }).prompt ?? '');
        const obligationReason = autoGoalText.length > 0 ? autoNativeBlockReason(autoGoalText) : undefined;
        if (autoGoalText.length > 0 && obligationReason === undefined) {
          autoNativeRequest = currentRequest.id;
          pendingGoal = undefined;
          managedObligation = undefined;
          return undefined;
        }
        if (autoGoalText.length > 0 && obligationReason !== undefined) {
          managedObligation = { requestId: currentRequest.id, goal: autoGoalText, reason: obligationReason, sideEffect: false };
        }
      }
      if (pendingUse !== undefined) explicitUseGuard = true;
      let trustedGoal = pendingGoal ?? pendingUse?.goal ?? currentRequest.text;
      const chosen = activeSelection();
      if (chosen === undefined) {
        if (selection.kind !== 'auto') { selectionBlockedGuard = true; pendingGoal = undefined; return { systemPrompt: `${base}\n\n## Workflow: ${selection.kind}\nNo runnable selection; no managed workflow started.` }; }
        const catalog = snapshot.catalog().map((entry) => `${entry.id}:${entry.access}:${entry.name}:${entry.description}`).join(', ').slice(0, 2000);
        pendingGoal = undefined;
        return { systemPrompt: `${base}\n\n## Workflow Auto routing\nNative tools (read/bash/write/task/skills/MCP) remain available and are governed by Pi and external permission extensions. Use workflow.select when you want to enter a managed workflow; before advancing a managed workflow deliverable, select the appropriate managed workflow. Only explicit ordinary non-write requests may select workflowId=native; complex or write-intent goals must select a managed workflow. Available workflows: ${catalog}` };
      }
      const goal = pendingGoal ?? String((event as { prompt?: string }).prompt ?? 'workflow goal');
      pendingGoal = undefined;
      let targetOverride: TargetResolution | undefined;
      let activationGoal = goal;
      if (awaitingClarification && clarificationText.length > 0 && pendingUse?.goal !== undefined) {
        const mergedGoal = pendingUse.goal.includes(clarificationText) ? pendingUse.goal : `${pendingUse.goal}\n${clarificationText}`;
        pendingUse = { ...pendingUse, goal: mergedGoal };
        activationGoal = mergedGoal;
        trustedGoal = mergedGoal;
        const clarificationResolution = resolveTarget({
          goal: clarificationText,
          definition: chosen.definition,
          ...(selectedTarget === undefined ? {} : { explicitTarget: selectedTarget }),
        });
        const projectFileDeclared = chosen.definition.targets?.includes('project-file') === true;
        const standalonePaths = extractFileLikeTokens(clarificationText);
        const explicitResponseIntent = /(?:直接回复|不用保存|不要保存|不需要保存|仅回复|只在对话|不落盘|不生成文件|^\s*response\s*$|no\s+file|without\s+saving|do\s+not\s+save|don't\s+save)/iu.test(clarificationText);
        const cleanedClarification = clarificationText.trim().replace(/^[\s"'`]+|[\s"'`、，。；;！!]+$/gu, '');
        const standalonePathOnly = standalonePaths.length === 1
          && cleanedClarification === standalonePaths[0]
          && projectFileDeclared
          && /(?:\.[A-Za-z][A-Za-z0-9]{0,7}$|\/)/u.test(standalonePaths[0]!);
        if (selectedTarget !== undefined) {
          targetOverride = clarificationResolution;
        } else if (clarificationResolution.target === 'project-file' && clarificationResolution.error === undefined && !clarificationResolution.requiresClarification && !clarificationResolution.ambiguous && clarificationResolution.requestedPaths.length > 0) {
          targetOverride = clarificationResolution;
        } else if (explicitResponseIntent && clarificationResolution.target === 'response' && !clarificationResolution.requiresClarification) {
          targetOverride = clarificationResolution;
        } else if (standalonePathOnly) {
          targetOverride = {
            target: 'project-file',
            source: 'natural-language',
            reason: `clarification path: ${standalonePaths[0]}`,
            requestedPaths: [standalonePaths[0]!],
            ambiguous: false,
            requiresClarification: false,
            candidates: ['response', 'project-file'],
          };
        }
      }
      const outcome = activateManagedSelection(chosen, activationGoal, ctx, trustedGoal ?? activationGoal, undefined, targetOverride);
      const render = async (result: ActivationResult): Promise<{ systemPrompt: string }> => {
        if (result.ok) {
          pendingUse = undefined;
          explicitUseGuard = false;
          managedObligation = undefined;
          await syncToolVisibility();
          return { systemPrompt: `${base}\n\n## Workflow: ${chosen.definition.id} (${chosen.source})\nrun=${result.run.id} stage=${result.run.cursor.stageId} step=${result.run.cursor.step}\n${result.stagePrompt}` };
        }
        if (result.reason.startsWith('TARGET_CLARIFICATION_REQUIRED:') || result.reason.startsWith('REQUESTED_PATH_OUTSIDE_ROOT:')) {
          pendingUse = { workflowId: pendingUse?.workflowId ?? chosen.loaded.id, goal: pendingUse?.goal ?? activationGoal, awaitingClarification: true };
        } else {
          pendingUse = undefined;
        }
        selectionBlockedGuard = true;
        await syncToolVisibility();
        return { systemPrompt: `${base}\n\n## Workflow: ${chosen.definition.id}\n${result.reason}` };
      };
      return outcome.then(render);
    } catch (error) {
      selectionBlockedGuard = true;
      return { systemPrompt: `${base}\n\n## Workflow: blocked\n${error instanceof Error ? error.message : String(error)}` };
    }
  });
  const pendingResponseDeliveryRun = (): ManagedRun | undefined => isPendingResponseDelivery(activeRun) ? activeRun : undefined;
  pi.on('message_end', (event: any, ctx?: V3HostContext) => {
    if (ctx !== undefined) activeCtx = ctx;
    const message = event?.message;
    if (message?.role === 'assistant' && Array.isArray(message.content)) {
      const calls = message.content.filter((part: any) => part?.type === 'toolCall' || part?.type === 'tool_call');
      batchHasSelect = calls.some((call: any) => call?.name === 'workflow' && (call.arguments?.action === 'select' || call.arguments?.action === 'submit'));
      batchHasNativeSideEffect = calls.some((call: any) => {
        const name = String(call?.name ?? '');
        return name !== 'workflow' && !READ_ONLY_TOOLS.has(name);
      });
      const pending = pendingResponseDeliveryRun();
      if (pending !== undefined) {
        const textContent = message.content.filter((part: any) => part?.type === 'text' && typeof part.text === 'string').map((part: any) => String(part.text)).join('\n').trim();
        const normalizedTextContent = textContent.replace(/\r\n/gu, '\n');
        const rawBody = finalCopyBodyOf(pending);
        const expectedBody = rawBody === undefined ? undefined : rawBody.replace(/\r\n/gu, '\n').trim();
        const sideEffectingCalls = calls.filter((call: any) => {
          const name = String(call?.name ?? '');
          return !WORKFLOW_TOOLS.has(name) && !READ_ONLY_TOOLS.has(name);
        });
        const stopReason = typeof message.stopReason === 'string' ? message.stopReason : undefined;
        const aborted = message.aborted === true || stopReason === 'aborted' || stopReason === 'error';
        const allowedStop = stopReason === undefined || stopReason === '' || ['stop', 'end_turn', 'stop_sequence'].includes(stopReason);
        const contentMatches = expectedBody === undefined || normalizedTextContent === expectedBody;
        const visibleFinal = sideEffectingCalls.length === 0;
        if (visibleFinal && textContent.length > 0) {
          let leafId: string | undefined;
          try { leafId = ctx?.sessionManager?.getLeafId?.() ?? undefined; } catch { leafId = undefined; }
          const failureReason = aborted
            ? 'DELIVERY_ABORTED'
            : !allowedStop ? `DELIVERY_STOP_REASON:${stopReason}`
              : !contentMatches ? 'RESPONSE_CONTENT_MISMATCH'
                : undefined;
          const hasSessionPersistenceApi = typeof ctx?.sessionManager?.getBranch === 'function' || typeof ctx?.sessionManager?.getEntries === 'function';
          if (failureReason !== undefined) {
            const messageRef = typeof message.id === 'string' && message.id.length > 0 ? message.id : leafId !== undefined ? `leaf:${leafId}` : `session:${sessionId}:assistant`;
            const updated = engine.recordResponseDelivery(pending.id, { text: textContent, messageRef, delivered: false, reason: failureReason, ...(stopReason === undefined ? {} : { stopReason }) });
            if (updated !== undefined) activeRun = updated;
            if (ctx !== undefined) emitProjection(ctx);
            void syncToolVisibility();
            if (updated?.status === 'blocked' && ctx !== undefined) notify(ctx, updated.blockReason ?? 'response delivery failed', 'error');
          } else if (hasSessionPersistenceApi) {
            // 真实 Pi 宿主：message_end 只是候选，等 assistant entry 真正持久化后再封存交付。
            pendingDeliveryCandidate = {
              runId: pending.id,
              text: textContent,
              normalizedText: normalizedTextContent,
              ...(stopReason === undefined ? {} : { stopReason }),
              ...(leafId === undefined ? {} : { leafId }),
              sessionId,
              createdAt: Date.now(),
            };
          } else {
            const messageRef = typeof message.id === 'string' && message.id.length > 0
              ? message.id
              : typeof message.entryId === 'string' && message.entryId.length > 0
                ? message.entryId
                : leafId !== undefined && leafId.length > 0 ? `leaf:${leafId}` : `session:${sessionId}:assistant`;
            const updated = engine.recordResponseDelivery(pending.id, { text: textContent, messageRef, delivered: true, ...(stopReason === undefined ? {} : { stopReason }) });
            if (updated !== undefined) activeRun = updated;
            if (ctx !== undefined) emitProjection(ctx);
            void syncToolVisibility();
            if (updated?.status === 'blocked' && ctx !== undefined) notify(ctx, updated.blockReason ?? 'response delivery failed', 'error');
          }
        }
      }
    }
    return undefined;
  });
  const verifyPendingCustomReport = (ctx?: V3HostContext): boolean => {
    if (pendingCustomReport === undefined || activeRun?.id !== pendingCustomReport.runId) return false;
    const report = pendingCustomReport;
    let entryId: string | undefined;
    try {
      const manager = ctx?.sessionManager;
      const entries = typeof manager?.getBranch === 'function' ? manager.getBranch() : typeof manager?.getEntries === 'function' ? manager.getEntries() : [];
      const boundary = report.beforeLeaf === undefined ? -1 : entries.findIndex((entry: any) => entry?.id === report.beforeLeaf);
      for (const entry of entries.slice(boundary + 1) as any[]) {
        const content = typeof entry?.content === 'string' ? entry.content : Array.isArray(entry?.content) ? entry.content.map((part: any) => typeof part?.text === 'string' ? part.text : '').join('') : '';
        if (entry?.customType === 'workflow-report-delivery' && content === report.body && typeof entry?.id === 'string') entryId = entry.id;
      }
    } catch { entryId = undefined; }
    if (entryId === undefined) return false;
    const updated = engine.recordResponseDelivery(activeRun.id, { text: report.body, messageRef: entryId, delivered: true, stopReason: 'stop' });
    if (updated !== undefined) activeRun = updated;
    pendingCustomReport = undefined;
    if (ctx !== undefined) emitProjection(ctx);
    void syncToolVisibility();
    return true;
  };
  pi.on('turn_end', (_event: unknown, ctx?: V3HostContext) => { verifyPendingCustomReport(ctx); });
  pi.on('agent_settled', (_event: unknown, ctx?: V3HostContext) => {
    if (ctx !== undefined) activeCtx = ctx;
    batchHasSelect = false;
    batchHasNativeSideEffect = false;
    if (pendingCustomReport !== undefined && activeRun?.id === pendingCustomReport.runId) {
      const report = pendingCustomReport;
      let entryId: string | undefined;
      try {
        const manager = ctx?.sessionManager;
        const entries = typeof manager?.getBranch === 'function' ? manager.getBranch() : typeof manager?.getEntries === 'function' ? manager.getEntries() : [];
        const boundary = report.beforeLeaf === undefined ? -1 : entries.findIndex((entry: any) => entry?.id === report.beforeLeaf);
        for (const entry of entries.slice(boundary + 1) as any[]) {
          const msg = entry?.message ?? entry;
          const content = typeof msg?.content === 'string' ? msg.content : Array.isArray(msg?.content) ? msg.content.map((part: any) => typeof part?.text === 'string' ? part.text : '').join('') : '';
          if ((entry?.customType === 'workflow-report-delivery' || msg?.customType === 'workflow-report-delivery') && content === report.body && typeof entry?.id === 'string') {
            entryId = entry.id;
          }
        }
      } catch { entryId = undefined; }
      if (entryId !== undefined) {
        const updated = engine.recordResponseDelivery(activeRun.id, { text: report.body, messageRef: entryId, delivered: true, stopReason: 'stop' });
        if (updated !== undefined) activeRun = updated;
        pendingCustomReport = undefined;
        if (ctx !== undefined) emitProjection(ctx);
        void syncToolVisibility();
      }
    }
    if (managedObligation !== undefined && !activeRunIsOpen()) {
      const reason = managedObligation.reason;
      const obligation = managedObligation;
      managedObligation = undefined;
      if (ctx !== undefined) {
        notify(ctx, `Workflow UNVERIFIED: managed-required request (${reason}) completed without selecting a managed workflow: ${obligation.goal.slice(0, 200)}`, 'error');
        ctx.ui?.setStatus?.('workflow', 'UNVERIFIED · managed workflow not selected');
      }
    }
    const pending = pendingResponseDeliveryRun();
    if (pending !== undefined) {
      const candidate = pendingDeliveryCandidate !== undefined && pendingDeliveryCandidate.runId === pending.id ? pendingDeliveryCandidate : undefined;
      pendingDeliveryCandidate = undefined;
      let updated: ManagedRun | undefined;
      if (candidate !== undefined) {
        const eventSessionId = (() => { try { return ctx?.sessionManager?.getSessionId?.() ?? sessionId; } catch { return sessionId; } })();
        if (eventSessionId !== candidate.sessionId) {
          updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: '', delivered: false, reason: 'DELIVERY_FOREIGN_SESSION' });
        } else {
          const persisted = persistedAssistantEntry(ctx, candidate.normalizedText, candidate.leafId);
          const allowedStop = candidate.stopReason === undefined || ['stop', 'end_turn', 'stop_sequence'].includes(candidate.stopReason);
          const persistedStop = persisted.stopReason;
          const persistedStopAllowed = persistedStop !== undefined && ['stop', 'end_turn', 'stop_sequence'].includes(persistedStop);
          const persistedText = persisted.text?.replace(/\r\n/gu, '\n');
          if (persisted.id === undefined) {
            updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: '', delivered: false, reason: 'DELIVERY_PERSISTED_ENTRY_MISSING' });
          } else if (persistedText !== candidate.normalizedText) {
            updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: persisted.id, delivered: false, reason: 'DELIVERY_PERSISTED_ENTRY_MISMATCH' });
          } else if (!allowedStop || !persistedStopAllowed) {
            updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: persisted.id, delivered: false, reason: 'DELIVERY_PERSISTED_STOP_REASON_INVALID', ...(persistedStop === undefined ? {} : { stopReason: persistedStop }) });
          } else {
            updated = engine.recordResponseDelivery(pending.id, { text: persistedText, messageRef: persisted.id, delivered: true, stopReason: persistedStop });
          }
        }
      } else {
        updated = engine.recordResponseDelivery(pending.id, { text: '', messageRef: `session:${sessionId}:no-visible-response`, delivered: false, reason: 'NO_VISIBLE_ASSISTANT_MESSAGE' });
      }
      if (updated !== undefined) activeRun = updated;
      if (ctx !== undefined) emitProjection(ctx);
      if (updated?.status === 'blocked' && ctx !== undefined) notify(ctx, updated.blockReason ?? 'response delivery failed', 'error');
      void syncToolVisibility();
    }
    return undefined;
  });
  const autoSelectionPending = (): boolean => selection.kind === 'auto' && !autoNativeRouted() && !activeRunIsOpen() && executionConstraint !== 'plan';
  const toolCapabilityDecision = (name: string) => classifyToolCapability({
    toolName: name,
    planMode: executionConstraint === 'plan',
    autoPending: autoSelectionPending(),
    explicitUseGuard,
    workflowStateBlocked: pinnedMismatchGuard || selectionBlockedGuard || activeRunBlocked(),
    readOnlyTools: READ_ONLY_TOOLS,
    planReadOnlyTools: PLAN_READ_ONLY_TOOLS,
  });
  pi.on('tool_call', (event: any, ctx?: V3HostContext) => {
    if (ctx !== undefined) activeCtx = ctx;
    const name = String(event?.toolName ?? '');
    if (WORKFLOW_TOOLS.has(name) || READ_ONLY_TOOLS.has(name)) return undefined;
    if (managedObligation !== undefined && !activeRunIsOpen()) managedObligation.sideEffect = true;
    const decision = toolCapabilityDecision(name);
    if (executionConstraint === 'plan') {
      if (!decision.allowed) return { block: true, reason: `v3 workflow guard: ${decision.reason ?? `tool ${name} is not allowed in current workflow state`}` };
      if (name === RESEARCH_READ_TOOL) {
        const input = event?.input;
        const url = input !== null && typeof input === 'object' ? (input as Record<string, unknown>).url : undefined;
        if (typeof url !== 'string' || !isPublicResearchUrl(url)) return { block: true, reason: 'v3 workflow guard: research_read requires a public http(s) URL' };
        return undefined;
      }
      if (RESEARCH_TOOLS.has(name)) {
        if (name === 'surf_oracle_ask') {
          const input = event?.input;
          if (input === null || typeof input !== 'object' || Array.isArray(input)) return { block: true, reason: 'v3 workflow guard: surf_oracle_ask requires an object input' };
          const record = input as Record<string, unknown>;
          if (typeof record.prompt !== 'string' || record.prompt.trim().length === 0) return { block: true, reason: 'v3 workflow guard: surf_oracle_ask requires a prompt' };
          for (const key of Object.keys(record)) {
            if (!SURF_ORACLE_ALLOWED_KEYS.has(key)) return { block: true, reason: `v3 workflow guard: surf_oracle_ask does not allow field ${key} in research mode` };
          }
        }
        return undefined;
      }
      return undefined;
    }
    if (canWriteInline() && (name === 'write' || name === 'edit' || name === 'hashline' || name === 'apply_edit')) {
      const blocked = inlineWriteBlocked(event?.input);
      if (blocked !== undefined) return blocked;
    }
    return undefined;
  });
  pi.on('tool_result', (event: any, ctx?: V3HostContext) => {
    if (ctx !== undefined) activeCtx = ctx;
    if (event?.isError !== true) recordUrlsFromToolResult(event);
    return undefined;
  });
  pi.on('user_bash', (event: any, ctx?: V3HostContext) => {
    if (ctx !== undefined) activeCtx = ctx;
    if (managedObligation !== undefined && !activeRunIsOpen()) managedObligation.sideEffect = true;
    const decision = toolCapabilityDecision('bash');
    if (decision.allowed) return undefined;
    return { result: { output: `Blocked: ${decision.reason ?? 'workflow guard is active'}`, exitCode: 1, cancelled: true, truncated: false } };
  });

  const notify = (ctx: V3HostContext, message: string, type: 'info' | 'error' = 'info') => { ctx.ui?.notify?.(message, type); };
  const cancelRunWithDisposition = async (ctx: V3HostContext, reason: string): Promise<boolean> => {
    if (activeRun === undefined) return false;
    const guard = currentSessionSnapshot();
    const runId = activeRun.id;
    const result = await engine.cancelWithWorkspace(activeRun, reason);
    if (!sessionStillCurrent(guard) || activeRun?.id !== runId) {
      notify(ctx, `cancel result ignored run=${runId} reason=SESSION_CHANGED`, 'error');
      return false;
    }
    activeRun = result.run;
    stagePrompt = undefined;
    if (result.action !== 'cancelled') {
      notify(ctx, `cancel blocked run=${activeRun.id} reason=${result.reason ?? activeRun.blockReason ?? 'reconcile_required'}`, 'error');
      emitProjection(ctx);
      return false;
    }
    if (activeRun.workspaceRef !== undefined) {
      const dir = path.join(deps.agentDir, 'workflows', 'v3', 'workspace-dispositions');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(dir, `${activeRun.id}.json`), JSON.stringify({ runId: activeRun.id, workspaceRef: activeRun.workspaceRef, workspaceClosed: activeRun.workspaceClosed, root: activeRun.root, disposition: activeRun.workspaceClosed?.disposition ?? 'retain', reason, recordedAt: new Date().toISOString() }, null, 2));
    }
    emitProjection(ctx);
    return true;
  };
  const confirmModeSwitch = async (ctx: V3HostContext, action: string): Promise<boolean> => {
    if (!activeRunIsOpen()) return true;
    const message = `Active run ${activeRun!.id} (${activeRun!.workflowId}) must be paused/cancelled before ${action}`;
    const cancelAndContinue = async (): Promise<boolean> => {
      const cancelled = await cancelRunWithDisposition(ctx, 'user_mode_switch');
      if (!cancelled) return false;
      await syncToolVisibility();
      return true;
    };
    const hasUI = ctx.hasUI !== false;
    if (hasUI && typeof ctx.ui?.select === 'function') {
      const choice = await ctx.ui.select(message, ['cancel active run and continue', 'keep current mode']);
      if (choice !== 'cancel active run and continue') { notify(ctx, `${message}; kept current mode.`, 'error'); return false; }
      return cancelAndContinue();
    }
    if (hasUI && typeof ctx.ui?.confirm === 'function') {
      const ok = await ctx.ui.confirm(message, 'Cancel the active run and continue?');
      if (!ok) { notify(ctx, `${message}; kept current mode.`, 'error'); return false; }
      return cancelAndContinue();
    }
    notify(ctx, `${message}; run /workflow cancel first.`, 'error');
    return false;
  };
  pi.registerCommand('workflow', {
    description: 'v3 workflow selector/status/use/pin/auto/plan/off/on/reload/inspect/doctor',
    async handler(rawArgs, ctx) {
      activeCtx = ctx;
      const [command = 'status', ...rest] = String(rawArgs ?? '').trim().split(/\s+/u).filter(Boolean);
      try {
        if (command === 'status' || command === 'selector') { notify(ctx, statusLine(ctx)); return; }
        if (command === 'show' || command === 'history') {
          const requestedId = rest[0];
          let statusUnavailable = false;
          const findRun = (): ManagedRun | undefined => {
            if (requestedId !== undefined) {
              try {
                const loaded = engine.load(requestedId);
                if (loaded === undefined) return undefined;
                if (loaded.sessionId !== sessionId) return undefined;
                return loaded;
              } catch { statusUnavailable = true; return undefined; }
            }
            if (activeRun !== undefined && activeRun.sessionId === sessionId) return activeRun;
            let latest: ManagedRun | undefined;
            for (const id of engine.runIds()) {
              try {
                const candidate = engine.load(id);
                if (candidate === undefined) continue;
                if (candidate.sessionId !== sessionId) continue;
                if (latest === undefined || candidate.updatedAt > latest.updatedAt) latest = candidate;
              } catch { /* corrupt runs need explicit recovery */ }
            }
            return latest;
          };
          const run = findRun();
          if (run === undefined) {
            if (statusUnavailable && command === 'show') { notify(ctx, 'Workflow status unavailable', 'error'); return; }
            if (command === 'show') { notify(ctx, 'No active workflow.'); return; }
            notify(ctx, `history unavailable: ${requestedId ?? 'no runs'}`, 'error');
            return;
          }
          let flow: FlowV320;
          try { flow = buildFlowV320(run, snapshot.revision); } catch (error) {
            notify(ctx, `Workflow status unavailable${error instanceof Error ? `: ${error.message}` : ''}`, 'error');
            return;
          }
          const entries = historyEntriesOf(run);
          if (ctx.mode === 'tui' && typeof ctx.ui?.custom === 'function') {
            const controller = new WorkflowUiController(activeRun !== undefined && run.id === activeRun.id ? { ...flow, seq: projectionSeq } : flow, { coalesceMs: 30, profile: uiProfile() });
            controller.state.history = entries;
            controller.open(command === 'history' ? 'history' : 'flow');
            if (entries.length > 0) controller.state.selectedRevision = entries[0]?.revision;
            let unsubscribe: (() => void) | undefined;
            try {
              await ctx.ui.custom((tui: unknown, theme: unknown, _keybindings: unknown, done: (result?: unknown) => void) => {
                if (theme !== null && typeof theme === 'object' && typeof (theme as { fg?: unknown }).fg === 'function') controller.setTheme(fromPiTheme(theme as { fg(token: string, text: string): string; bold(text: string): string }));
                const overlay = createOverlayComponent(controller, done, tui);
                const dispose = overlay.dispose.bind(overlay);
                overlay.dispose = (): void => { unsubscribe?.(); controller.detach(); dispose(); };
                controller.setRenderer(() => { (tui as { requestRender?: () => void } | undefined)?.requestRender?.(); });
                if (pi.events?.on !== undefined) unsubscribe = controller.attach(pi.events as { on(event: string, handler: (data: unknown) => unknown): unknown });
                return overlay;
              }, { overlay: true, overlayOptions: { anchor: 'center', width: '90%', maxHeight: '80%' } });
            } finally { unsubscribe?.(); }
            return;
          }
          if (command === 'history') {
            const selectedRevision = entries.length === 0 ? undefined : entries[0]?.revision;
            notify(ctx, renderHistory(entries, { name: flow.name, ...(selectedRevision === undefined ? {} : { selectedRevision }), width: 120 }).join('\n'));
          } else {
            notify(ctx, renderHeadless(flow).join('\n'));
          }
          return;
        }
        if (command === 'use') {
          const id = rest[0]; if (id === undefined) throw new Error('usage: /workflow use <id> [goal]');
          if (snapshot.get(id) === undefined) throw new Error(`unknown or unavailable workflow: ${id}`);
          if (!(await confirmModeSwitch(ctx, 'use'))) return;
          explicitlyOff = false;
          pendingUse = { workflowId: id, ...(rest.length > 1 ? { goal: rest.slice(1).join(' ') } : {}) };
          await syncToolVisibility();
          updateHud(ctx);
          notify(ctx, `next request will use ${id} (single-use)`);
          return;
        }
        if (command === 'pin') {
          const id = rest[0]; if (id === undefined) throw new Error('usage: /workflow pin <id>');
          if (snapshot.get(id) === undefined) throw new Error(`unknown or unavailable workflow: ${id}`);
          if (!(await confirmModeSwitch(ctx, 'pin'))) return;
          explicitlyOff = false;
          modeBeforePin = selection.kind === 'auto' ? 'auto' : modeBeforePin;
          selection = { kind: 'pinned', workflowId: id };
          await syncToolVisibility();
          updateHud(ctx);
          notify(ctx, `pinned ${id}`);
          return;
        }
        if (command === 'unpin') { if (!(await confirmModeSwitch(ctx, 'unpin'))) return; selection = { kind: modeBeforePin }; await syncToolVisibility(); updateHud(ctx); notify(ctx, `mode: ${modeBeforePin}`); return; }
        if (command === 'auto') { explicitlyOff = false; selection = { kind: 'auto' }; modeBeforePin = 'auto'; await syncToolVisibility(); updateHud(ctx); notify(ctx, 'mode: auto'); return; }
        if (command === 'plan') {
          const value = rest[0];
          if (value === 'on' || value === 'off') { executionConstraint = value === 'on' ? 'plan' : 'default'; await syncToolVisibility(); notify(ctx, `plan: ${value}`); return; }
          notify(ctx, 'PLAN_UNAVAILABLE: trusted read-only Plan execution is not available in R1; no workflow was started', 'error'); return;
        }
        if (command === 'risk') {
          const value = rest[0];
          if (value !== 'simple' && value !== 'standard' && value !== 'complex') throw new Error('usage: /workflow risk <simple|standard|complex>');
          selectedRisk = value;
          notify(ctx, `risk selection: ${value}`);
          return;
        }
        if (command === 'target') {
          const value = rest[0];
          if (value === 'clear') {
            selectedTarget = undefined;
            notify(ctx, 'target cleared');
            return;
          }
          if (value !== 'response' && value !== 'project-file') throw new Error('usage: /workflow target <response|project-file|clear>');
          selectedTarget = value;
          notify(ctx, `target selection: ${value}`);
          return;
        }
        if (command === 'revise') {
          if (activeRun === undefined) {
            let latest: ManagedRun | undefined;
            for (const id of engine.runIds()) {
              try {
                const candidate = engine.load(id);
                if (candidate === undefined || candidate.sessionId !== sessionId || candidate.status === 'completed' || candidate.status === 'cancelled') continue;
                if (latest === undefined || candidate.updatedAt > latest.updatedAt) latest = candidate;
              } catch { /* corrupt run requires explicit recovery */ }
            }
            activeRun = latest;
          }
          if (activeRun === undefined) throw new Error('no active managed workflow run');
          const revisionGuard = currentSessionSnapshot();
          const revisionRunId = activeRun.id;
          const goal = rest.join(' ').trim();
          if (goal.length === 0) throw new Error('usage: /workflow revise <new goal>');
          if (activeRun.status === 'completed' || activeRun.status === 'cancelled') {
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_NOT_ALLOWED`, 'error');
            return;
          }
          if (activeRun.inflight !== undefined) {
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_RECONCILE_REQUIRED:${activeRun.inflight.kind}:${activeRun.inflight.operationId}`, 'error');
            return;
          }
          if (activeRun.pendingLease !== undefined) {
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_RECONCILE_REQUIRED:${activeRun.pendingLease.leaseId}`, 'error');
            return;
          }
          const currentRisk = activeRun.risk;
          let proposedRisk = maxRisk(currentRisk, riskFloorFromGoal(goal));
          if (activeRun.definition !== undefined) proposedRisk = maxRisk(proposedRisk, activeRun.definition.risk.minimum);
          const root = canonical(activeRun.originRoot) ?? activeRun.originRoot;
          let proposedTarget = activeRun.target;
          let proposedRequestedPaths = [...(activeRun.requestedPaths ?? [])];
          let proposedAllowedPaths = [...activeRun.allowedPaths];
          if (activeRun.definition !== undefined) {
            const resolution = resolveTarget({ goal, definition: activeRun.definition });
            if (resolution.requiresClarification || resolution.error !== undefined) {
              notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_TARGET_CLARIFICATION:${resolution.reason}`, 'error');
              return;
            }
            proposedTarget = resolution.target;
            if (activeRun.delivery === 'document') {
              if (proposedTarget === 'project-file') {
                const normalized = resolution.requestedPaths.map((candidate) => normalizeProjectPath(root, candidate));
                if (normalized.some((candidate) => candidate === undefined)) {
                  notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_PATH_OUTSIDE_ROOT`, 'error');
                  return;
                }
                proposedRequestedPaths = normalized as string[];
              } else {
                proposedRequestedPaths = [];
              }
              if (proposedTarget === 'project-file' && proposedRequestedPaths.length === 0) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_PATH_REQUIRED`, 'error');
                return;
              }
              proposedAllowedPaths = proposedTarget === 'project-file'
                ? [...new Set([...activeRun.allowedPaths, ...proposedRequestedPaths])]
                : [...activeRun.allowedPaths];
            }
          }
          const targetChanged = proposedTarget !== activeRun.target;
          const requestedChanged = JSON.stringify(proposedRequestedPaths) !== JSON.stringify(activeRun.requestedPaths ?? []);
          const scopeChanged = JSON.stringify(proposedAllowedPaths) !== JSON.stringify(activeRun.allowedPaths);
          if (proposedRisk !== currentRisk || targetChanged || requestedChanged || scopeChanged) {
            const scopes = deps.preauthorizedScopes ?? sessionSettings.preauthorizedScopes;
            const preauthorized = scopes.some((scope) => canonical(scope.root) === root
              && riskAllowed(scope, proposedRisk)
              && validateScope({ allowedPaths: scope.allowedPaths.map((pattern) => normalizeAllowedPattern(root, pattern)), changedPaths: proposedAllowedPaths }).ok);
            const prompt = `G0 approval required: workflow=${activeRun.workflowId} risk=${proposedRisk} root=${root} allowedPaths=${JSON.stringify(proposedAllowedPaths)} target=${proposedTarget} requestedPaths=${JSON.stringify(proposedRequestedPaths)} goal=${goal.slice(0, 200)}`;
            let approved = preauthorized;
            const hasUI = ctx.hasUI !== false;
            if (!preauthorized && hasUI && typeof ctx.ui?.select === 'function') {
              approved = await withUiTimeout(() => ctx.ui!.select!(prompt, ['approve', 'reject']), g0TimeoutMs()) === 'approve';
            } else if (!preauthorized && hasUI && typeof ctx.ui?.confirm === 'function') {
              approved = await withUiTimeout(() => ctx.ui!.confirm!(prompt, 'Approve this workflow scope?'), g0TimeoutMs()) === true;
            }
            if (!approved) {
              notify(ctx, `goal revision blocked run=${activeRun.id} reason=G0 approval rejected`, 'error');
              return;
            }
          }
          if (!sessionStillCurrent(revisionGuard) || activeRun?.id !== revisionRunId) {
            notify(ctx, `goal revision blocked run=${revisionRunId} reason=SESSION_CHANGED`, 'error');
            return;
          }
          let revisionWorktree: { readonly path: string; readonly baseOid: string } | undefined;
          let revisionWorkspaceRef: { readonly workspaceId: string; readonly generation: number } | undefined;
          let revisionIntent: (Record<string, unknown> & { operationId: string }) | undefined;
          if (activeRun.definition !== undefined) {
            const preview = compileVariant(activeRun.definition, proposedRisk, proposedTarget);
            const needsWorkspace = preview.effectiveStrategy === 'serial-sdd' && activeRun.strategy !== 'serial-sdd' && activeRun.workspaceRef === undefined;
            if (needsWorkspace) {
              if (workspacePort === undefined) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=managed workspace unavailable for serial-sdd workflow`, 'error');
                return;
              }
              const root = canonical(activeRun.originRoot) ?? activeRun.originRoot;
              const originBase = captureGitBaseline(root);
              if (originBase.head === null) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_GIT_REQUIRED`, 'error');
                return;
              }
              if (originBase.statusZ.length > 0) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_ORIGIN_DIRTY`, 'error');
                return;
              }
              try {
                const head = originBase.head;
                const operationId = randomUUID();
                const intent: Record<string, unknown> & { operationId: string } = { operationId, root, head, state: 'opening', createdAt: new Date().toISOString(), runId: activeRun.id };
                writeWorkspaceIntent(deps.agentDir, intent);
                const ws = await workspacePort.open(root, head, operationId);
                revisionWorktree = { path: ws.path, baseOid: ws.baseOid };
                revisionWorkspaceRef = ws.workspaceRef;
                revisionIntent = intent;
                intent.state = 'opened';
                intent.path = ws.path;
                intent.workspaceRef = ws.workspaceRef;
                writeWorkspaceIntent(deps.agentDir, intent);
                intent.state = 'active';
                writeWorkspaceIntent(deps.agentDir, intent);
              } catch (error) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=managed workspace unavailable: ${error instanceof Error ? error.message : String(error)}`, 'error');
                return;
              }
            }
          }
          const result = await engine.reviseGoal(activeRun, {
            goal,
            target: proposedTarget,
            allowedPaths: proposedAllowedPaths,
            requestedPaths: proposedRequestedPaths,
            reason: 'user_revision',
            ...(revisionWorktree === undefined || revisionWorkspaceRef === undefined ? {} : { worktree: revisionWorktree, workspaceRef: revisionWorkspaceRef }),
          });
          if (!sessionStillCurrent(revisionGuard) || activeRun?.id !== revisionRunId) {
            notify(ctx, `goal revision result ignored run=${revisionRunId} reason=SESSION_CHANGED`, 'error');
            return;
          }
          activeRun = result.run;
          if (result.action === 'blocked') {
            if (revisionWorkspaceRef !== undefined) {
              if (workspacePort?.close !== undefined) {
                try {
                  const receipt = await workspacePort.close({ operationId: randomUUID(), ref: revisionWorkspaceRef, disposition: 'retain' });
                  if (revisionIntent !== undefined) {
                    revisionIntent.state = 'cleanup_complete';
                    revisionIntent.closeReceipt = receipt;
                    writeWorkspaceIntent(deps.agentDir, revisionIntent);
                  }
                } catch (error) {
                  if (revisionIntent !== undefined) {
                    revisionIntent.state = 'cleanup_pending';
                    revisionIntent.reason = error instanceof Error ? error.message : String(error);
                    writeWorkspaceIntent(deps.agentDir, revisionIntent);
                  }
                }
              } else if (revisionIntent !== undefined) {
                revisionIntent.state = 'cleanup_pending';
                revisionIntent.reason = 'workspace close port unavailable';
                writeWorkspaceIntent(deps.agentDir, revisionIntent);
              }
            }
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=${result.reason ?? 'blocked'}`, 'error');
            return;
          }
          if (result.prompt === 'no revision changes') {
            notify(ctx, 'no revision changes');
            return;
          }
          stagePrompt = result.prompt ?? stagePromptOf(activeRun);
          emitProjection(ctx);
          await syncToolVisibility();
          const decision = activeRun.revisions?.at(-1)?.decision;
          const impactSummary = decision === undefined ? '' : ` reuse=${decision.reuseIds.length} invalidated=${decision.invalidatedIds.length} replayRequired=${decision.replayRequiredIds.length} target=${activeRun.target} requestedPaths=${JSON.stringify(activeRun.requestedPaths ?? [])}`;
          notify(ctx, `goal revised run=${activeRun.id} revision=${activeRun.goalRevision ?? 1} stage=${activeRun.cursor.stageId} status=${activeRun.status} action=${result.action}${impactSummary}`);
          return;
        }
        if (command === 'cancel') {
          if (activeRun === undefined) throw new Error('no active managed workflow run');
          const reason = rest.length > 0 ? rest.join(' ') : 'user_cancelled';
          const cancelled = await cancelRunWithDisposition(ctx, reason);
          await syncToolVisibility();
          if (!cancelled) return;
          return;
        }
        if (command === 'recover' || command === 'resume') {
          const recoverGuard = currentSessionSnapshot();
          const requested = rest[0];
          const runId = requested ?? engine.latestRunId(sessionId, true) ?? (activeRun === undefined ? undefined : activeRun.id);
          if (runId === undefined) throw new Error('no run to recover');
          let requestedRun: ManagedRun | undefined;
          try { requestedRun = engine.load(runId); } catch { requestedRun = undefined; }
          if (requestedRun !== undefined && requestedRun.sessionId !== sessionId) {
            notify(ctx, `recover blocked run=${runId} reason=RUN_SESSION_MISMATCH`, 'error');
            return;
          }
          const recovered = await engine.recover(runId, { repairTail: true });
          if (!sessionStillCurrent(recoverGuard) || recovered.run.sessionId !== sessionId) {
            notify(ctx, `recover blocked run=${runId} reason=RUN_SESSION_MISMATCH`, 'error');
            return;
          }
          const legacyRecovered = legacyRunProblem(recovered.run);
          if (legacyRecovered !== undefined) {
            activeRun = undefined;
            stagePrompt = undefined;
            await syncToolVisibility();
            if (recovered.action === 'completed' || recovered.action === 'cancelled') {
              notify(ctx, `recovered run=${runId} action=${recovered.action} status=${recovered.run.status}; legacy terminal record preserved`);
            } else {
              notify(ctx, `recovered run=${runId} action=blocked reason=${legacyRecovered}; explicit restart required`, 'error');
            }
            return;
          }
          activeRun = recovered.run;
          let finalResult = recovered;
          if (command === 'resume' && (activeRun.status === 'running' || activeRun.status === 'repairing')) {
            const stage = activeRun.stages.find((entry) => entry.id === activeRun?.cursor.stageId);
            const needsAdvance = stage !== undefined && !(stage.kind === 'agent' && stage.agent === 'main') && !(stage.kind === 'task-loop' && stage.strategy === 'inline') && !(stage.kind === 'approval');
            if (needsAdvance) finalResult = await engine.advance(activeRun);
          }
          if (!sessionStillCurrent(recoverGuard) || finalResult.run.sessionId !== sessionId) {
            notify(ctx, `recover result ignored run=${runId} reason=SESSION_CHANGED`, 'error');
            return;
          }
          activeRun = finalResult.run;
          stagePrompt = promptForStage(activeRun, finalResult);
          explicitlyOff = false;
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `recovered run=${activeRun.id} action=${finalResult.action} status=${activeRun.status} stage=${activeRun.cursor.stageId} step=${activeRun.cursor.step}`);
          return;
        }
        if (command === 'reject') {
          if (activeRun === undefined) throw new Error('no active managed workflow run');
          const rejectGuard = currentSessionSnapshot();
          const rejectRunId = activeRun.id;
          const stageId = rest[0] ?? activeRun.cursor.stageId;
          const result = await engine.reject(activeRun, stageId);
          if (!sessionStillCurrent(rejectGuard) || activeRun?.id !== rejectRunId) {
            notify(ctx, `approval reject result ignored run=${rejectRunId} reason=SESSION_CHANGED`, 'error');
            return;
          }
          activeRun = result.run;
          stagePrompt = promptForStage(activeRun, result);
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `approval rejected: ${stageId} run=${activeRun.id} status=${activeRun.status}`);
          return;
        }
        if (command === 'approve') {
          if (activeRun === undefined) throw new Error('no active managed workflow run');
          const approveGuard = currentSessionSnapshot();
          const approveRunId = activeRun.id;
          const stageId = rest[0] ?? activeRun.cursor.stageId;
          const expectedChallengeId = rest[1];
          const stage = activeRun.stages.find((entry) => entry.id === stageId);
          if (stage?.kind === 'approval') {
            const artifact = [...activeRun.artifacts].reverse().find((entry) => entry.id === stage.target);
            notify(ctx, `approval ${stageId} target=${stage.target} digest=${artifact?.digest ?? 'missing'} challenge=${activeRun.approvalChallenge?.challengeId ?? 'missing'} bytes=${JSON.stringify(artifact?.content ?? null)}`);
          }
          const result = await engine.approve(activeRun, stageId, expectedChallengeId);
          if (!sessionStillCurrent(approveGuard) || activeRun?.id !== approveRunId) {
            notify(ctx, `approval result ignored run=${approveRunId} reason=SESSION_CHANGED`, 'error');
            return;
          }
          activeRun = result.run;
          stagePrompt = promptForStage(activeRun, result);
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `approval ${result.action}: ${stageId} run=${activeRun.id} status=${activeRun.status}`);
          return;
        }
        if (command === 'off' || command === 'native') { if (!(await confirmModeSwitch(ctx, 'off'))) return; explicitlyOff = true; selection = { kind: 'native' }; modeBeforePin = 'native'; pendingUse = undefined; managedObligation = undefined; rebuild(ctx); clearHud(ctx); await syncToolVisibility(); notify(ctx, 'mode: native'); return; }
        if (command === 'on') { explicitlyOff = false; selection = { kind: 'auto' }; modeBeforePin = 'auto'; rebuild(ctx); clearHud(ctx); await syncToolVisibility(); notify(ctx, 'mode: auto'); return; }
        if (command === 'reload') { rebuild(ctx); notify(ctx, `registry reloaded: revision ${snapshot.revision} digest ${snapshot.digest.slice(0, 12)}`); return; }
        if (command === 'inspect') {
          const id = rest[0] ?? (selection.kind === 'pinned' ? selection.workflowId : undefined);
          if (id === undefined) { notify(ctx, 'usage: /workflow inspect <id>', 'error'); return; }
          const loaded = snapshot.get(id);
          notify(ctx, loaded === undefined ? `unavailable: ${id}` : JSON.stringify({ id: loaded.id, execution: loaded.definition.execution, access: loaded.definition.access, sourcePath: loaded.sourcePath, digest: loaded.definitionDigest }));
          return;
        }
        if (command === 'doctor') {
          notify(ctx, JSON.stringify({ revision: snapshot.revision, digest: snapshot.digest, definitions: snapshot.catalog().map((entry) => entry.id), diagnostics: snapshot.diagnostics, blocked: [...snapshot.blockedIds] }));
          return;
        }
        notify(ctx, 'usage: /workflow [status|show [runId]|history [runId]|selector|use <id> [goal]|pin <id>|unpin|auto|plan on|off|approve <stageId> [challengeId]|reject [stageId]|revise <goal>|cancel [reason]|recover [runId]|resume [runId]|off|native|on|reload|inspect <id>|doctor]', 'error');
      } catch (error) { notify(ctx, error instanceof Error ? error.message : String(error), 'error'); }
    },
  });
  pi.registerTool({
    name: 'workflow',
    label: 'Workflow',
    description: 'v3 workflow catalog/select/status/inspect tool',
    defaultActive: false,
    defaultInactive: true,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['catalog', 'select', 'status', 'inspect', 'submit', 'request_handoff'] },
        workflowId: { type: 'string' }, goal: { type: 'string' }, risk: { type: 'string' }, cursor: { type: 'string' },
        phase: { type: 'string' }, content: { type: 'object' }, target: { type: 'string', description: 'select: response or project-file (use project-file when writing project files)' },
      },
      required: ['action'], additionalProperties: false,
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      activeCtx = ctx;
      const action = String(params.action ?? '');
      if (Object.prototype.hasOwnProperty.call(params, 'approved')) return text('approved is user-only; model cannot authorize G0', null, true);
      if (action === 'catalog') return text(JSON.stringify({ revision: snapshot.revision, digest: snapshot.digest, workflows: snapshot.catalog() }), { workflows: snapshot.catalog() });
      if (action === 'status') return text(JSON.stringify({ mode: selection.kind, selection, executionConstraint, revision: snapshot.revision, digest: snapshot.digest }), { mode: selection.kind, selection, executionConstraint });
      if (action === 'inspect') {
        const id = String(params.workflowId ?? '');
        const loaded = snapshot.get(id);
        if (loaded === undefined) return text(`unknown or unavailable workflow: ${id}`, null, true);
        return text(JSON.stringify({ id: loaded.id, execution: loaded.definition.execution, access: loaded.definition.access, sourcePath: loaded.sourcePath, definitionDigest: loaded.definitionDigest }), { id: loaded.id });
      }
      if (action === 'select') {
        if (batchHasNativeSideEffect) return text('same-batch workflow action deferred: a native side-effecting tool ran in this batch; retry workflow.select in the next turn so workspace changes can be verified', null, true);
        if (executionConstraint === 'plan') return text('workflow plan mode is read-only; select is blocked', null, true);
        if (selection.kind !== 'auto') return text(`workflow mode is ${selection.kind}; model selection is disabled`, null, true);
        if (currentRequest === undefined || currentRequest.streaming === true || (currentRequest.source !== 'interactive' && currentRequest.source !== 'rpc')) return text('no trusted real user request for workflow.select', null, true);
        if (currentRequest.trusted !== true) return text('no trusted host request identity for workflow.select', null, true);
        if (activeRunIsOpen()) return text(`active managed workflow run already exists: ${activeRun!.id}`, null, true);
        if (params.workflowId === 'native') {
          const trustedGoal = pendingUse?.goal ?? currentRequest.text ?? '';
          const blockedReason = autoNativeBlockReason(trustedGoal);
          if (blockedReason !== undefined) return text(`workflow native fallback blocked: ${blockedReason}; select a managed workflow or use explicit user Native mode`, null, true);
          autoNativeRequest = currentRequest.id;
          return text(JSON.stringify({ action: 'native', workflowId: 'native', requestId: currentRequest.id }), { action: 'native', workflowId: 'native' });
        }
        if (autoNativeRouted()) return text('native fallback is terminal for this request; start a new request to select a managed workflow', null, true);
        const workflowId = String(params.workflowId ?? '');
        const loaded = snapshot.get(workflowId);
        if (loaded === undefined) return text(`unknown or unavailable workflow: ${workflowId}`, null, true);
        const requestRisk = typeof params.risk === 'string' && ['simple','standard','complex'].includes(params.risk) ? params.risk as Risk : undefined;
        const goal = typeof params.goal === 'string' && params.goal.length > 0 ? params.goal : currentRequest.text ?? 'workflow goal';
        pendingGoal = undefined;
        const chosen = snapshot.select({
          selection: { kind: 'auto' },
          proposal: { workflowId, goal },
        });
        if (chosen === undefined) return text(`workflow ${workflowId} could not start: no selection`, null, true);
        let outcome: ActivationResult;
        try {
          outcome = await activateManagedSelection(chosen, goal, ctx, currentRequest.text ?? goal, requestRisk);
        } catch (error) {
          return text(`workflow ${workflowId} could not start: ${error instanceof Error ? error.message : String(error)}`, null, true);
        }
        if (!outcome.ok) return text(`workflow ${workflowId} could not start: ${outcome.reason}`, null, true);
        managedObligation = undefined;
        await syncToolVisibility();
        return text(JSON.stringify({ action: 'started', workflowId, runId: outcome.run.id, status: outcome.run.status, risk: outcome.run.risk, cursor: outcome.run.cursor, prompt: outcome.stagePrompt }), { workflowId, runId: outcome.run.id, status: outcome.run.status, risk: outcome.run.risk, action: 'started' });
      }
      if (action === 'submit') {
        if (batchHasNativeSideEffect) return text('same-batch workflow action deferred: a native side-effecting tool ran in this batch; retry workflow.submit in the next turn so workspace changes can be verified', null, true);
        if (executionConstraint === 'plan') return text('workflow plan mode is read-only; submit is blocked', null, true);
        if (explicitlyOff && activeRunIsOpen()) return text('workflow is off; active run submit is blocked until explicit resume', null, true);
        if (activeRun === undefined) return text('no active managed workflow run', null, true);
        const submitGuard = currentSessionSnapshot();
        const submitRunId = activeRun.id;
        const result = await engine.submit(activeRun, {
          ...(typeof params.phase === 'string' ? { phase: params.phase } : {}),
          ...(params.content !== undefined ? { content: params.content } : {}),
        });
        if (!sessionStillCurrent(submitGuard) || activeRun?.id !== submitRunId) {
          return text(`workflow submit result ignored: SESSION_CHANGED run=${submitRunId}`, null, true);
        }
        activeRun = result.run;
        const reportArtifact = activeRun.deliveryReceipt?.kind === 'report' ? [...activeRun.artifacts].reverse().find((entry) => entry.id === activeRun?.deliveryReceipt?.artifactId) : undefined;
        const reportStage = reportArtifact === undefined ? undefined : activeRun.stages.find((entry) => entry.id === reportArtifact.stageId);
        if (isPendingResponseDelivery(activeRun) && activeRun.delivery === 'report' && reportStage?.kind === 'agent' && reportStage.agent !== 'main') {
          const body = finalCopyBodyOf(activeRun);
          if (body !== undefined) {
            let beforeLeaf: string | undefined;
            try { beforeLeaf = ctx?.sessionManager?.getLeafId?.() ?? undefined; } catch { beforeLeaf = undefined; }
            pi.sendMessage?.({ customType: 'workflow-report-delivery', content: body, display: true }, { triggerTurn: false });
            let messageRef: string | undefined;
            try {
              const manager = ctx?.sessionManager;
              const entries = typeof manager?.getBranch === 'function' ? manager.getBranch() : typeof manager?.getEntries === 'function' ? manager.getEntries() : [];
              const boundary = beforeLeaf === undefined ? -1 : entries.findIndex((entry: any) => entry?.id === beforeLeaf);
              for (const entry of entries.slice(boundary + 1) as any[]) {
                const msg = entry?.message ?? entry;
                if ((entry?.customType === 'workflow-report-delivery' || msg?.customType === 'workflow-report-delivery') && String(msg?.content ?? entry?.content ?? '') === body && typeof entry?.id === 'string') {
                  messageRef = entry.id;
                }
              }
            } catch { messageRef = undefined; }
            if (messageRef !== undefined) {
              const updated = engine.recordResponseDelivery(activeRun.id, { text: body, messageRef, delivered: true, stopReason: 'stop' });
              if (updated !== undefined) activeRun = updated;
            } else {
              pendingCustomReport = { runId: activeRun.id, body, ...(beforeLeaf === undefined ? {} : { beforeLeaf }), sessionId };
            }
          }
        }
        stagePrompt = isPendingResponseDelivery(activeRun) ? pendingDeliveryPrompt(activeRun) : promptForStage(activeRun, result);
        emitProjection(ctx);
        await syncToolVisibility();
        const effectivePrompt = stagePrompt;
        const approvalStop = result.action === 'awaiting-approval'
          ? { stop: true, instruction: `STOP_AND_WAIT_FOR_APPROVAL: end your turn now without calling tools or editing files. Wait for /workflow approve ${activeRun.cursor.stageId}.` }
          : {};
        return text(JSON.stringify({ runId: activeRun.id, status: activeRun.status, action: result.action, cursor: activeRun.cursor, ...(result.reason === undefined ? {} : { reason: result.reason }), ...(effectivePrompt === undefined ? {} : { prompt: effectivePrompt }), ...approvalStop }), { runId: activeRun.id, status: activeRun.status, action: result.action }, result.action === 'blocked');
      }
      if (action === 'cancel' || action === 'recover' || action === 'resume') {
        return text(`workflow ${action} is user-only; use /workflow ${action}`, null, true);
      }
      if (action === 'request_handoff') return text('request_handoff is handled by the stage handoff controller', null, true);
      void ctx;
      return text(`unsupported action: ${action}`, null, true);
    },
  });
  pi.registerTool({
    name: RESEARCH_READ_TOOL,
    label: 'Research Read',
    description: 'Read a public http(s) page through the verified external Surf research service.',
    defaultActive: false,
    defaultInactive: true,
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Public http(s) URL to read' } },
      required: ['url'], additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      const url = String(params.url ?? '');
      if (!isPublicResearchUrl(url)) return text('research_read requires a public http(s) URL', null, true);
      const wrapper = process.env.PI_SOURCES_SURF_WRAPPER ?? path.join(homedir(), '.pi', 'agent', 'npm', 'node_modules', '@jackice', 'pi-sources', 'bin', 'pi-sources-surf.mjs');
      if (!existsSync(wrapper)) return text('research_read unavailable: pi-sources-surf wrapper missing', null, true);
      const dir = mkdtempSync(path.join(tmpdir(), 'pi-workflow-research-'));
      try {
        const out = spawnSync('node', [wrapper, 'read', url, '--timeout-ms', '60000'], { cwd: dir, encoding: 'utf8', timeout: 90000, shell: false, env: process.env });
        if (out.error !== undefined) return text(`research_read failed: ${out.error.message}`, null, true);
        let payload: any;
        try { payload = JSON.parse(out.stdout.trim().split('\n').pop() ?? ''); } catch { return text('research_read failed: invalid wrapper output', null, true); }
        if (out.status !== 0 || payload?.ok !== true) return text(`research_read failed: ${payload?.error?.code ?? out.status}: ${payload?.error?.message ?? 'unknown error'}`, null, true);
        const data = payload.data ?? {};
        const content = String(data.content ?? '');
        const resolvedUrl = typeof data.url === 'string' ? data.url : url;
        if (activeRun !== undefined) { try { engine.recordObservedEvidence(activeRun, [new URL(resolvedUrl).href]); } catch { /* ignore */ } }
        return text(JSON.stringify({
          url: resolvedUrl,
          title: typeof data.title === 'string' ? data.title : null,
          contentBytes: Buffer.byteLength(content, 'utf8'),
          contentSha256: createHash('sha256').update(content).digest('hex'),
          content: content.slice(0, 20000),
        }), { url: resolvedUrl, title: typeof data.title === 'string' ? data.title : null });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  });
  void sessionId;
}
