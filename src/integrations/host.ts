import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { mkdirSync, realpathSync } from 'node:fs';
import type { PlaybookDefinition, Risk } from '../playbooks/schema.ts';
import { PlaybookRegistry, digestPlaybook } from '../playbooks/schema.ts';
import { startRun, reduce, type EngineeringTask, type WorkflowRun, type WorkflowEvent } from '../core/reducer.ts';
import { WorkflowStore } from '../storage/store.ts';
import { ControllerLock } from '../storage/controller-lock.ts';
import { execFileSync } from 'node:child_process';
import type { HostRuntimeOwner, HostRuntimePorts, HostRuntimeWorkspace } from './runtime-ports.ts';
import { parseReviewOutput, type ReviewPort, type ReviewResult } from '../execution/review-port.ts';
import type { PlanCoverageSpec } from '../plan/coverage.ts';
import { runCommandPlan, type CommandPlanResult, type PlanDelegationPort, type PlanLeasePort } from '../plan/runner.ts';
import { evaluateGate, evaluateGates, type GateCheckEvidence, type GateContext } from '../core/gates.ts';
import { runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import { greenPassed, redAssertionObserved } from '../evidence/check-report.ts';
import { recoverManagedCheckLease, runManagedCheck, type ManagedCheckBinding, type ManagedCheckClaimPort } from '../execution/managed-check.ts';
import { leftoverClaimReason } from '../execution/claim-guard.ts';
import { readCheckDefinitions, type CheckDefinition } from '../evidence/check.ts';
import type { GateClient } from './gate.ts';
import { evaluateTransitionGates } from '../execution/gate-orchestration.ts';
import { finalizeManaged } from '../execution/finalize.ts';
import { GateResultsStore } from '../storage/gate-results.ts';
import { atomicWriteFile } from '../storage/atomic.ts';
import { RepairLoop, type RepairSnapshot } from '../execution/repair-loop.ts';
import { ApprovalStore, type ApprovalKind, type ApprovalRecord } from '../evidence/approval.ts';
import { effectiveRisk, validatePlaybookEntry, type PlaybookEntryInput, type RiskSignals } from '../core/policy.ts';
import { ReadOnlyDrafts } from '../execution/readonly-artifacts.ts';
import { FanoutRun, type FanoutMemberSpec, type FanoutMemberResult, type FanoutVerification } from '../execution/fanout.ts';
import { AnnotateReviewCoordinator } from './annotate.ts';
import type { GateApproval } from '../core/gates.ts';
import type { SelectionPolicy, WorkflowRegistryV2 } from '../registry/v2.ts';
import { buildWorkflowProjection } from './projection-v2.ts';
import { SessionTodoBridge } from './todo-bridge.ts';
import { SessionPreferenceStore } from '../storage/session-preferences.ts';
import type { HostTaskOutcome } from './sdd-host.ts';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { captureGitBaseline } from '../evidence/scope.ts';
import { runCodingTaskLoop } from './coding-loop.ts';
import { createProductionEvidence } from './production-evidence.ts';
import { verifyReviewPackage } from '../evidence/review-package.ts';
import { verifyRegressionBinding, type RegressionBinding } from '../evidence/regression.ts';

const READ_ONLY_TOOLS: readonly string[] = ['read', 'grep', 'find', 'glob', 'ls', 'web_search'];
const NATIVE_WRITE_TOOLS: readonly string[] = ['write', 'edit', 'bash'];
const READ_ONLY_TASK_AGENTS: readonly string[] = ['oracle', 'reviewer', 'reviewer-primary', 'reviewer-independent', 'evidence-auditor'];
const READ_ONLY_TASK_TOOLS: readonly string[] = ['read', 'grep', 'find', 'ls'];

/** 读取实际 Agent 定义（若存在），只接受仅声明只读工具的角色；内置角色无覆盖文件时保持只读。 */
function normalizeScopePath(value: string): string | undefined {
  const raw = value.trim();
  if (raw.length === 0 || raw.includes('\0') || path.isAbsolute(raw)) return undefined;
  const normalized = path.posix.normalize(raw.replace(/\\/gu, '/')).replace(/^\.\//u, '');
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) return undefined;
  return normalized;
}

function scopePathAllowed(owned: string, allowed: readonly string[]): boolean {
  const normalized = normalizeScopePath(owned);
  if (normalized === undefined) return false;
  for (const pattern of allowed) {
    const rule = normalizeScopePath(pattern);
    if (rule === undefined) continue;
    if (rule === '**' || rule === normalized) return true;
    if (rule.endsWith('/**')) {
      const prefix: string = rule.slice(0, -3).replace(/\/$/u, '');
      if (normalized === prefix || normalized.startsWith(`${prefix}/`)) return true;
    }
    if (rule.endsWith('/*') && normalized.startsWith(`${rule.slice(0, -2)}/`) && !normalized.slice(rule.length - 1).includes('/')) return true;
  }
  return false;
}

function readOnlyTaskAgentModel(agentDir: string, cwd: string | undefined, agent: string): string | undefined {
  const candidates = [path.join(agentDir, 'agents', `${agent}.md`), ...(cwd === undefined ? [] : [path.join(cwd, '.pi', 'agents', `${agent}.md`)])];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const content = readFileSync(file, 'utf8');
      const match = /^---\s*[\s\S]*?^model:\s*([^\n]+)/mu.exec(content);
      if (match !== null && match[1]!.trim().length > 0) return match[1]!.trim();
    } catch { /* keep looking */ }
  }
  return undefined;
}

function reviewAgentForRole(agentDir: string, role: 'primary' | 'independent'): string {
  const specific = role === 'primary' ? 'reviewer-primary' : 'reviewer-independent';
  return existsSync(path.join(agentDir, 'agents', `${specific}.md`)) ? specific : 'reviewer';
}

function readOnlyTaskAgent(agentDir: string, cwd: string | undefined, agent: string): boolean {
  if (!READ_ONLY_TASK_AGENTS.includes(agent)) return false;
  const candidates = [path.join(agentDir, 'agents', `${agent}.md`), ...(cwd === undefined ? [] : [path.join(cwd, '.pi', 'agents', `${agent}.md`)])];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const content = readFileSync(file, 'utf8');
      const match = /^---\s*[\s\S]*?^tools:\s*([^\n]+)/mu.exec(content);
      if (match === null) return false;
      const tools = match[1]!.split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0);
      if (tools.length === 0 || !tools.every((tool) => READ_ONLY_TASK_TOOLS.includes(tool))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function canonicalRootPath(value: string): string { try { return realpathSync(value); } catch { return value; } }

function redWorkspaceRefs(runDir: string): Array<{ workspaceId: string; generation: number }> {
  try {
    const raw = JSON.parse(readFileSync(path.join(runDir, 'red-workspaces.json'), 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((entry): entry is { workspaceId: string; generation: number } => entry !== null && typeof entry === 'object' && typeof (entry as { workspaceId?: unknown }).workspaceId === 'string' && Number.isInteger((entry as { generation?: unknown }).generation));
  } catch { return []; }
}

function codingManifestDigest(agentDir: string, tasks: readonly EngineeringTask[], dependencyDigests: Readonly<Record<string, string>> = {}): { content: string; manifestDigest: string; dependencyDigests: Readonly<Record<string, string>> } {
  let definitions: Readonly<Record<string, CheckDefinition>> = {};
  try { definitions = readCheckDefinitions(agentDir); } catch { definitions = {}; }
  const manifest = {
    version: 1,
    tasks: tasks.map((task) => ({ id: task.id, title: task.title, briefRef: task.briefRef, briefDigest: task.briefDigest, acceptance: [...task.acceptance], dependencies: [...task.dependencies], ownedPaths: [...task.ownedPaths], checkIds: [...task.checkIds] })),
    checks: tasks.flatMap((task) => task.checkIds.map((checkId) => ({ taskId: task.id, checkId, definition: definitions[checkId] ?? null }))),
    dependencies: dependencyDigests,
  };
  const content = JSON.stringify(manifest, null, 2);
  return { content, manifestDigest: createHash('sha256').update(content).digest('hex'), dependencyDigests };
}

function readCheckManifestDigest(agentDir: string): string {
  const file = path.join(agentDir, 'workflows', 'checks.json');
  if (!existsSync(file)) return 'absent';
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function bindCheckManifest(runDir: string, digest: string): void {
  const file = path.join(runDir, 'check-manifest.json');
  if (existsSync(file)) {
    const previous = JSON.parse(readFileSync(file, 'utf8')) as { readonly digest?: unknown };
    if (previous.digest !== digest) throw new Error('CHECK_MANIFEST_CHANGED');
    return;
  }
  atomicWriteFile(file, `${JSON.stringify({ digest }, null, 2)}\n`);
}

async function executeHostCheck(input: {
  definition: CheckDefinition;
  root: string;
  runDir: string;
  gate?: { tryAcquire(input: { ownerRef: string; requestId: string }): Promise<{ granted: boolean; leaseId?: string; token?: string; reason?: string; record?: { generation?: number } }>; release(input: { leaseId: string; token: string }): Promise<unknown> } | undefined;
  ownerRef: string;
  claim?: ManagedCheckClaimPort;
  deliverableDigest?: string;
  authorizationRef?: string;
  controllerGeneration?: number;
}): Promise<CheckRunEvidence> {
  const gate = input.gate;
  if (gate === undefined) throw new Error('CHECK_GATE_LEASE_UNAVAILABLE');
  const requestId = randomUUID();
  const lease = {
    async acquire() {
      const grant = await gate.tryAcquire({ ownerRef: input.ownerRef, requestId });
      if (!grant.granted || grant.token === undefined || grant.leaseId === undefined) throw new Error(`GATE_LEASE_${grant.granted ? 'TOKEN_MISSING' : (grant.reason ?? 'DENIED').toUpperCase()}`);
      return { leaseId: grant.leaseId, token: grant.token, requestId, ...(grant.record?.generation === undefined ? {} : { generation: grant.record.generation }) };
    },
    async release(value: { leaseId: string; token: string }) { return await gate.release(value); },
  };
  const executionIdentityDigest = createHash('sha256').update(JSON.stringify({ kind: 'host-check', ownerRef: input.ownerRef, root: input.root, checkId: input.definition.id, controllerGeneration: input.controllerGeneration ?? null })).digest('hex');
  return await runManagedCheck({
    definition: input.definition,
    root: input.root,
    lease,
    ...(input.claim === undefined ? {} : { claim: input.claim }),
    ownerRef: input.ownerRef,
    executionIdentityDigest,
    ...(input.authorizationRef === undefined ? {} : { authorizationRef: input.authorizationRef }),
    ...(input.controllerGeneration === undefined ? {} : { controllerGeneration: input.controllerGeneration }),
    spawn: ({ definition, root }) => runCheck({ definition, root }),
    persistPending: async (pending, binding) => {
      writePendingRecord(path.join(input.runDir, 'check-evidence'), input.ownerRef, pending, binding);
    },
    finalizePending: async (pending) => {
      finalizePendingRecord(path.join(input.runDir, 'check-evidence'), pending.pendingId, pending.cleanupConfirmed, pending.releaseConfirmed);
    },
    persist: async (evidence, binding) => {
      const dir = path.join(input.runDir, 'check-evidence');
      mkdirSync(dir, { recursive: true });
      atomicWriteFile(path.join(dir, `${evidence.id}.json`), `${JSON.stringify({ ...evidence, definition: input.definition, accessBinding: { leaseRef: binding.leaseId, ...(binding.claimRef === undefined ? {} : { claimRef: binding.claimRef }), mode: binding.mode ?? (binding.claimRef === undefined ? 'inline-collaboration' : 'managed'), ownerRef: input.ownerRef, releaseConfirmed: binding.releaseConfirmed, ...(binding.pendingId === undefined ? {} : { pendingId: binding.pendingId }), ...(binding.requestId === undefined ? {} : { requestId: binding.requestId }), ...(binding.workspaceRef === undefined ? {} : { workspaceRef: binding.workspaceRef }), ...(binding.cleanupUnconfirmed === true ? { cleanupUnconfirmed: true } : {}), ...(binding.checkExecutionId === undefined ? {} : { checkExecutionId: binding.checkExecutionId }), ...(binding.operationIds === undefined ? {} : { operationIds: binding.operationIds }), ...(binding.authorizationRef === undefined ? {} : { authorizationRef: binding.authorizationRef }), ...(binding.executionIdentityDigest === undefined ? {} : { executionIdentityDigest: binding.executionIdentityDigest }), ...(binding.controllerGeneration === undefined ? {} : { controllerGeneration: binding.controllerGeneration }), ...(binding.claimReceiptRef === undefined ? {} : { claimReceiptRef: binding.claimReceiptRef }), ...(binding.claimReceiptDigest === undefined ? {} : { claimReceiptDigest: binding.claimReceiptDigest }), ...(binding.leaseGeneration === undefined ? {} : { leaseGeneration: binding.leaseGeneration }), ...(binding.canonicalRoot === undefined ? {} : { canonicalRoot: binding.canonicalRoot }), ...(binding.canonicalCwd === undefined ? {} : { canonicalCwd: binding.canonicalCwd }) }, ...(input.deliverableDigest === undefined ? {} : { deliverableDigest: input.deliverableDigest }) }, null, 2)}\n`);
      if (binding.pendingId !== undefined && binding.releaseConfirmed && binding.cleanupUnconfirmed !== true) rmSync(path.join(dir, `pending-${binding.pendingId}.json`), { force: true });
    },
  });
}

function gatePhase(definition: CheckRunEvidence & { readonly definition?: CheckDefinition }): GateCheckEvidence['phase'] {
  return definition.definition?.phase === 'integration' ? 'integration' : definition.definition?.phase === 'red-green' ? 'red' : 'green';
}

function readGateChecks(runDir: string): GateCheckEvidence[] {
  const dir = path.join(runDir, 'check-evidence');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json') && !name.startsWith('pending-')).map((name) => {
    return JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as CheckRunEvidence & { readonly definition?: CheckDefinition; readonly accessBinding?: NonNullable<GateCheckEvidence['accessBinding']>; readonly deliverableDigest?: string };
  }).sort((left, right) => left.endedAt - right.endedAt).map((raw) => ({
    id: raw.id,
    checkId: raw.checkId,
    phase: gatePhase(raw),
    ...(gatePhase(raw) === 'red' && raw.definition !== undefined ? { assertionFailure: redAssertionObserved(raw, raw.definition) } : {}),
    expectedExitCodes: raw.definition?.expectedExitCodes,
    ...(raw.accessBinding === undefined ? {} : { accessBinding: raw.accessBinding }),
    ...(raw.deliverableDigest === undefined ? {} : { deliverableDigest: raw.deliverableDigest }),
    ...(raw.report === undefined ? {} : { report: raw.report }),
    ...(raw.definition === undefined ? {} : { definition: raw.definition }),
    ...(typeof raw.endedAt === 'number' ? { endedAt: raw.endedAt } : {}),
    exitCode: raw.exitCode,
    signal: raw.signal,
    timedOut: raw.timedOut,
    cleanup: raw.cleanup,
  }));
}
function accessBindingComplete(binding: GateCheckEvidence['accessBinding']): boolean {
  if (binding === undefined) return false;
  if (binding.releaseConfirmed !== true || binding.cleanupUnconfirmed === true) return false;
  if (typeof binding.leaseRef !== 'string' || binding.leaseRef.length === 0) return false;
  if (typeof binding.requestId !== 'string' || binding.requestId.length === 0) return false;
  if (typeof binding.ownerRef !== 'string' || binding.ownerRef.length === 0) return false;
  if (typeof binding.checkExecutionId !== 'string' || binding.checkExecutionId.length === 0) return false;
  if (typeof binding.authorizationRef !== 'string' || binding.authorizationRef.length === 0) return false;
  if (typeof binding.executionIdentityDigest !== 'string' || binding.executionIdentityDigest.length === 0) return false;
  if (!Number.isInteger(binding.controllerGeneration)) return false;
  if (!Number.isInteger(binding.leaseGeneration)) return false;
  if (typeof binding.canonicalRoot !== 'string' || binding.canonicalRoot.length === 0) return false;
  if (typeof binding.canonicalCwd !== 'string' || binding.canonicalCwd.length === 0) return false;
  const operations = binding.operationIds;
  if (operations === undefined || typeof operations.acquire !== 'string' || operations.acquire.length === 0 || typeof operations.spawn !== 'string' || operations.spawn.length === 0 || typeof operations.release !== 'string' || operations.release.length === 0) return false;
  if (binding.mode === 'managed') return typeof binding.claimRef === 'string' && binding.claimRef.length > 0 && typeof binding.claimReceiptRef === 'string' && binding.claimReceiptRef.length > 0 && typeof binding.claimReceiptDigest === 'string' && binding.claimReceiptDigest.length > 0;
  if (binding.mode === 'inline-collaboration') return binding.claimRef === undefined && binding.workspaceRef === undefined && binding.claimReceiptRef === undefined && binding.claimReceiptDigest === undefined;
  return false;
}

function writePendingRecord(dir: string, ownerRef: string, pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding): void {
  mkdirSync(dir, { recursive: true });
  atomicWriteFile(path.join(dir, `pending-${pending.pendingId}.json`), `${JSON.stringify({ id: pending.pendingId, checkId: pending.checkId, pending: true, accessBinding: { leaseRef: binding.leaseId, ...(binding.claimRef === undefined ? {} : { claimRef: binding.claimRef }), mode: binding.mode ?? (binding.claimRef === undefined ? 'inline-collaboration' : 'managed'), ownerRef, releaseConfirmed: false, pendingId: pending.pendingId, ...(binding.requestId === undefined ? {} : { requestId: binding.requestId }), ...(binding.workspaceRef === undefined ? {} : { workspaceRef: binding.workspaceRef }), ...(binding.checkExecutionId === undefined ? {} : { checkExecutionId: binding.checkExecutionId }), ...(binding.operationIds === undefined ? {} : { operationIds: binding.operationIds }), ...(binding.authorizationRef === undefined ? {} : { authorizationRef: binding.authorizationRef }), ...(binding.executionIdentityDigest === undefined ? {} : { executionIdentityDigest: binding.executionIdentityDigest }), ...(binding.controllerGeneration === undefined ? {} : { controllerGeneration: binding.controllerGeneration }), ...(binding.claimReceiptRef === undefined ? {} : { claimReceiptRef: binding.claimReceiptRef }), ...(binding.claimReceiptDigest === undefined ? {} : { claimReceiptDigest: binding.claimReceiptDigest }), ...(binding.leaseGeneration === undefined ? {} : { leaseGeneration: binding.leaseGeneration }), ...(binding.canonicalRoot === undefined ? {} : { canonicalRoot: binding.canonicalRoot }), ...(binding.canonicalCwd === undefined ? {} : { canonicalCwd: binding.canonicalCwd }) } }, null, 2)}\n`);
}
function finalizePendingRecord(dir: string, pendingId: string, cleanupConfirmed: boolean, releaseConfirmed: boolean): void {
  const pendingFile = path.join(dir, `pending-${pendingId}.json`);
  if (!existsSync(pendingFile)) return;
  if (cleanupConfirmed && releaseConfirmed) {
    let hasEvidence = false;
    for (const name of readdirSync(dir)) {
      if (name.startsWith('pending-') || !name.endsWith('.json')) continue;
      try {
        const raw = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as { accessBinding?: { pendingId?: unknown } };
        if (raw.accessBinding?.pendingId === pendingId) { hasEvidence = true; break; }
      } catch { /* 忽略损坏的旧证据文件 */ }
    }
    if (hasEvidence) { rmSync(pendingFile, { force: true }); return; }
  }
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(readFileSync(pendingFile, 'utf8')) as Record<string, unknown>; } catch { return; }
  raw.cleanup = cleanupConfirmed ? 'confirmed' : 'unknown';
  const binding = (raw.accessBinding ?? {}) as Record<string, unknown>;
  raw.accessBinding = { ...binding, releaseConfirmed: cleanupConfirmed && releaseConfirmed, ...(cleanupConfirmed ? {} : { cleanupUnconfirmed: true }) };
  atomicWriteFile(pendingFile, `${JSON.stringify(raw, null, 2)}\n`);
}
function pendingReconcileFiles(runDir: string | undefined): string[] {
  if (runDir === undefined) return [];
  const dir = path.join(runDir, 'check-evidence');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json')).filter((name) => {
    try {
      const raw = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as { id?: unknown; checkId?: unknown; accessBinding?: { releaseConfirmed?: unknown; reconciled?: unknown } };
      if (raw.accessBinding === undefined) return raw.checkId !== undefined || raw.id !== undefined;
      return raw.accessBinding.releaseConfirmed === false && raw.accessBinding.reconciled !== true;
    } catch { return false; }
  });
}
const WORKFLOW_TOOL = 'workflow';

interface EntryEvidenceFile {
  readonly reproduction?: { readonly digest: string; readonly content: string };
  readonly alternative?: { readonly digest: string; readonly content: string };
  readonly equivalence?: { readonly digest: string; readonly content: string };
  readonly performance?: { readonly digest: string; readonly metric: string; readonly baseline: number; readonly target: number; readonly actual?: number; readonly direction: 'increase' | 'decrease' };
}

function readEntryEvidence(runDir: string): EntryEvidenceFile {
  const file = path.join(runDir, 'entry-evidence.json');
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')) as EntryEvidenceFile; } catch { return {}; }
}

function entryEvidenceForPlaybook(runDir: string, playbook: PlaybookDefinition, approvedRecords: readonly ApprovalRecord[]): Partial<Pick<PlaybookEntryInput, 'bug' | 'refactor' | 'performance'>> {
  const stored = readEntryEvidence(runDir);
  const approved = (kind: ApprovalKind, digest: string): boolean => approvedRecords.some((record) => record.kind === kind && record.status === 'approved' && record.targetDigest === digest);
  if (playbook.id.startsWith('bug-fix')) {
    if (stored.reproduction !== undefined && approved('reproduction', stored.reproduction.digest)) return { bug: { reproduced: true, reproductionDigest: stored.reproduction.digest } };
    if (stored.alternative !== undefined && approved('alternative-check', stored.alternative.digest)) return { bug: { reproduced: false, approvedAlternativeDigest: stored.alternative.digest } };
  }
  if (playbook.id.startsWith('refactoring') && stored.equivalence !== undefined && approved('equivalence', stored.equivalence.digest)) return { refactor: { equivalenceDigest: stored.equivalence.digest } };
  if (playbook.id.startsWith('performance') && stored.performance !== undefined && approved('performance', stored.performance.digest)) {
    const value = stored.performance;
    return { performance: { metric: value.metric, baseline: value.baseline, target: value.target, direction: value.direction, ...(value.actual === undefined ? {} : { actual: value.actual }) } };
  }
  return {};
}

export interface HostContext {
  cwd: string;
  hasUI?: boolean;
  sessionManager: { getSessionId(): string };
  ui?: { setStatus?(key: string, text: string | undefined): void; notify?(message: string, type?: string): void; confirm?(title: string, message: string): Promise<boolean>; select?(title: string, options: string[]): Promise<string | undefined> };
  executeTool?(name: string, args: unknown, options?: { signal?: AbortSignal }): Promise<{ isError: boolean; result?: { details?: unknown; content?: readonly { type: string; text?: string }[] } }>;
}

export interface WorkflowHostDeps {
  agentDir: string;
  playbooks: PlaybookRegistry;
  defaultPlaybookId: string;
  planPlaybookId: string;
  /** 生产入口开启后，coding 写入门禁、task-loop 与 finalize 全部由持久 stage 驱动。 */
  enforceProductionGates?: boolean;
  /** 按 family+risk 自动选择变体；缺省保持显式 playbookId。 */
  autoPlaybook?: boolean;
  /** H2-06：同一 Registry 的 Direct/Managed 自动选择。 */
  registry?: WorkflowRegistryV2;
  /** 定义来源:package/global/project，用于状态与投影。 */
  definitionSources?: ReadonlyMap<string, 'package' | 'global' | 'project'>;
  autoActivate?: boolean;
  selection?: SelectionPolicy;
  /** H2-06/V11 fixture：预授权 autoInline 根；缺省不预授权写。 */
  autoInline?: { enabled: boolean; roots?: readonly string[] };
  proposedRisk?: Risk;
  riskSignals?: RiskSignals | ((ctx: HostContext, input: { goal: string; plan: boolean }) => RiskSignals);
  /** 启动入口证据；返回 undefined 表示该启动不启用 H4 门禁。 */
  entry?: (ctx: HostContext, input: { goal: string; plan: boolean; playbook: PlaybookDefinition; risk: Risk }) => Omit<PlaybookEntryInput, 'playbook'> | undefined;
  /** H2-02 命令 Plan 的真实只读委派与 Gate lease；缺省时仅创建 plan run。 */
  evidence?: (ctx: HostContext, run: WorkflowRun) => Omit<GateContext, 'run'>;
  repair?: { maxRounds?: number };
  /** 打开 Annotate v2 内容绑定审批；缺省使用 native confirm。 */
  /** true=始终 Annotate；'auto'=按风险/内容复杂度；缺省 native。 */
  annotate?: boolean | 'auto';
  runtime?: HostRuntimePorts | undefined;
  /** H7-05：host 签发的独立评审端口；缺省时 review 动作失败而不是接受调用方 verdict。 */
  review?: ReviewPort | undefined;
  /** H2-06 fixture：自动 Bug Fix 的真实执行端口；缺省不伪造完成。 */
  autoBugFixAvailable?: ((ctx: HostContext) => boolean) | undefined;
  autoBugFix?: ((ctx: HostContext, run: WorkflowRun) => Promise<{ status: 'completed' | 'failed'; reasons: readonly string[]; evidenceIds?: readonly string[]; gateContext?: GateContext }>) | undefined;
  approvalUI?: (ctx: HostContext, input: { requestId: string; kind: ApprovalKind; title: string; content: string; displayedDigest: string }) => Promise<{ decision: 'approve' } | { decision: 'reject' } | { decision: 'close' } | { decision: 'feedback'; text: string } | undefined>;
  gate?: GateClient | undefined;
  plan?: {
    spec: PlanCoverageSpec;
    delegation: PlanDelegationPort;
    gate: PlanLeasePort;
    root?: string;
  };
}

interface HostPi {
  on(event: string, handler: (event: unknown, ctx: HostContext) => unknown): unknown;
  registerCommand(name: string, options: { description: string; handler: (args: string, ctx: HostContext) => unknown }): void;
  events?: { emit(name: string, data: unknown): unknown; on(name: string, handler: (event: any) => unknown): () => void };
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    execute: (toolCallId: string, params: Record<string, unknown>, signal: unknown, onUpdate: unknown, ctx: HostContext) => Promise<unknown>;
  }): void;
  sendMessage(message: { customType: string; content: string; display: boolean }, options?: { triggerTurn?: boolean }): void;
}

export interface WorkflowHostState {
  sessionId?: string;
  generation: number;
  store?: WorkflowStore | undefined;
  playbook?: PlaybookDefinition | undefined;
  consumedHandoff?: string | undefined;
  planResult?: CommandPlanResult | undefined;
  planGoal?: string | undefined;
  sameBatchBarrier?: boolean | undefined;
  pendingActivation?: { workflowId: string; goal: string } | undefined;
  staleRun?: { runId: string; playbookId: string } | undefined;
  scopeAuthorized?: boolean | undefined;
  scopeRequired?: boolean | undefined;
  scopeDigest?: string | undefined;
  scopeAllowedPaths?: readonly string[] | undefined;
  scopeRoot?: string | undefined;
  scopeBaselineDigest?: string | undefined;
  selection?: SelectionPolicy | undefined;
  explicitSelection?: string | undefined;
  enabled?: boolean | undefined;
  executionConstraint?: 'default' | 'plan' | undefined;
  preferences?: SessionPreferenceStore | undefined;
  gateResults?: GateResultsStore | undefined;
  repairLoop?: RepairLoop | undefined;
  repairFile?: string | undefined;
  approvalStore?: ApprovalStore | undefined;
  approvals: GateApproval[];
  drafts?: ReadOnlyDrafts | undefined;
  fanout?: FanoutRun | undefined;
  annotate?: AnnotateReviewCoordinator | undefined;
  controller?: { readonly lock: ControllerLock; readonly token: string; readonly runDir: string } | undefined;
  sddActive?: boolean;
  runtime?: { readonly owner: HostRuntimeOwner; readonly workspace?: HostRuntimeWorkspace; readonly ownerRef: string } | undefined;
  todoBridge?: SessionTodoBridge | undefined;
  previousGoal?: string | undefined;
  runtimeRestoreRequired?: boolean | undefined;
  runtimeAttach?: Promise<void> | undefined;
  reconcileRequired?: boolean | undefined;
  executeTool?: HostContext['executeTool'] | undefined;
}

function text(value: string, details: unknown = null, isError = false) {
  return { content: [{ type: 'text' as const, text: value }], details, isError };
}

export function createWorkflowHost(pi: HostPi, deps: WorkflowHostDeps) {
  const state: WorkflowHostState = { generation: 0, approvals: [] };
  let hostTaskDepth = 0;
  const draftsFile = (runDir: string): string => path.join(runDir, 'drafts.json');
  const persistDrafts = (): void => {
    const runDir = state.controller?.runDir;
    if (runDir === undefined || state.drafts === undefined) return;
    atomicWriteFile(draftsFile(runDir), `${JSON.stringify(state.drafts.snapshot(), null, 2)}\n`);
  };
  const loadDrafts = (runDir: string): void => {
    const drafts = new ReadOnlyDrafts();
    const file = draftsFile(runDir);
    if (existsSync(file)) {
      try { drafts.restore(JSON.parse(readFileSync(file, 'utf8')) as Parameters<ReadOnlyDrafts['restore']>[0]); } catch { /* malformed cache stays empty */ }
    }
    state.drafts = drafts;
  };
  pi.events?.on('jackice:session-todo:snapshot:v1', (event: unknown) => {
    state.todoBridge?.apply(event);
  });

  const sourceOf = (workflowId: string): 'package' | 'global' | 'project' => deps.definitionSources?.get(workflowId) ?? deps.definitionSources?.get(workflowId.replace(/-(?:simple|standard|complex)$/u, '')) ?? 'package';
  const describe = (run: WorkflowRun): string => `${run.mode}/${run.risk} ${run.status} @ ${run.cursor.stageId} · source=${sourceOf(run.playbookId)}`;
  const publishProjection = (ctx: HostContext): void => {
    if (state.store === undefined || state.playbook === undefined || pi.events === undefined) return;
    const run = state.store.load();
    if (run === undefined) return;
    const projection = buildWorkflowProjection({
      run,
      playbook: state.playbook,
      generation: state.generation,
      selection: state.selection?.kind ?? 'auto',
      executionConstraint: state.executionConstraint ?? 'default',
      definitionSource: sourceOf(run.playbookId),
      gateRequired: run.mode === 'coding',
    });
    pi.events.emit('jackice:workflow:projection:v2', projection);
  };
  const render = (ctx: HostContext): void => {
    if (state.store === undefined) return;
    ctx.ui?.setStatus?.('workflow', describe(state.store.load() as WorkflowRun));
    publishProjection(ctx);
  };
  const current = (): WorkflowRun | undefined => state.store?.load();
  const currentDependencyMap = (runId: string, kinds: readonly ApprovalKind[]): Record<string, string> => {
    const records = state.approvalStore?.list(runId) ?? [];
    const map: Record<string, string> = {};
    for (const kind of kinds) {
      const latest = records
        .filter((record) => record.kind === kind && record.status === 'approved')
        .sort((left, right) => (left.decidedAt ?? 0) - (right.decidedAt ?? 0))
        .at(-1);
      if (latest !== undefined) map[kind] = latest.targetDigest;
    }
    return map;
  };
  const invalidateApprovalKind = (runId: string, kind: ApprovalKind): void => {
    if (state.approvalStore === undefined) return;
    for (const record of state.approvalStore.list(runId)) {
      if (record.kind !== kind || (record.status !== 'approved' && record.status !== 'pending')) continue;
      try { state.approvalStore.invalidate(record.requestId); } catch { /* 保留原记录供对账 */ }
    }
    state.approvals = state.approvals.filter((approval) => approval.kind !== kind);
  };
  const deliverableDigestFor = (runId: string): string | undefined => state.drafts?.list().filter((artifact) => artifact.id.startsWith(`${runId}:`)).at(-1)?.digest;
  const apply = (event: WorkflowEvent, ctx?: HostContext): WorkflowRun => {
    if (state.store === undefined) throw new Error('no workflow run');
    const result = state.store.apply(event);
    if (ctx !== undefined) render(ctx);
    return result.run;
  };
  const saveRepair = (): void => {
    if (state.repairLoop === undefined || state.repairFile === undefined) return;
    atomicWriteFile(state.repairFile, `${JSON.stringify(state.repairLoop.snapshot(), null, 2)}\n`);
  };

  const withReadyRetry = async <T>(operation: () => Promise<T>): Promise<T> => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try { return await operation(); }
      catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        if (!/NOT_READY/u.test(message) || attempt === 19) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw lastError;
  };

  const attachRuntime = async (runDir: string, run: WorkflowRun, ctx: HostContext, store: WorkflowStore): Promise<void> => {
    const runtimeFile = path.join(runDir, 'runtime.json');
    const intentFile = path.join(runDir, 'activation-intent.json');
    if (deps.runtime === undefined || !existsSync(runtimeFile)) {
      if (deps.runtime !== undefined && run.mode === 'coding' && existsSync(intentFile)) {
        try {
          const intent = JSON.parse(readFileSync(intentFile, 'utf8')) as { ownerRef?: unknown; operationId?: unknown; nonce?: unknown; baseOid?: unknown; runId?: unknown };
          if (intent.ownerRef === run.sessionId && intent.operationId === run.id && intent.runId === run.id && typeof intent.nonce === 'string' && typeof intent.baseOid === 'string') {
            let opened: HostRuntimeOwner | undefined;
            try { opened = await withReadyRetry(() => deps.runtime!.openOwner({ ownerRef: intent.ownerRef as string, operationId: intent.operationId as string, nonce: intent.nonce as string })); } catch { /* owner may not exist */ }
            let workspace: HostRuntimeWorkspace | undefined;
            try {
              const reopened = await withReadyRetry(() => deps.runtime!.openWorkspace({ ownerRef: intent.ownerRef as string, operationId: intent.operationId as string, baseOid: intent.baseOid as string }));
              workspace = reopened;
              try { await deps.runtime!.closeWorkspace({ operationId: `${run.id}-activation-reconcile`, ref: reopened.ref }); } catch { /* retain on failure */ }
            } catch { /* workspace may not exist or cannot be proven */ }
            if (opened !== undefined) { try { await deps.runtime!.closeOwner({ ownerRef: intent.ownerRef as string, token: opened.token }); } catch { /* retain */ } }
            atomicWriteFile(path.join(runDir, 'activation-reconciled.json'), `${JSON.stringify({ version: 1, runId: run.id, operationId: run.id, ownerClosed: opened !== undefined, workspaceFound: workspace !== undefined, reconciledAt: Date.now() }, null, 2)}\n`);
            state.reconcileRequired = true;
            state.runtimeRestoreRequired = true;
          }
        } catch { state.reconcileRequired = true; state.runtimeRestoreRequired = true; }
      }
      state.runtimeRestoreRequired = run.mode === 'coding' && state.runtime?.workspace === undefined;
      return;
    }
    let openedOwner: HostRuntimeOwner | undefined;
    let openedOwnerRef: string | undefined;
    try {
      const meta = JSON.parse(readFileSync(runtimeFile, 'utf8')) as { ownerRef?: unknown; operationId?: unknown; nonce?: unknown; workspaceRef?: { workspaceId?: unknown; generation?: unknown }; root?: unknown };
      if (process.env.PI_WORKFLOW_DEBUG === '1') console.error(`[workflow-restore-meta] ${JSON.stringify({ meta, runId: run.id, sessionId: run.sessionId })}`);
      if (typeof meta.ownerRef === 'string' && typeof meta.operationId === 'string' && typeof meta.nonce === 'string' && meta.operationId === run.id && meta.ownerRef === run.sessionId) {
        const restoreOwnerRef = meta.ownerRef;
        const restoreOperationId = meta.operationId;
        const restoreNonce = meta.nonce;
        openedOwnerRef = restoreOwnerRef;
        openedOwner = await withReadyRetry(() => deps.runtime!.openOwner({ ownerRef: restoreOwnerRef, operationId: restoreOperationId, nonce: restoreNonce }));
        let workspace: HostRuntimeWorkspace | undefined;
        if (meta.workspaceRef !== null && typeof meta.workspaceRef === 'object' && typeof meta.workspaceRef.workspaceId === 'string' && Number.isInteger(meta.workspaceRef.generation) && typeof meta.root === 'string') {
          const ref = { workspaceId: meta.workspaceRef.workspaceId, generation: meta.workspaceRef.generation as number };
          const viewed = await withReadyRetry(() => deps.runtime!.inspectWorkspace({ ref }));
          if (process.env.PI_WORKFLOW_DEBUG === '1') console.error(`[workflow-restore-workspace] ${JSON.stringify({ viewed, metaRoot: meta.root })}`);
          if (viewed.state === 'ready' && viewed.root === meta.root) workspace = { ref, root: viewed.root };
        }
        if (state.store !== store) {
          try { await deps.runtime.closeOwner({ ownerRef: restoreOwnerRef, token: openedOwner.token }); } catch { /* best effort */ }
          return;
        }
        state.runtime = { owner: openedOwner, ...(workspace === undefined ? {} : { workspace }), ownerRef: restoreOwnerRef };
        state.runtimeRestoreRequired = run.mode === 'coding' && state.runtime?.workspace === undefined;
        render(ctx);
      }
    } catch (error) {
      if (process.env.PI_WORKFLOW_DEBUG === '1') console.error(`[workflow-restore] ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      if (openedOwner !== undefined && openedOwnerRef !== undefined) {
        try { await deps.runtime.closeOwner({ ownerRef: openedOwnerRef, token: openedOwner.token }); } catch { /* best effort */ }
      }
      if (state.store === store) {
        state.runtime = undefined;
        state.runtimeRestoreRequired = run.mode === 'coding';
      }
    }
  };

  const restoreRun = async (ctx: HostContext): Promise<void> => {
    if (state.store !== undefined) return;
    const runsRoot = path.join(deps.agentDir, 'workflows', 'v2', 'runs');
    if (!existsSync(runsRoot)) return;
    for (const runId of readdirSync(runsRoot).sort().reverse()) {
      const runDir = path.join(runsRoot, runId);
      const store = new WorkflowStore(runDir);
      let run: WorkflowRun | undefined;
      try { run = store.load(); } catch { continue; }
      if (run === undefined || run.sessionId !== state.sessionId || run.status === 'completed' || run.status === 'cancelled') continue;
      const playbook = deps.playbooks.get(run.playbookId);
      if (playbook === undefined || digestPlaybook(playbook) !== run.playbookDigest) {
        state.staleRun = { runId: run.id, playbookId: run.playbookId };
        continue;
      }
      let controller;
      try { controller = new ControllerLock(runDir).acquire({ sessionId: state.sessionId ?? 'unknown-session', generation: state.generation }); }
      catch { continue; }
      state.store = store;
      state.playbook = playbook;
      state.controller = { lock: new ControllerLock(runDir), token: controller.token, runDir };
      state.runtime = undefined;
      state.runtimeRestoreRequired = run.mode === 'coding';
      state.runtimeAttach = attachRuntime(runDir, run, ctx, store);
      state.reconcileRequired = pendingReconcileFiles(runDir).length > 0 || existsSync(path.join(runDir, 'task-loop-intent.json'));
      state.gateResults = new GateResultsStore(runDir);
      state.repairFile = path.join(runDir, 'repair.json');
      state.repairLoop = deps.repair === undefined ? undefined : new RepairLoop({ ...(deps.repair.maxRounds === undefined ? {} : { maxRounds: deps.repair.maxRounds }) });
      state.approvalStore = new ApprovalStore(runDir);
      loadDrafts(runDir);
      state.approvals = state.approvalStore.list(run.id).filter((record) => record.status === 'approved').map((record) => ({ kind: record.kind as GateApproval['kind'], targetDigest: record.targetDigest }));
      const scopeApproval = state.approvalStore.list(run.id).find((record) => record.kind === 'scope' && record.status === 'approved');
      const scopeAuthorization = (() => {
        try {
          return JSON.parse(readFileSync(path.join(runDir, 'scope-authorization.json'), 'utf8')) as { runId?: unknown; digest?: unknown; canonicalRoot?: unknown; allowedPaths?: unknown; baselineDigest?: unknown };
        } catch { return undefined; }
      })();
      const scopeValid = scopeApproval !== undefined && scopeAuthorization?.runId === run.id && scopeAuthorization?.digest === scopeApproval.targetDigest
        && typeof scopeAuthorization?.canonicalRoot === 'string' && Array.isArray(scopeAuthorization?.allowedPaths) && scopeAuthorization.allowedPaths.every((value) => typeof value === 'string')
        && typeof scopeAuthorization?.baselineDigest === 'string';
      state.scopeAuthorized = scopeValid;
      state.scopeRequired = run.mode === 'coding' || run.mode === 'writing';
      state.scopeDigest = scopeValid ? scopeApproval?.targetDigest : undefined;
      state.scopeAllowedPaths = scopeValid ? scopeAuthorization?.allowedPaths as string[] : undefined;
      state.scopeRoot = scopeValid ? scopeAuthorization?.canonicalRoot as string : undefined;
      state.scopeBaselineDigest = scopeValid ? scopeAuthorization?.baselineDigest as string : undefined;
      const planFile = path.join(runDir, 'plan-result.json');
      if (existsSync(planFile)) {
        try { state.planResult = JSON.parse(readFileSync(planFile, 'utf8')) as CommandPlanResult; } catch { /* ignore malformed presentation cache */ }
      }
      if (run.status === 'finalizing') {
        void (async () => {
          let finalLease: { leaseId: string; token: string } | undefined;
          try {
            if (state.runtimeAttach !== undefined) await state.runtimeAttach;
            if (state.store !== store) return;
            const workspace = state.runtime?.workspace;
            if (workspace === undefined || deps.runtime === undefined) { state.reconcileRequired = true; return; }
            const requestFile = path.join(runDir, 'finalize-request.json');
            if (!existsSync(requestFile)) { state.reconcileRequired = true; return; }
            const request = JSON.parse(readFileSync(requestFile, 'utf8')) as { runId?: unknown; report?: unknown };
            if (request.runId !== run.id || request.report === null || typeof request.report !== 'object') { state.reconcileRequired = true; return; }
            if (deps.gate !== undefined) {
              const grant = await deps.gate.tryAcquire({ ownerRef: state.runtime?.ownerRef ?? run.sessionId, requestId: randomUUID() });
              if (!grant.granted) throw new Error('GATE_LEASE_BUSY');
              finalLease = { leaseId: grant.leaseId, token: grant.token };
            }
            const receipt = await finalizeManaged({
              runDir,
              report: request.report as Parameters<typeof finalizeManaged>[0]['report'],
              ports: {
                async retainWorkspace(inputRef) {
                  const closed = await deps.runtime?.closeWorkspace({ operationId: `final-retain-${run.id}`, ref: inputRef });
                  if (closed?.state !== 'closed' || closed.workspaceId !== inputRef.workspaceId || closed.generation !== inputRef.generation) return { state: 'unknown' as const };
                  return { state: 'closed' as const };
                },
                async closeOwner() {
                  const ownerRef = state.runtime?.ownerRef ?? run.sessionId;
                  const generation = state.runtime?.owner.generation;
                  const closed = await deps.runtime?.closeOwner({ ownerRef, token: state.runtime?.owner.token ?? '' });
                  if (closed?.state !== 'closed' || closed.ownerRef !== ownerRef || closed.generation !== generation) throw new Error('OWNER_CLOSE_UNCONFIRMED');
                  return { state: 'closed' as const };
                },
              },
            });
            if (!receipt.retained || !receipt.ownerClosed) { state.reconcileRequired = true; return; }
            if (state.store !== store) return;
            apply({ type: 'FINALIZE_COMPLETE', receiptDigest: receipt.report.digest }, ctx);
            state.runtime = undefined;
            state.runtimeRestoreRequired = false;
            rmSync(path.join(runDir, 'runtime.json'), { force: true });
            render(ctx);
          } catch {
            if (state.store === store) state.reconcileRequired = true;
          } finally {
            if (finalLease !== undefined && deps.gate !== undefined) {
              try { await deps.gate.release(finalLease); } catch { if (state.store === store) state.reconcileRequired = true; }
            }
          }
        })();
      }
      render(ctx);
      return;
    }
  };

  const recoveryGate = (): GateClient | undefined => {
    if (deps.gate !== undefined) return deps.gate;
    const candidate = deps.plan?.gate as unknown as Partial<GateClient> | undefined;
    if (candidate !== undefined && typeof candidate.query === 'function' && typeof candidate.recoverRelease === 'function') return candidate as GateClient;
    return undefined;
  };
  const reconcileRetainedChecks = async (runDir: string, checkId?: string): Promise<{ recovered: Array<{ evidenceId: string; checkId: string; leaseRecovered: boolean; claimRecovered: boolean }>; failed: Array<{ evidenceId: string; checkId: string; reason: string }> }> => {
    const dir = path.join(runDir, 'check-evidence');
    const recovered: Array<{ evidenceId: string; checkId: string; leaseRecovered: boolean; claimRecovered: boolean }> = [];
    const failed: Array<{ evidenceId: string; checkId: string; reason: string }> = [];
    if (!existsSync(dir)) return { recovered, failed };
    const gate = recoveryGate();
    const recoverProtection = async (binding: { leaseRef?: unknown; claimRef?: unknown; ownerRef?: unknown; requestId?: unknown; workspaceRef?: { workspaceId?: unknown; generation?: unknown }; operationIds?: { release?: unknown } }, evidenceId: string): Promise<{ problems: string[]; claimRecovered: boolean; leaseRecovered: boolean }> => {
      const problems: string[] = [];
      const needsLease = typeof binding.leaseRef === 'string' && binding.leaseRef.length > 0;
      const needsClaim = typeof binding.claimRef === 'string' && binding.claimRef !== 'non-coding';
      if (!needsLease && !needsClaim) problems.push('RECOVERY_BINDING_MISSING');
      let claimRecovered = false;
      if (needsClaim) {
        if (deps.runtime === undefined) problems.push('RUNTIME_UNAVAILABLE');
        else if (typeof binding.claimRef !== 'string' || binding.workspaceRef === undefined || typeof binding.workspaceRef.workspaceId !== 'string' || !Number.isInteger(binding.workspaceRef.generation)) problems.push('CLAIM_BINDING_INVALID');
        else {
          try {
            const releaseOperationId = typeof binding.operationIds?.release === 'string' && binding.operationIds.release.length > 0 ? binding.operationIds.release : `reconcile-${evidenceId}`;
            await deps.runtime.recoverWorkspaceClaim({ operationId: releaseOperationId, ref: { workspaceId: binding.workspaceRef.workspaceId, generation: binding.workspaceRef.generation as number }, claimRef: binding.claimRef, cleanupConfirmed: true });
            claimRecovered = true;
          } catch (error) { problems.push(`CLAIM_RECOVER_FAILED:${error instanceof Error ? error.message : String(error)}`); }
        }
      }
      let leaseRecovered = false;
      if (needsLease && problems.length === 0) {
        if (gate === undefined) problems.push('GATE_RECOVERY_UNAVAILABLE');
        else if (typeof binding.ownerRef !== 'string' || typeof binding.requestId !== 'string') problems.push('LEASE_RECOVERY_BINDING_INVALID');
        else {
          try {
            const result = await recoverManagedCheckLease({ gate, ownerRef: binding.ownerRef, requestId: binding.requestId, cleanupConfirmed: true });
            leaseRecovered = result.recovered;
          } catch (error) { problems.push(`LEASE_RECOVER_FAILED:${error instanceof Error ? error.message : String(error)}`); }
        }
      }
      return { problems, claimRecovered, leaseRecovered };
    };
    const entries = readdirSync(dir).filter((entry) => entry.endsWith('.json'));
    for (const name of entries.filter((entry) => !entry.startsWith('pending-'))) {
      const file = path.join(dir, name);
      let raw: Record<string, unknown>;
      try { raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>; } catch { continue; }
      if (checkId !== undefined && raw.checkId !== checkId) continue;
      const evidenceId = String(raw.id ?? name);
      const recordCheckId = String(raw.checkId ?? '');
      const binding = raw.accessBinding as { leaseRef?: unknown; claimRef?: unknown; ownerRef?: unknown; requestId?: unknown; workspaceRef?: { workspaceId?: unknown; generation?: unknown }; operationIds?: { release?: unknown }; releaseConfirmed?: unknown; cleanupUnconfirmed?: unknown; pendingId?: unknown; reconciled?: unknown } | undefined;
      if (binding === undefined) { failed.push({ evidenceId, checkId: recordCheckId, reason: 'RECONCILE_BINDING_MISSING' }); continue; }
      if (binding.releaseConfirmed !== false || binding.reconciled === true) continue;
      if (raw.cleanup !== 'confirmed' || binding.cleanupUnconfirmed === true) {
        failed.push({ evidenceId, checkId: recordCheckId, reason: 'CLEANUP_UNPROVEN_OFFLINE_REPAIR_REQUIRED' });
        continue;
      }
      const { problems, claimRecovered, leaseRecovered } = await recoverProtection(binding, evidenceId);
      if (problems.length > 0) { failed.push({ evidenceId, checkId: recordCheckId, reason: problems.join(',') }); continue; }
      raw.accessBinding = { ...binding, releaseConfirmed: false, reconciled: true, reconciledAt: Date.now(), ...(leaseRecovered ? { leaseRecovered: true } : {}), ...(claimRecovered ? { claimRecovered: true } : {}) };
      atomicWriteFile(file, `${JSON.stringify(raw, null, 2)}\n`);
      if (typeof binding.pendingId === 'string') rmSync(path.join(dir, `pending-${binding.pendingId}.json`), { force: true });
      recovered.push({ evidenceId, checkId: recordCheckId, leaseRecovered, claimRecovered });
    }
    for (const name of entries.filter((entry) => entry.startsWith('pending-'))) {
      const file = path.join(dir, name);
      if (!existsSync(file)) continue;
      let raw: Record<string, unknown>;
      try { raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>; } catch { continue; }
      if (checkId !== undefined && raw.checkId !== checkId) continue;
      const evidenceId = String(raw.id ?? name);
      const recordCheckId = String(raw.checkId ?? '');
      const binding = raw.accessBinding as { leaseRef?: unknown; claimRef?: unknown; ownerRef?: unknown; requestId?: unknown; workspaceRef?: { workspaceId?: unknown; generation?: unknown }; operationIds?: { release?: unknown }; releaseConfirmed?: unknown; pendingId?: unknown; reconciled?: unknown } | undefined;
      if (binding === undefined) { failed.push({ evidenceId, checkId: recordCheckId, reason: 'RECONCILE_BINDING_MISSING' }); continue; }
      if (binding.releaseConfirmed !== false || binding.reconciled === true) continue;
      if (raw.cleanup !== 'confirmed') {
        failed.push({ evidenceId, checkId: recordCheckId, reason: 'CLEANUP_UNPROVEN_OFFLINE_REPAIR_REQUIRED' });
        continue;
      }
      const { problems, claimRecovered, leaseRecovered } = await recoverProtection(binding, evidenceId);
      if (problems.length > 0) { failed.push({ evidenceId, checkId: recordCheckId, reason: problems.join(',') }); continue; }
      rmSync(file, { force: true });
      recovered.push({ evidenceId, checkId: recordCheckId, leaseRecovered, claimRecovered });
    }
    return { recovered, failed };
  };

  const executeHostTask = async (ctx: HostContext, agent: string, task: string, name: string): Promise<HostTaskOutcome> => {
    if (ctx.executeTool === undefined) throw new Error('NESTED_TASK_UNAVAILABLE');
    if (READ_ONLY_TASK_AGENTS.includes(agent)) {
      const roots = [ctx.cwd, ...(state.runtime?.workspace?.root === undefined ? [] : [state.runtime.workspace.root])];
      if (!roots.every((root) => readOnlyTaskAgent(deps.agentDir, root, agent))) throw new Error(`READ_ONLY_ROLE_CONFIG_INVALID:${agent}`);
    }
    hostTaskDepth += 1;
    const operationId = `host-task-${randomUUID()}`;
    try {
    apply({ type: 'DISPATCH', operationId, members: 1, requested: 1 }, ctx);
    const run = async () => ctx.executeTool!('task', {
      action: 'run', goal: task.slice(0, 1024), mode: 'foreground', tasks: [{ agent, task, name }],
      ...(state.runtime?.workspace === undefined ? {} : { workspaceRef: { ...state.runtime.workspace.ref } }),
    });
    let outcome = await run();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const reported = outcome as unknown as { isError?: unknown; error?: unknown; result?: { content?: Array<{ text?: unknown }> } };
      const errorTexts = [
        ...(typeof reported.error === 'string' ? [reported.error] : []),
        ...(Array.isArray(reported.result?.content) ? reported.result.content.flatMap((part) => typeof part?.text === 'string' ? [part.text] : []) : []),
      ];
      if (reported.isError !== true || !errorTexts.some((entry) => entry.includes('Concurrency limit exceeded'))) break;
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      outcome = await run();
    }
    const details = outcome.result?.details as { items?: readonly { ref?: { runId?: string; attemptId?: string }; reusedFrom?: unknown; reuseKey?: unknown; outcome?: { result?: { output?: unknown; state?: unknown; cleanup?: unknown; reusedFrom?: unknown; reuseKey?: unknown } } }[] } | undefined;
    const first = details?.items?.[0];
    const reference = first?.ref;
    const agentOutput = first?.outcome?.result?.output;
    const textContent = typeof agentOutput === 'string' ? agentOutput : (outcome.result?.content ?? []).filter((part) => part.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('');
    if (typeof reference?.runId === 'string' && typeof reference?.attemptId === 'string') {
      apply({ type: 'BIND_RECEIPT', operationId, requestDigest: createHash('sha256').update(JSON.stringify({ agent, task, name })).digest('hex'), members: [{ index: 0, runId: reference.runId, attemptId: reference.attemptId }] }, ctx);
    }
    const firstResult = first?.outcome?.result;
    const reusedFrom = firstResult?.reusedFrom ?? first?.reusedFrom;
    const reuseKey = firstResult?.reuseKey ?? first?.reuseKey;
    return {
      isError: outcome.isError,
      text: textContent,
      ...(typeof reference?.runId === 'string' && typeof reference?.attemptId === 'string' ? { ref: { runId: reference.runId, attemptId: reference.attemptId } } : {}),
      ...(typeof firstResult?.state === 'string' ? { state: firstResult.state } : {}),
      ...(reusedFrom === undefined ? {} : { reusedFrom }),
      ...(reuseKey === undefined ? {} : { reuseKey }),
      cleanup: firstResult?.cleanup === 'confirmed' ? 'confirmed' : 'unknown',
    };
    } finally {
      try { apply({ type: 'SETTLE', operationId }, ctx); } catch { /* 已绑定或失败后保持可对账 */ }
      hostTaskDepth -= 1;
    }
  };
  const create = async (input: { goal: string; plan: boolean; playbookId?: string; modeOverride?: 'coding' | 'writing' | 'plan'; riskOverride?: Risk }, ctx: HostContext): Promise<WorkflowRun> => {
    const basePlaybookId = input.plan ? deps.planPlaybookId : (input.playbookId ?? deps.defaultPlaybookId);
    const mode = input.modeOverride ?? (input.plan ? 'plan' : 'coding');
    const configuredRisk = /-(simple|standard|complex)$/u.exec(basePlaybookId)?.[1] as Risk | undefined;
    const signals = typeof deps.riskSignals === 'function' ? deps.riskSignals(ctx, input) : deps.riskSignals ?? {};
    const { risk } = effectiveRisk(input.riskOverride ?? deps.proposedRisk ?? configuredRisk ?? 'standard', signals);
    const family = basePlaybookId.replace(/-(simple|standard|complex)$/u, '');
    const playbook = input.playbookId !== undefined && input.riskOverride === undefined && configuredRisk === risk
      ? deps.playbooks.get(input.playbookId) ?? (() => { throw new Error(`playbook not found: ${input.playbookId}`); })()
      : deps.autoPlaybook === true || input.riskOverride !== undefined || input.playbookId !== undefined
        ? deps.playbooks.selectVariant({ mode, playbook: family, risk })
        : deps.playbooks.select({ mode, playbookId: basePlaybookId, risk });
    if (playbook.mode !== mode) throw new Error(`playbook ${playbook.id} belongs to mode ${playbook.mode}`);
    const entry = deps.entry?.(ctx, { goal: input.goal, plan: input.plan, playbook, risk });
    if (entry !== undefined) {
      const validation = validatePlaybookEntry({ playbook, ...entry });
      if (!validation.ok) throw new Error(`PLAYBOOK_ENTRY_BLOCKED: ${validation.reasons.join(', ')}`);
    }
    const runId = randomUUID();
    const runDir = path.join(deps.agentDir, 'workflows', 'v2', 'runs', runId);
    const ownerRef = state.sessionId ?? 'unknown-session';
    let runtimeOwner: HostRuntimeOwner | undefined;
    let runtimeWorkspace: HostRuntimeWorkspace | undefined;
    const runtimeNonce = randomUUID();
    let baseOid: string | undefined;
    if (deps.runtime !== undefined && mode === 'coding') {
      try { baseOid = execFileSync('git', ['-C', ctx.cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); }
      catch { throw new Error('RUNTIME_WORKSPACE_UNAVAILABLE: cwd is not a Git commit'); }
    }
    let controllerLock: ControllerLock;
    let controller;
    try {
      controllerLock = new ControllerLock(runDir);
      controller = controllerLock.acquire({ sessionId: ownerRef, generation: state.generation });
    } catch (error) {
      throw error;
    }
    const store = new WorkflowStore(runDir);
    const started = startRun({
      id: runId,
      sessionId: state.sessionId ?? 'unknown-session',
      goal: input.goal,
      mode,
      risk,
      playbook,
    });
    // 先 fsync durable run/intent，再产生 Runtime owner/workspace effect。
    store.start(started.run);
    state.store = store;
    state.playbook = playbook;
    state.gateResults = new GateResultsStore(path.dirname(store.journal.file));
    state.repairLoop = deps.repair === undefined ? undefined : new RepairLoop({ ...(deps.repair.maxRounds === undefined ? {} : { maxRounds: deps.repair.maxRounds }) });
    state.repairFile = path.join(path.dirname(store.journal.file), 'repair.json');
    state.approvalStore = new ApprovalStore(path.dirname(store.journal.file));
    state.controller = { lock: controllerLock, token: controller.token, runDir };
    try {
      const baseline = (() => {
        try { return captureGitBaseline(ctx.cwd); }
        catch { return undefined; }
      })();
      atomicWriteFile(path.join(runDir, 'scope-baseline.json'), `${JSON.stringify({ version: 1, digest: baseline?.digest ?? createHash('sha256').update(`non-git:${path.resolve(ctx.cwd)}`).digest('hex'), baseClean: baseline === undefined ? false : baseline.statusZ.length === 0, revision: 1, ...(baseOid === undefined ? {} : { baseOid }), cwd: ctx.cwd }, null, 2)}\n`);
    } catch { /* baseline is re-read fail-closed by gates */ }
    if (deps.runtime !== undefined && mode === 'coding') {
      atomicWriteFile(path.join(runDir, 'activation-intent.json'), `${JSON.stringify({ version: 1, runId, operationId: runId, ownerRef, nonce: runtimeNonce, baseOid }, null, 2)}\n`);
      try {
        runtimeOwner = await deps.runtime.openOwner({ ownerRef, operationId: runId, nonce: runtimeNonce });
        try { runtimeWorkspace = await deps.runtime.openWorkspace({ ownerRef, operationId: runId, baseOid: baseOid as string }); }
        catch (error) {
          try { await deps.runtime.closeOwner({ ownerRef, token: runtimeOwner.token }); } catch { /* best effort */ }
          throw error;
        }
      } catch (error) {
        try { apply({ type: 'BLOCK', reason: `RUNTIME_ACTIVATION_FAILED:${error instanceof Error ? error.message : String(error)}` }, ctx); } catch { /* keep original */ }
        throw error;
      }
    }
    state.runtime = runtimeOwner === undefined ? undefined : { owner: runtimeOwner, ...(runtimeWorkspace === undefined ? {} : { workspace: runtimeWorkspace }), ownerRef };
    state.runtimeRestoreRequired = false;
    state.reconcileRequired = false;
    if (deps.runtime !== undefined && runtimeOwner !== undefined) {
      atomicWriteFile(path.join(runDir, 'runtime.json'), `${JSON.stringify({ version: 1, ownerRef, operationId: runId, nonce: runtimeNonce, ...(runtimeWorkspace === undefined ? {} : { workspaceRef: runtimeWorkspace.ref, root: runtimeWorkspace.root }) }, null, 2)}\n`);
    }
    state.drafts = new ReadOnlyDrafts();
    loadDrafts(state.controller.runDir);
    state.fanout = undefined;
    state.annotate = deps.annotate !== undefined && deps.annotate !== false && pi.events !== undefined ? new AnnotateReviewCoordinator({ store: state.approvalStore }) : undefined;
    state.approvals = [];
    pi.events?.emit('jackice:workflow:activated:v1', { runId: started.run.id, workflowId: playbook.id, mode });
    state.scopeAuthorized = false;
    state.scopeRequired = mode === 'coding' || mode === 'writing';
    state.scopeDigest = undefined;
    state.scopeAllowedPaths = undefined;
    state.scopeRoot = undefined;
    state.scopeBaselineDigest = undefined;
    state.consumedHandoff = undefined;
    render(ctx);
    return started.run;
  };

  const persistPlan = (run: WorkflowRun, goal: string, result: CommandPlanResult): void => {
    if (state.controller === undefined) throw new Error('PLAN_RESULT_PERSIST_FAILED: no controller run directory');
    const planManifest = {
      version: 1,
      runId: run.id,
      goal,
      status: result.status,
      reasons: result.reasons,
      ...(result.snapshotDigest === undefined ? {} : { snapshotDigest: result.snapshotDigest }),
      ...(result.answers === undefined ? {} : { answers: result.answers }),
      ...(result.summary === undefined ? {} : { summary: result.summary }),
      completedAt: Date.now(),
    };
    atomicWriteFile(path.join(state.controller.runDir, 'plan-result.json'), `${JSON.stringify(planManifest, null, 2)}\n`);
    state.planResult = result;
    state.planGoal = goal;
  };

  const runPlan = async (ctx: HostContext, run: WorkflowRun, goal: string): Promise<CommandPlanResult> => {
    if (deps.plan === undefined) throw new Error('PLAN_PORTS_UNAVAILABLE');
    const result = await runCommandPlan({
      root: deps.plan.root ?? ctx.cwd,
      goal,
      spec: deps.plan.spec,
      delegation: deps.plan.delegation,
      gate: deps.plan.gate,
      ownerRef: state.sessionId ?? 'unknown-session',
      requestId: `${run.id}-${Date.now()}`,
      operationId: run.id,
    });
    persistPlan(run, goal, result);
    ctx.ui?.notify?.(`plan ${result.status}${result.reasons.length === 0 ? '' : `: ${result.reasons.join(', ')}`}`, result.status === 'completed' ? 'info' : 'error');
    return result;
  };

  pi.registerCommand('workflow', {
    description: 'Workflow status/start/pause/resume/cancel/plan/off',
    async handler(rawArgs, ctx) {
      const [command = 'status', ...rest] = rawArgs.trim().split(/\s+/).filter(Boolean);
      try {
        if (command === 'select') {
          if (deps.registry === undefined) throw new Error('registry is unavailable');
          if (ctx.ui?.select === undefined) throw new Error('UI selector is unavailable');
          const entries = deps.registry.catalog();
          const picked = await ctx.ui.select('Select workflow', entries.map((entry) => `${entry.id} — ${entry.name} (${entry.kind})`));
          if (picked === undefined) return;
          const workflowId = picked.split(' — ', 1)[0] as string;
          state.selection = { kind: 'pinned', workflowId };
          state.explicitSelection = undefined;
          state.enabled = true;
          state.preferences?.save({ version: 1, sessionId: state.sessionId ?? 'unknown-session', enabled: true, selection: state.selection, executionConstraint: state.executionConstraint ?? 'default' });
          ctx.ui.notify?.(`selected ${workflowId} (pinned)`, 'info');
          return;
        }
        if (command === 'help' || (rawArgs.trim().length === 0)) {
          ctx.ui?.notify?.('usage: /workflow status | status-json | select | plan-on | plan-off | use <id> [goal] | pin <id> | unpin | start <goal> | plan <goal> | refine <goal> | sdd-prepare <config> | approve | reconcile [checkId] | repair <rounds> <hypothesis> <evidence> | pause | resume | cancel | off', 'info');
          return;
        }
        if (command === 'status') {
          const run = current();
          ctx.ui?.notify?.(run === undefined ? 'no active workflow; /workflow start <goal> or /workflow help' : describe(run), 'info');
          return;
        }
        if (command === 'status-json') {
          const run = current();
          if (run === undefined) throw new Error('no active workflow');
          ctx.ui?.notify?.(JSON.stringify({ run, definitionSource: run === undefined ? undefined : sourceOf(run.playbookId), runtime: state.runtime, approvals: state.approvals, repair: state.repairLoop?.snapshot(), planResult: state.planResult, planGoal: state.planGoal, manualTodo: state.todoBridge?.state }, null, 2), 'info');
          return;
        }
        if (command === 'reconcile') {
          const run = current();
          if (run === undefined || state.controller === undefined) throw new Error('no active workflow');
          const checkId = rest[0];
          const runDir = state.controller.runDir;
          const pending = pendingReconcileFiles(runDir).filter((name) => {
            if (checkId === undefined) return true;
            try { return (JSON.parse(readFileSync(path.join(runDir, 'check-evidence', name), 'utf8')) as { checkId?: unknown }).checkId === checkId; } catch { return false; }
          });
          const intentFile = path.join(runDir, 'task-loop-intent.json');
          const hasIntent = existsSync(intentFile);
          if (pending.length === 0 && !hasIntent) {
            if (state.reconcileRequired === true) {
              state.reconcileRequired = false;
              state.runtimeRestoreRequired = run.mode === 'coding';
              ctx.ui?.notify?.('activation intent reconciled; runtime workspace still unavailable until new activation', 'info');
              return;
            }
            ctx.ui?.notify?.('no retained check protection to reconcile', 'info'); return;
          }
          if (ctx.hasUI !== true || ctx.ui?.confirm === undefined) throw new Error('RECONCILE_UI_REQUIRED: interactive confirmation required');
          const confirmed = await ctx.ui.confirm('Reconcile retained check protection', `Confirm original Task/Check/claim/lease cleanup is proven for ${pending.length} retained check record(s)${hasIntent ? ' and the retained task-loop intent' : ''} before releasing or clearing protection.`);
          if (confirmed !== true) { ctx.ui?.notify?.('reconcile cancelled', 'info'); return; }
          const result = await reconcileRetainedChecks(runDir, checkId);
          const remaining = pendingReconcileFiles(runDir).length;
          let intentCleared = false;
          if (hasIntent) {
            let intent: { runId?: unknown; requestId?: unknown };
            try { intent = JSON.parse(readFileSync(intentFile, 'utf8')) as typeof intent; } catch { intent = {}; }
            if (intent.runId !== run.id || (run.pendingHandoff !== undefined && intent.requestId !== run.pendingHandoff.requestId)) {
              ctx.ui?.notify?.('intent binding mismatch; retained task-loop intent', 'error');
              return;
            }
            if (remaining > 0) { ctx.ui?.notify?.('reconcile pending check protections before clearing task-loop intent', 'error'); return; }
            if (deps.gate !== undefined) {
              try {
                const queried = await deps.gate.query();
                if (queried.busy || queried.leases.some((lease) => lease.state === 'active') || queried.executions.some((execution) => execution.state !== 'finished' || execution.cleanup !== 'confirmed')) {
                  ctx.ui?.notify?.('GATE_BUSY_OR_UNRECONCILED: retained lease/execution protection', 'error');
                  return;
                }
              } catch { ctx.ui?.notify?.('GATE_QUERY_UNAVAILABLE', 'error'); return; }
            }
            if (state.runtime?.workspace !== undefined && deps.runtime !== undefined) {
              try {
                const viewed = await deps.runtime.inspectWorkspace({ ref: state.runtime.workspace.ref });
                const leftover = leftoverClaimReason(viewed.claims);
                if (leftover !== undefined) { ctx.ui?.notify?.(leftover, 'error'); return; }
              } catch { ctx.ui?.notify?.('WORKSPACE_INSPECT_UNAVAILABLE', 'error'); return; }
            }
            rmSync(intentFile, { force: true });
            intentCleared = true;
          }
          state.reconcileRequired = remaining > 0;
          const complete = result.failed.length === 0 && remaining === 0;
          ctx.ui?.notify?.(JSON.stringify({ status: complete ? 'reconciled' : 'reconcile_incomplete', remaining, intentCleared, recovered: result.recovered, failed: result.failed }, null, 2), complete ? 'info' : 'error');
          return;
        }
        if (command === 'todo-status') {
          ctx.ui?.notify?.(JSON.stringify({ manualTodo: state.todoBridge?.state }, null, 2), 'info');
          return;
        }
        if (command === 'sdd-prepare') {
          throw new Error('SDD_PREPARE_RETIRED: coding task-loop is driven by reducer/Gate stages');
        }
        if (command === 'plan-on' || command === 'plan-off') {
          state.executionConstraint = command === 'plan-on' ? 'plan' : 'default';
          state.preferences?.save({ version: 1, sessionId: state.sessionId ?? 'unknown-session', enabled: state.enabled !== false, selection: state.selection ?? { kind: 'auto' }, executionConstraint: state.executionConstraint });
          ctx.ui?.notify?.(`session constraint: ${state.executionConstraint}`, 'info');
          return;
        }
        if (command === 'use') {
          if (rest.length === 0) throw new Error('usage: /workflow use <workflowId> [goal]');
          const workflowId = rest[0] as string;
          if (deps.registry === undefined) throw new Error('registry is unavailable');
          const definition = deps.registry.get(workflowId);
          if (definition === undefined) throw new Error(`unknown workflow: ${workflowId}`);
          const goal = rest.slice(1).join(' ').trim();
          if (goal.length > 0) {
            if (definition.kind === 'managed') await create({ goal, plan: false, playbookId: definition.playbook.id, modeOverride: definition.playbook.mode }, ctx);
            ctx.ui?.notify?.(`use ${workflowId}`, 'info');
            return;
          }
          state.explicitSelection = workflowId;
          ctx.ui?.notify?.(`use ${workflowId} for the next request`, 'info');
          return;
        }
        if (command === 'pin') {
          if (rest.length !== 1) throw new Error('usage: /workflow pin <workflowId>');
          if (deps.registry === undefined) throw new Error('registry is unavailable');
          const workflowId = rest[0] as string;
          if (deps.registry.get(workflowId) === undefined) throw new Error(`unknown workflow: ${workflowId}`);
          state.selection = { kind: 'pinned', workflowId };
          state.explicitSelection = undefined;
          state.enabled = true;
          state.preferences?.save({ version: 1, sessionId: state.sessionId ?? 'unknown-session', enabled: true, selection: state.selection, executionConstraint: state.executionConstraint ?? 'default' });
          ctx.ui?.notify?.(`pinned ${workflowId}`, 'info');
          return;
        }
        if (command === 'unpin') {
          state.selection = { kind: 'auto' };
          state.explicitSelection = undefined;
          state.enabled = true;
          state.preferences?.save({ version: 1, sessionId: state.sessionId ?? 'unknown-session', enabled: true, selection: state.selection, executionConstraint: state.executionConstraint ?? 'default' });
          ctx.ui?.notify?.('workflow selection: auto', 'info');
          return;
        }
        if (command === 'start') {
          if (state.store !== undefined) throw new Error('a workflow run is already active; cancel or off first');
          const explicit = state.explicitSelection;
          state.explicitSelection = undefined;
          const riskFlag = rest.indexOf('--risk');
          const riskToken = rest.find((token) => token.startsWith('risk=') || token.startsWith('risk:'));
          const riskOverride = (riskFlag >= 0 ? rest[riskFlag + 1] : riskToken?.split(/[=:]/u)[1]) as Risk | undefined;
          if (riskOverride !== undefined && !['simple', 'standard', 'complex'].includes(riskOverride)) throw new Error('invalid risk');
          const goalParts = rest.filter((value, index) => (riskFlag < 0 || (index !== riskFlag && index !== riskFlag + 1)) && value !== riskToken);
          const selected = explicit === undefined ? undefined : deps.registry?.get(explicit);
          if (explicit !== undefined && selected?.kind !== 'managed') throw new Error(`unknown managed workflow: ${explicit}`);
          await create({ goal: goalParts.join(' ').trim() || 'unspecified goal', plan: false, ...(riskOverride === undefined ? {} : { riskOverride }), ...(selected?.kind === 'managed' ? { playbookId: selected.playbook.id, modeOverride: selected.playbook.mode } : {}) }, ctx);
          ctx.ui?.notify?.('workflow started', 'info');
          return;
        }
        if (command === 'plan') {
          if (rest.length === 0) throw new Error('usage: /workflow plan <goal>');
          if (state.store !== undefined) throw new Error('a workflow run is already active; finish or off first');
          const goal = rest.join(' ');
          const run = await create({ goal, plan: true }, ctx);
          if (deps.plan !== undefined) {
            await runPlan(ctx, run, goal);
            return;
          }
          ctx.ui?.notify?.('command plan run started (read-only child; main session unmanaged)', 'info');
          return;
        }
        if (command === 'refine') {
          const run = current();
          if (run === undefined || run.mode !== 'plan') throw new Error('refine requires an active plan run');
          if (rest.length === 0) throw new Error('usage: /workflow refine <goal>');
          await runPlan(ctx, run, rest.join(' '));
          return;
        }
        if (command === 'approve') {
          const run = current();
          if (run === undefined || state.approvalStore === undefined) throw new Error('no active workflow');
          const pending = state.approvalStore.listPending(run.id);
          if (pending.length === 0) throw new Error('no pending approval');
          const currentApprovals = state.approvalStore.list(run.id).filter((record) => record.status === 'approved');
          const eligible = pending.find((entry) => Object.entries(entry.dependencyDigests).every(([kind, digest]) => currentApprovals.some((approval) => approval.kind === kind && approval.targetDigest === digest))) ?? pending[pending.length - 1]!;
          if (state.annotate !== undefined && state.annotate.hasPending(eligible.requestId)) {
            ctx.ui?.notify?.('approval is handled by the Annotate v2 review window', 'info');
            return;
          }
          const record = eligible as NonNullable<(typeof pending)[number]>;
          if (ctx.hasUI !== true || ctx.ui?.confirm === undefined) throw new Error('APPROVAL_UI_REQUIRED: no interactive UI');
          const show = async (value: { requestId: string; kind: ApprovalKind; title: string; content: string; displayedDigest: string }) => {
            if (deps.approvalUI !== undefined) return await deps.approvalUI(ctx, value);
            const approved = await ctx.ui?.confirm?.(`Approve ${value.kind}`, value.content);
            return approved === true ? { decision: 'approve' as const } : { decision: 'reject' as const };
          };
          const staleDependencies = Object.entries(record.dependencyDigests).filter(([kind, digest]) => !currentApprovals.some((approval) => approval.kind === kind && approval.targetDigest === digest));
          if (staleDependencies.length > 0) throw new Error(`APPROVAL_DEPENDENCY_STALE: ${staleDependencies.map(([kind]) => kind).join(',')}`);
          const shown = await show({
            requestId: record.requestId, kind: record.kind, title: `Approve ${record.kind}`,
            content: record.content, displayedDigest: record.displayedDigest,
          });
          const decision = shown === undefined || shown.decision === 'close' ? 'closed'
            : shown.decision === 'approve' ? 'approved'
            : shown.decision === 'feedback' ? 'rejected'
            : 'rejected';
          const decided = state.approvalStore.decide({ requestId: record.requestId, decision, expected: record, source: 'native-confirm' });
          if (decided.status === 'approved') {
            if (!state.approvals.some((approval) => approval.kind === record.kind && approval.targetDigest === record.targetDigest)) state.approvals.push({ kind: record.kind as GateApproval['kind'], targetDigest: record.targetDigest });
            if (record.kind === 'scope') {
              const scopeFile = path.join(state.controller?.runDir ?? deps.agentDir, 'scope-authorization.json');
              let scopeAuthorization: { runId?: unknown; digest?: unknown; canonicalRoot?: unknown; allowedPaths?: unknown; baselineDigest?: unknown } | undefined;
              try { scopeAuthorization = JSON.parse(readFileSync(scopeFile, 'utf8')) as typeof scopeAuthorization; } catch { scopeAuthorization = undefined; }
              if (scopeAuthorization?.runId !== run.id || scopeAuthorization?.digest !== record.targetDigest || typeof scopeAuthorization?.canonicalRoot !== 'string'
                || !Array.isArray(scopeAuthorization?.allowedPaths) || !scopeAuthorization.allowedPaths.every((value) => typeof value === 'string') || typeof scopeAuthorization?.baselineDigest !== 'string') {
                throw new Error('SCOPE_AUTHORIZATION_INVALID');
              }
              state.scopeAuthorized = true;
              state.scopeDigest = record.targetDigest;
              state.scopeAllowedPaths = scopeAuthorization.allowedPaths as string[];
              state.scopeRoot = scopeAuthorization.canonicalRoot;
              state.scopeBaselineDigest = scopeAuthorization.baselineDigest;
            }
            if (record.kind === 'draft' && state.drafts !== undefined) {
              const artifact = state.drafts.list().filter((entry) => entry.id.startsWith(`${run.id}:`) && entry.digest === record.targetDigest).at(-1);
              if (artifact !== undefined) {
                state.drafts.approve({ artifactId: artifact.id, artifactDigest: record.targetDigest, approver: state.sessionId ?? 'unknown-session' });
                persistDrafts();
              }
            }
          }
          ctx.ui?.notify?.(`approval ${decided.status}`, decided.status === 'approved' ? 'info' : 'error');
          return;
        }
        if (command === 'repair') {
          if (state.repairLoop === undefined) throw new Error('repair loop is not enabled');
          const rounds = Number(rest[0]);
          const evidenceRef = rest[rest.length - 1] ?? '';
          const hypothesis = rest.slice(1, -1).join(' ');
          state.repairLoop.extend({ rounds, hypothesis, evidenceRef });
          saveRepair();
          if (current()?.status === 'blocked') apply({ type: 'RESUME' }, ctx);
          ctx.ui?.notify?.(`repair extended by ${rounds} round(s)`, 'info');
          return;
        }
        if (command === 'resume' && current()?.mode === 'plan' && state.planResult?.status !== 'completed' && deps.plan !== undefined) {
          const run = current();
          if (run !== undefined) await runPlan(ctx, run, state.planGoal ?? run.goal);
          return;
        }
        if (command === 'pause' || command === 'resume' || command === 'cancel') {
          apply({ type: command.toUpperCase() as 'PAUSE' | 'RESUME' | 'CANCEL' }, ctx);
          return;
        }
        if (command === 'off') {
          state.enabled = false;
          state.scopeAuthorized = false;
          state.preferences?.save({ version: 1, sessionId: state.sessionId ?? 'unknown-session', enabled: false, selection: state.selection ?? { kind: 'auto' }, executionConstraint: state.executionConstraint ?? 'default' });
          if (current()?.pendingHandoff !== undefined) throw new Error('pending handoff must settle before off');
          if (deps.runtime !== undefined && state.runtime !== undefined) {
            if (state.runtime.workspace !== undefined) await deps.runtime.closeWorkspace({ operationId: `${current()?.id ?? 'run'}-close`, ref: state.runtime.workspace.ref });
            await deps.runtime.closeOwner({ ownerRef: state.runtime.ownerRef, token: state.runtime.owner.token });
          }
          state.runtime = undefined;
          state.runtimeRestoreRequired = false;
          if (state.controller !== undefined) rmSync(path.join(state.controller.runDir, 'runtime.json'), { force: true });
          state.controller?.lock.release(state.controller.token);
          state.controller = undefined;
          state.store = undefined;
          state.playbook = undefined;
          ctx.ui?.setStatus?.('workflow', undefined);
          publishProjection(ctx);
          return;
        }
        throw new Error(`unknown workflow command: ${command}`);
      } catch (error) {
        ctx.ui?.notify?.(error instanceof Error ? error.message : String(error), 'error');
      }
    },
  });

  pi.registerTool({
    name: WORKFLOW_TOOL,
    label: 'Workflow',
    description: 'Managed engineering workflow actions (no approvals, no force-done). Actions include status, advance, submit_artifact, run_check (checkId), review (host-executed independent review).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        workflowId: { type: 'string' },
        goal: { type: 'string' },
        tasks: { type: 'array' },
        stageId: { type: 'string' },
        step: { type: 'string' },
        kind: { type: 'string' },
        content: { type: 'string' },
        paths: { type: 'array' },
        artifactId: { type: 'string' },
        reviewer: { type: 'string', enum: ['primary', 'independent'] },
        data: { type: 'object' },
        path: { type: 'string' },
        checkId: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      if (ctx.executeTool !== undefined) state.executeTool = ctx.executeTool;
      const action = String(params.action ?? 'status');
      if (action === 'select') {
        if (deps.registry === undefined) return text('registry is unavailable', null, true);
        const workflowId = typeof params.workflowId === 'string' ? params.workflowId : '';
        if (workflowId.length === 0) return text('workflowId is required', null, true);
        const definition = deps.registry.get(workflowId);
        if (definition === undefined) return text(`unknown workflow: ${workflowId}`, null, true);
        if (definition.kind === 'direct') return text(JSON.stringify({ status: 'selected', workflowId, kind: 'direct', instructions: definition.instructions }, null, 2), definition);
        if (state.store !== undefined || state.pendingActivation !== undefined) return text('an active workflow already exists', null, true);
        const goal = typeof params.goal === 'string' && params.goal.trim().length > 0 ? params.goal.trim() : 'workflow selection';
        state.pendingActivation = { workflowId, goal };
        return text(JSON.stringify({ status: 'activation_pending', workflowId }, null, 2), null);
      }
      const run = current();
      if (run === undefined) return text('no active workflow', null, true);
      if (action === 'status') return text(JSON.stringify({ run, handoffPending: run.pendingHandoff !== undefined, approvals: state.approvals, scopeAuthorized: state.scopeAuthorized === true, ...(state.runtime === undefined ? {} : { runtime: state.runtime }), reconcileRequired: state.reconcileRequired === true, ...(state.repairLoop === undefined ? {} : { repair: state.repairLoop.snapshot() }) }, null, 2), run);
      if (action === 'submit_tasks') {
        const rawTasks = Array.isArray(params.tasks) ? params.tasks : [];
        if (rawTasks.length === 0) return text('tasks must be a non-empty array', null, true);
        const tasks: EngineeringTask[] = [];
        for (const item of rawTasks) {
          if (item === null || typeof item !== 'object' || Array.isArray(item)) return text('invalid task entry', null, true);
          const entry = item as Record<string, unknown>;
          if (typeof entry.id !== 'string' || entry.id.length === 0 || typeof entry.title !== 'string' || typeof entry.briefRef !== 'string' || typeof entry.briefDigest !== 'string'
            || !Array.isArray(entry.acceptance) || !entry.acceptance.every((value) => typeof value === 'string')
            || !Array.isArray(entry.dependencies) || !entry.dependencies.every((value) => typeof value === 'string')
            || !Array.isArray(entry.ownedPaths) || !entry.ownedPaths.every((value) => typeof value === 'string')
            || !Array.isArray(entry.checkIds) || !entry.checkIds.every((value) => typeof value === 'string')) return text('invalid task fields', null, true);
          tasks.push({ id: entry.id, title: entry.title, briefRef: entry.briefRef, briefDigest: entry.briefDigest, acceptance: entry.acceptance as string[], dependencies: entry.dependencies as string[], ownedPaths: entry.ownedPaths as string[], checkIds: entry.checkIds as string[], status: 'pending', round: 1, evidenceIds: [] });
        }
        if (run.mode === 'coding' && state.scopeRequired !== false) {
          if (state.scopeAllowedPaths === undefined || state.scopeAllowedPaths.length === 0) return text('SCOPE_AUTHORIZATION_REQUIRED: submit structured scope before tasks', null, true);
          for (const task of tasks) {
            for (const owned of task.ownedPaths) {
              if (!scopePathAllowed(owned, state.scopeAllowedPaths)) return text(`TASK_PATH_OUT_OF_SCOPE:${task.id}:${owned}`, null, true);
            }
          }
        }
        let updated;
        try { updated = apply({ type: 'SET_TASKS', tasks }, ctx); } catch (error) { return text(error instanceof Error ? error.message : String(error), null, true); }
        if (run.risk === 'complex' && state.approvalStore !== undefined && state.controller !== undefined) {
          const records = state.approvalStore.list(run.id);
          const dependencyDigests = currentDependencyMap(run.id, ['spec', 'plan', 'scope']);
          const { content, manifestDigest } = codingManifestDigest(deps.agentDir, tasks, dependencyDigests);
          for (const record of records) {
            if (record.kind === 'check-manifest' && record.status === 'pending' && record.targetDigest !== manifestDigest) {
              try { state.approvalStore.invalidate(record.requestId); } catch { /* 保留原记录供对账 */ }
            }
          }
          const approved = records.some((record) => record.kind === 'check-manifest' && record.targetDigest === manifestDigest && record.status === 'approved');
          const pending = records.some((record) => record.kind === 'check-manifest' && record.targetDigest === manifestDigest && record.status === 'pending');
          if (!approved && !pending) {
            state.approvalStore.request({ kind: 'check-manifest', runId: run.id, sessionId: state.sessionId ?? 'unknown-session', generation: state.generation, revision: updated.revision, targetDigest: manifestDigest, content, dependencyDigests });
          }
        }
        return text(JSON.stringify({ status: 'tasks_recorded', count: tasks.length, taskIds: tasks.map((task) => task.id) }, null, 2), tasks);
      }
      if (action === 'submit_scope') {
        if (state.approvalStore === undefined) return text('approvals are unavailable', null, true);
        if (state.scopeAuthorized === true || state.approvalStore.list(run.id).some((record) => record.kind === 'scope' && record.status === 'approved')) {
          return text('SCOPE_ALREADY_AUTHORIZED: scope changes require a new revision and approval', null, true);
        }
        invalidateApprovalKind(run.id, 'scope');
        const rawContent = typeof params.content === 'string' && params.content.trim().length > 0 ? params.content : JSON.stringify({ goal: run.goal, cwd: ctx.cwd, playbookId: run.playbookId });
        if (Buffer.byteLength(rawContent, 'utf8') > 256 * 1024) return text('scope exceeds 256KiB', null, true);
        let rawPaths: unknown = Array.isArray(params.paths) ? params.paths : undefined;
        if (rawPaths === undefined) {
          try {
            const parsed = JSON.parse(rawContent) as { paths?: unknown; allowedPaths?: unknown };
            rawPaths = Array.isArray(parsed.paths) ? parsed.paths : parsed.allowedPaths;
          } catch { /* free-form scope text */ }
        }
        const mappedPaths = Array.isArray(rawPaths) ? rawPaths.filter((value): value is string => typeof value === 'string').map(normalizeScopePath) : [];
        if (mappedPaths.some((value) => value === undefined) || (run.mode === 'coding' && mappedPaths.length === 0)) {
          return text('SCOPE_PATHS_REQUIRED: submit_scope must include explicit relative paths for coding runs', null, true);
        }
        const normalizedPaths = (mappedPaths.length === 0 ? ['**'] : mappedPaths) as string[];
        const runDir = state.controller?.runDir ?? deps.agentDir;
        let baselineDigest = '';
        try { baselineDigest = String((JSON.parse(readFileSync(path.join(runDir, 'scope-baseline.json'), 'utf8')) as { digest?: unknown }).digest ?? ''); } catch { baselineDigest = ''; }
        if (baselineDigest.length === 0) return text('SCOPE_BASELINE_MISSING', null, true);
        let canonicalRoot: string;
        try { canonicalRoot = realpathSync(ctx.cwd); } catch { canonicalRoot = path.resolve(ctx.cwd); }
        const authorization = {
          version: 1, runId: run.id, revision: run.revision, goalDigest: createHash('sha256').update(run.goal).digest('hex'),
          risk: run.risk, playbookId: run.playbookId, canonicalRoot, allowedPaths: normalizedPaths, operations: ['read', 'write'], baselineDigest,
        };
        const content = JSON.stringify(authorization, null, 2);
        const digest = createHash('sha256').update(content).digest('hex');
        atomicWriteFile(path.join(runDir, 'scope-authorization.json'), `${JSON.stringify({ ...authorization, digest }, null, 2)}\n`);
        state.scopeDigest = digest;
        state.scopeAllowedPaths = normalizedPaths;
        state.scopeRoot = canonicalRoot;
        state.scopeBaselineDigest = baselineDigest;
        const record = state.approvalStore.request({ kind: 'scope', runId: run.id, sessionId: state.sessionId ?? 'unknown-session', generation: state.generation, revision: run.revision, targetDigest: digest, content, dependencyDigests: {} });
        const realPath = (value: string): string => { try { return realpathSync(value); } catch { return path.resolve(value); } };
        const roots = deps.autoInline?.roots ?? [];
        const inlinePlaybook = state.playbook?.stages.some((stage) => stage.kind === 'task-loop' && stage.strategy === 'inline') === true;
        const withinRoot = roots.some((root) => { const canonical = realPath(root); return canonicalRoot === canonical || canonicalRoot.startsWith(`${canonical}${path.sep}`); });
        const autoInlineEligible = deps.autoInline?.enabled === true && run.risk === 'simple' && run.playbookId.startsWith('bug-fix-') && inlinePlaybook
          && normalizedPaths.length > 0 && normalizedPaths.every((entry) => !entry.startsWith('/') && entry !== '.' && !/[?*[]/u.test(entry))
          && roots.length > 0 && withinRoot;
        if (autoInlineEligible) {
          const decided = state.approvalStore.decide({ requestId: record.requestId, decision: 'approved', expected: { generation: record.generation, revision: record.revision, targetDigest: record.targetDigest, displayedDigest: record.displayedDigest }, source: 'auto-inline' });
          state.approvals.push({ kind: 'scope', targetDigest: digest });
          state.scopeAuthorized = true;
          ctx.ui?.notify?.(`autoInline scope authorized: ${normalizedPaths.join(', ')}`, 'info');
          return text(JSON.stringify({ status: 'scope_authorized', mode: 'auto-inline', requestId: record.requestId, kind: 'scope', targetDigest: digest, displayedDigest: record.displayedDigest, allowedPaths: normalizedPaths, canonicalRoot }, null, 2), decided);
        }
        return text(JSON.stringify({ status: 'approval_pending', requestId: record.requestId, kind: 'scope', targetDigest: digest, displayedDigest: record.displayedDigest, allowedPaths: normalizedPaths, canonicalRoot }, null, 2), record);
      }
      if (action === 'run_check') {
        if (state.scopeRequired === true && state.scopeAuthorized !== true) return text('SCOPE_AUTHORIZATION_REQUIRED: submit and approve scope before run_check', null, true);
        if (run.mode !== 'writing') return text('run_check is only available for writing runs', null, true);
        if (!['ready', 'running', 'waiting_approval'].includes(run.status)) return text(`run_check is unavailable in ${run.status}`, null, true);
        const checkId = typeof params.checkId === 'string' ? params.checkId : '';
        if (checkId.length === 0) return text('checkId is required', null, true);
        const definition = readCheckDefinitions(deps.agentDir)[checkId];
        if (definition === undefined) return text(`unknown check: ${checkId}`, null, true);
        const runDir = state.controller?.runDir ?? deps.agentDir;
        if (pendingReconcileFiles(runDir).length > 0 || state.reconcileRequired === true) return text('RECONCILE_REQUIRED: retained check protection must be reconciled before new checks', null, true);
        try { bindCheckManifest(runDir, readCheckManifestDigest(deps.agentDir)); } catch (error) { return text(error instanceof Error ? error.message : String(error), null, true); }
        const evidence = await executeHostCheck({ definition, root: ctx.cwd, runDir, gate: deps.plan?.gate ?? deps.gate, ownerRef: state.runtime?.ownerRef ?? state.sessionId ?? 'unknown-session', ...(state.scopeDigest === undefined ? {} : { authorizationRef: state.scopeDigest }), controllerGeneration: state.generation, ...(deliverableDigestFor(run.id) === undefined ? {} : { deliverableDigest: deliverableDigestFor(run.id) as string }) });
        return text(JSON.stringify({ status: greenPassed(evidence, definition) ? 'passed' : 'failed', checkId, evidenceId: evidence.id, exitCode: evidence.exitCode, cleanup: evidence.cleanup }, null, 2), evidence);
      }
      if (action === 'submit_entry_evidence') {
        const kind = typeof params.kind === 'string' ? params.kind : '';
        if (!['reproduction', 'alternative', 'equivalence', 'performance'].includes(kind)) return text(`unsupported entry evidence kind: ${kind}`, null, true);
        const content = typeof params.content === 'string' ? params.content : '';
        if (content.trim().length === 0 || Buffer.byteLength(content, 'utf8') > 256 * 1024) return text('entry evidence content must be 1..256KiB', null, true);
        const digest = createHash('sha256').update(content).digest('hex');
        if (state.approvalStore === undefined) return text('approvals are unavailable', null, true);
        const runDir = state.controller?.runDir ?? deps.agentDir;
        const currentEvidence = readEntryEvidence(runDir);
        let approvalKind: ApprovalKind = kind === 'reproduction' ? 'reproduction' : kind === 'alternative' ? 'alternative-check' : kind === 'equivalence' ? 'equivalence' : 'performance';
        if (kind === 'performance') {
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(content) as Record<string, unknown>; } catch { return text('performance evidence must be JSON', null, true); }
          if (typeof parsed.metric !== 'string' || typeof parsed.baseline !== 'number' || typeof parsed.target !== 'number' || typeof parsed.actual !== 'number' || (parsed.direction !== 'increase' && parsed.direction !== 'decrease')) return text('performance evidence fields are invalid (actual required)', null, true);
          const next: EntryEvidenceFile = { ...currentEvidence, performance: { digest, metric: parsed.metric, baseline: parsed.baseline, target: parsed.target, actual: parsed.actual, direction: parsed.direction } };
          atomicWriteFile(path.join(runDir, 'entry-evidence.json'), `${JSON.stringify(next, null, 2)}\n`);
        } else {
          const key = kind === 'reproduction' ? 'reproduction' : kind === 'alternative' ? 'alternative' : 'equivalence';
          const next: EntryEvidenceFile = { ...currentEvidence, [key]: { digest, content } };
          atomicWriteFile(path.join(runDir, 'entry-evidence.json'), `${JSON.stringify(next, null, 2)}\n`);
        }
        atomicWriteFile(path.join(runDir, 'artifacts', `entry-${kind}-${digest}.txt`), content);
        const record = state.approvalStore.request({ kind: approvalKind, runId: run.id, sessionId: state.sessionId ?? 'unknown-session', generation: state.generation, revision: run.revision, targetDigest: digest, content, dependencyDigests: {} });
        return text(JSON.stringify({ status: 'approval_pending', kind, approvalKind, digest, requestId: record.requestId, targetDigest: digest }, null, 2), record);
      }
      if (action === 'advance' || action === 'verify' || action === 'request_review') {
        if (['paused', 'blocked', 'reconcile_required', 'interrupted', 'finalizing'].includes(run.status)) return text(`RUN_NOT_ACTIVE:${run.status}`, null, true);
        if (pendingReconcileFiles(state.controller?.runDir).length > 0 || state.reconcileRequired === true) return text('RECONCILE_REQUIRED: retained check protection must be reconciled before advancing', null, true);
        const stageId = run.cursor.stageId;
        const step = typeof params.step === 'string' ? params.step : action;
        const updated = apply({ type: 'REQUEST_HANDOFF', requestId: toolCallId, stageId, step }, ctx);
        return text(JSON.stringify({ status: 'handoff_pending', requestId: toolCallId, stageId }, null, 2), updated);
      }
      if (action === 'submit_artifact') {
        const kind = typeof params.kind === 'string' ? params.kind : 'plan';
        if (!['spec', 'plan', 'investigation', 'review', 'writing'].includes(kind)) return text(`unsupported artifact kind: ${kind}`, null, true);
        const content = typeof params.content === 'string' ? params.content : '';
        if (content.length === 0 || Buffer.byteLength(content, 'utf8') > 256 * 1024) return text('artifact content must be 1..256KiB', null, true);
        if (state.approvalStore === undefined || state.drafts === undefined) return text('approvals are unavailable', null, true);
        const stageId = typeof params.stageId === 'string' ? params.stageId : run.cursor.stageId;
        const artifactId = `${run.id}:${stageId}`;
        const previous = state.drafts.get(artifactId);
        const submitted = state.drafts.submit({
          id: artifactId,
          kind: kind as 'spec' | 'plan' | 'investigation' | 'review' | 'writing',
          risk: run.risk,
          author: state.sessionId ?? 'unknown-session',
          content,
          sourceDigest: createHash('sha256').update(run.goal).digest('hex'),
          ...(previous === undefined ? {} : { revision: previous.revision + 1 }),
        });
        const digest = submitted.artifact.digest;
        const runDir = state.controller?.runDir ?? deps.agentDir;
        if (kind === 'spec') {
          invalidateApprovalKind(run.id, 'spec');
          invalidateApprovalKind(run.id, 'plan');
          invalidateApprovalKind(run.id, 'check-manifest');
        } else if (kind === 'plan') {
          invalidateApprovalKind(run.id, 'plan');
          invalidateApprovalKind(run.id, 'check-manifest');
        }
        atomicWriteFile(path.join(runDir, 'artifacts', `${submitted.artifact.revision}-${digest}.md`), content);
        if (kind === 'plan') atomicWriteFile(path.join(runDir, 'short-plan.json'), `${JSON.stringify({ digest, revision: submitted.artifact.revision, kind }, null, 2)}\n`);
        persistDrafts();
        const draftStatus = state.drafts.status(artifactId);
        if (run.risk === 'complex' && draftStatus.state !== 'reviewed' && draftStatus.state !== 'approved') {
          return text(JSON.stringify({ status: 'review_required', artifactId, targetDigest: digest, draft: draftStatus }, null, 2), submitted.artifact, draftStatus.state === 'blocked');
        }
        const stage = kind === 'spec' || kind === 'outline' || kind === 'draft' || kind === 'writing' ? (kind === 'writing' ? 'draft' : kind) : 'plan';
        const envelope = params.data as { dependencyDigests?: Record<string, string>; path?: string } | undefined;
        const providedDeps = envelope?.dependencyDigests ?? {};
        const knownDeps = currentDependencyMap(run.id, ['spec', 'plan', 'scope']);
        for (const [depKind, digest] of Object.entries(providedDeps)) {
          if (knownDeps[depKind] !== digest) return text(`APPROVAL_DEPENDENCY_STALE:${depKind}`, null, true);
        }
        const dependencyDigests = {
          ...(kind === 'plan' && knownDeps.spec !== undefined ? { spec: knownDeps.spec } : {}),
          ...providedDeps,
        };
        if (state.annotate !== undefined && pi.events !== undefined) {
          const autoAnnotate = run.risk === 'complex' || stage === 'spec' || Buffer.byteLength(content, 'utf8') > 4096 || Object.keys(dependencyDigests).length > 0;
          if (deps.annotate === 'auto' && !autoAnnotate) {
            // 简单/短审批保留 native confirm；继续走下方 approvalStore。
          } else {
          const artifactPath = path.join(state.controller?.runDir ?? deps.agentDir, 'artifacts', `${submitted.artifact.revision}-${digest}.md`);
          atomicWriteFile(artifactPath, content);
          const open = state.annotate.begin({
            hasUI: ctx.hasUI === true, runId: run.id, sessionId: state.sessionId ?? 'unknown-session',
            generation: String(state.generation), revision: run.revision, stage, path: artifactPath,
            body: content, dependencyDigests, targetDigest: digest,
          });
          pi.events.emit('pi-annotate:review:v2:open', {
            protocolVersion: 2, generation: open.generation,
            request: { requestId: open.requestId, path: open.path, revision: open.revision, stage: open.stage, expectedDigest: open.expectedDigest },
          });
          return text(JSON.stringify({ status: 'review_requested', requestId: open.requestId, artifactId, expectedDigest: open.expectedDigest, displayedDigest: open.expectedDigest, targetDigest: digest }, null, 2), open);
          }
        }
        const record = state.approvalStore.request({
          kind: (kind === 'writing' ? 'draft' : kind) as ApprovalKind,
          runId: run.id,
          sessionId: state.sessionId ?? 'unknown-session',
          generation: state.generation,
          revision: run.revision,
          targetDigest: digest,
          content,
          dependencyDigests,
        });
        return text(JSON.stringify({ status: 'approval_pending', requestId: record.requestId, artifactId, kind, targetDigest: digest, displayedDigest: record.displayedDigest }, null, 2), record);
      }
      if (action === 'review') {
        if (state.drafts === undefined) return text('drafts are unavailable', null, true);
        const role = params.reviewer;
        if (role !== 'primary' && role !== 'independent') return text('reviewer must be primary or independent', null, true);
        const artifactId = typeof params.artifactId === 'string' ? params.artifactId : undefined;
        const artifact = artifactId === undefined
          ? state.drafts.list().filter((entry) => entry.id.startsWith(`${run.id}:`)).at(-1)
          : state.drafts.get(artifactId);
        if (artifact === undefined) return text('draft not found', null, true);
        const existingRoles = state.drafts.snapshot().reviews
          .filter((review) => review.artifactId === artifact.id && review.artifactDigest === artifact.digest)
          .map((review) => review.reviewer.split(':')[0]);
        if (role === 'primary' && existingRoles.includes('primary')) return text('PRIMARY_REVIEW_DUPLICATE', null, true);
        if (role === 'independent' && !existingRoles.includes('primary')) return text('PRIMARY_REVIEW_REQUIRED', null, true);
        if (role === 'independent' && existingRoles.includes('independent')) return text('INDEPENDENT_REVIEW_DUPLICATE', null, true);
        const reviewKind = artifact.kind === 'spec' || artifact.kind === 'writing' || artifact.kind === 'investigation' ? 'document' as const : 'code' as const;
        const reviewCtx: HostContext | undefined = ctx.executeTool !== undefined ? ctx : (state.executeTool === undefined ? undefined : { ...ctx, executeTool: state.executeTool });
        let result: ReviewResult;
        try {
          if (reviewCtx !== undefined) {
            const prompt = [
              `You are an independent fresh reviewer for a ${artifact.kind} artifact.`,
              `Artifact digest: ${artifact.digest}.`,
              'Return ONLY JSON with exactly: {"version":1,"verdict":"pass|fail|blocked","dimensions":{"spec":"pass|fail","quality":"pass|fail|not_applicable"},"summary":"...","findings":[{"severity":"critical|high|medium|low","message":"..."}]}.',
              ...(artifact.kind === 'spec' || artifact.kind === 'plan' ? ['For spec or plan artifacts, evaluate the artifact itself for completeness, clarity, testability, and consistency with the repository baseline; unfinished implementation is expected and must not be treated as a review failure.'] : []),
              'Do not edit files. Do not run mutating commands.',
              '',
              artifact.content,
            ].join('\n');
            const reviewName = `review-${role}-${createHash('sha256').update(`${run.id}:${artifact.id}:${artifact.digest}`).digest('hex').slice(0, 16)}`;
            let reviewLease: { leaseId: string; token: string } | undefined;
            let leaseReleaseConfirmed = true;
            if (deps.gate !== undefined) {
              const grant = await deps.gate.tryAcquire({ ownerRef: state.runtime?.ownerRef ?? state.sessionId ?? 'unknown-session', requestId: randomUUID() });
              if (!grant.granted) return text('REVIEW_NOT_ELIGIBLE:GATE_BUSY', null, true);
              reviewLease = { leaseId: grant.leaseId, token: grant.token };
            }
            const reviewAgent = reviewAgentForRole(deps.agentDir, role);
            let outcome: Awaited<ReturnType<typeof executeHostTask>>;
            try {
              outcome = await executeHostTask(reviewCtx, reviewAgent, prompt, reviewName);
            } finally {
              if (reviewLease !== undefined && deps.gate !== undefined) {
                try { await deps.gate.release(reviewLease); } catch { leaseReleaseConfirmed = false; }
              }
            }
            if (!leaseReleaseConfirmed) return text('REVIEW_GATE_RELEASE_UNCONFIRMED', null, true);
            if (outcome.ref === undefined) return text('REVIEW_ATTEMPT_MISSING', null, true);
            if (outcome.state !== 'succeeded') return text(`REVIEW_NOT_ELIGIBLE:${outcome.state === undefined ? 'STATE_MISSING' : outcome.state}`, null, true);
            if (outcome.reusedFrom !== undefined || outcome.reuseKey !== undefined) return text('REVIEW_NOT_ELIGIBLE:REUSED', null, true);
            const refKey = `${outcome.ref.runId}/${outcome.ref.attemptId}`;
            const seenRefs = state.drafts.snapshot().reviews.flatMap((entry) => typeof entry.attemptRunId === 'string' && typeof entry.attemptId === 'string' ? [`${entry.attemptRunId}/${entry.attemptId}`] : []);
            if (seenRefs.includes(refKey)) return text('REVIEW_NOT_ELIGIBLE:REUSED_ATTEMPT', null, true);
            if (outcome.isError) return text('REVIEW_EXECUTION_FAILED', null, true);
            if (outcome.cleanup !== 'confirmed') return text('REVIEW_CLEANUP_UNKNOWN', null, true);
            const parsed = parseReviewOutput(outcome.text, reviewKind);
            if (parsed === undefined) return text('REVIEW_OUTPUT_INVALID', null, true);
            result = {
              reviewer: `${role}:${outcome.ref.runId}/${outcome.ref.attemptId}`,
              verdict: parsed.verdict,
              digest: artifact.digest,
              model: readOnlyTaskAgentModel(deps.agentDir, ctx.cwd, reviewAgent) ?? 'task-reviewer',
              dimensions: parsed.dimensions,
              attemptId: outcome.ref.attemptId,
              attemptRunId: outcome.ref.runId,
              ...(parsed.summary === undefined ? {} : { summary: parsed.summary }),
              fresh: true,
              reused: false,
              schemaValid: true,
            };
          } else if (deps.review !== undefined) {
            result = await deps.review.review({ runId: run.id, artifactId: artifact.id, digest: artifact.digest, content: artifact.content, kind: artifact.kind, reviewer: role });
          } else {
            return text('REVIEW_PORT_UNAVAILABLE: host review port is not configured', null, true);
          }
        } catch (error) {
          return text(error instanceof Error ? error.message : String(error), null, true);
        }
        if (result.digest !== artifact.digest) return text('REVIEW_DIGEST_MISMATCH', null, true);
        if (!result.reviewer.startsWith(`${role}:`)) return text('REVIEW_ROLE_MISMATCH', null, true);
        if (result.verdict !== 'pass' && result.verdict !== 'fail' && result.verdict !== 'blocked') return text('review verdict must be pass, fail, or blocked', null, true);
        try {
          if (result.fresh !== true || result.reused === true || result.schemaValid !== true || typeof result.attemptId !== 'string' || result.attemptId.length === 0 || typeof result.attemptRunId !== 'string' || result.attemptRunId.length === 0) {
            return text(`REVIEW_NOT_ELIGIBLE:${result.reused === true ? 'REUSED' : result.fresh !== true ? 'NOT_FRESH' : result.schemaValid !== true ? 'SCHEMA_INVALID' : typeof result.attemptId !== 'string' || result.attemptId.length === 0 ? 'ATTEMPT_MISSING' : 'ATTEMPT_RUN_MISSING'}`, null, true);
          }
          const reviewed = state.drafts.review({ artifactId: artifact.id, artifactDigest: artifact.digest, reviewer: result.reviewer, verdict: result.verdict === 'pass' ? 'pass' : 'fail', dimensions: result.dimensions, attemptId: result.attemptId, attemptRunId: result.attemptRunId, schemaValid: result.schemaValid, fresh: result.fresh === true, reused: false });
          persistDrafts();
          return text(JSON.stringify({ status: reviewed.status.state, reasons: reviewed.status.reasons, artifactId: artifact.id, reviewer: result.reviewer, verdict: result.verdict, summary: result.summary, model: result.model, dimensions: result.dimensions, attemptId: result.attemptId, targetDigest: artifact.digest }, null, 2), reviewed.status, reviewed.status.state === 'blocked');
        } catch (error) {
          return text(error instanceof Error ? error.message : String(error), null, true);
        }
      }
      if (action === 'sdd_prepare') {
        return text('SDD_PREPARE_RETIRED: coding task-loop is driven by reducer/Gate stages', null, true);
      }
      if (action === 'sdd_run') {
        if (['paused', 'blocked', 'reconcile_required', 'interrupted', 'finalizing'].includes(run.status)) return text(`RUN_NOT_ACTIVE:${run.status}`, null, true);
        const stage = state.playbook?.stages.find((entry) => entry.id === run.cursor.stageId);
        if (run.mode !== 'coding' || stage?.kind !== 'task-loop') return text('SDD_STAGE_NOT_READY: sdd_run only submits the current task-loop handoff', null, true);
        const updated = apply({ type: 'REQUEST_HANDOFF', requestId: toolCallId, stageId: run.cursor.stageId, step: 'sdd_run' }, ctx);
        return text(JSON.stringify({ status: 'handoff_pending', requestId: toolCallId, stageId: run.cursor.stageId }, null, 2), updated);
      }
      if (action === 'fanout_start') {
        if (run.mode !== 'plan') return text('FANOUT_READ_ONLY_ONLY: fanout requires a read-only plan run', null, true);
        const stage = state.playbook?.stages.find((entry) => entry.id === run.cursor.stageId);
        if (stage === undefined || (stage.id !== 'collect' && stage.id !== 'synthesize')) return text('FANOUT_STAGE_NOT_ALLOWED: fanout is only allowed in read-only investigation stages', null, true);
        const data = (params.data ?? {}) as { members?: FanoutMemberSpec[]; budget?: number };
        try {
          state.fanout = FanoutRun.start({ members: data.members ?? [], budget: data.budget ?? 1 });
          return text(JSON.stringify({ status: 'fanout_started', specDigest: state.fanout.specDigest }, null, 2), { specDigest: state.fanout.specDigest });
        } catch (error) {
          return text(error instanceof Error ? error.message : String(error), null, true);
        }
      }
      if (action === 'fanout_dispatch') {
        if (run.mode !== 'plan') return text('FANOUT_READ_ONLY_ONLY: fanout requires a read-only plan run', null, true);
        const stage = state.playbook?.stages.find((entry) => entry.id === run.cursor.stageId);
        if (stage === undefined || (stage.id !== 'collect' && stage.id !== 'synthesize')) return text('FANOUT_STAGE_NOT_ALLOWED: fanout is only allowed in read-only investigation stages', null, true);
        if (state.fanout === undefined) return text('no active fanout', null, true);
        if (ctx.executeTool === undefined) return text('FANOUT_DELEGATION_UNAVAILABLE: nested task tool required', null, true);
        const data = (params.data ?? {}) as { agent?: string };
        const agent = typeof data.agent === 'string' && data.agent.length > 0 ? data.agent : 'oracle';
        if (!readOnlyTaskAgent(deps.agentDir, ctx.cwd, agent)) return text(`FANOUT_READ_ONLY_AGENT_REQUIRED:${agent}`, null, true);
        const results: FanoutMemberResult[] = [];
        for (const member of state.fanout.members) {
          const operationId = `fanout-${member.id}-${randomUUID()}`;
          apply({ type: 'DISPATCH', operationId, members: 1, requested: 1 }, ctx);
          let outcome;
          hostTaskDepth += 1;
          try {
            outcome = await ctx.executeTool('task', {
              action: 'run', goal: member.question, mode: 'foreground',
              tasks: [{ agent, task: member.question }],
            });
            const memberRef = (outcome.result?.details as { items?: Array<{ ref?: { runId?: string; attemptId?: string } }> } | undefined)?.items?.[0]?.ref;
            if (typeof memberRef?.runId === 'string' && typeof memberRef.attemptId === 'string') {
              apply({ type: 'BIND_RECEIPT', operationId, requestDigest: createHash('sha256').update(JSON.stringify({ agent, question: member.question })).digest('hex'), members: [{ index: 0, runId: memberRef.runId, attemptId: memberRef.attemptId }] }, ctx);
            }
          } finally {
            hostTaskDepth -= 1;
            try { apply({ type: 'SETTLE', operationId }, ctx); } catch { /* 失败后保留可对账 intent */ }
          }
          const details = outcome.result?.details as { items?: Array<{ outcome?: { result?: { state?: string; output?: string; cleanup?: string } } }> } | undefined;
          const memberOutcome = details?.items?.[0]?.outcome?.result;
          const textOutput = memberOutcome?.output ?? outcome.result?.content?.map((item) => item.text ?? '').join('\n') ?? '';
          const completed = !outcome.isError && (memberOutcome === undefined || (memberOutcome.state === 'succeeded' && memberOutcome.cleanup === 'confirmed'));
          const result: FanoutMemberResult = {
            memberId: member.id,
            status: completed ? 'completed' : 'failed',
            sourceDigest: member.sourceDigest,
            findings: !completed || textOutput.trim().length === 0 ? [] : [{ localId: 'main', text: textOutput.slice(0, 4000) }],
          };
          results.push(result);
          state.fanout.collect(result);
        }
        return text(JSON.stringify({ status: 'dispatched', members: results.map((result) => ({ memberId: result.memberId, status: result.status })) }, null, 2), results, results.some((result) => result.status !== 'completed'));
      }
      if (action === 'fanout_collect') {
        if (state.fanout === undefined) return text('no active fanout', null, true);
        try {
          const collected = state.fanout.collect(params.data as unknown as FanoutMemberResult);
          return text(JSON.stringify(collected, null, 2), collected);
        } catch (error) {
          return text(error instanceof Error ? error.message : String(error), null, true);
        }
      }
      if (action === 'fanout_verify') {
        if (state.fanout === undefined) return text('no active fanout', null, true);
        try {
          const verified = state.fanout.verify(params.data as unknown as FanoutVerification);
          return text(JSON.stringify(verified, null, 2), verified);
        } catch (error) {
          return text(error instanceof Error ? error.message : String(error), null, true);
        }
      }
      if (action === 'fanout_synthesize') {
        if (state.fanout === undefined) return text('no active fanout', null, true);
        const synthesis = state.fanout.synthesize();
        const runDir = state.controller?.runDir ?? deps.agentDir;
        const evidenceFile = path.join(runDir, 'fanout-report.json');
        mkdirSync(runDir, { recursive: true });
        atomicWriteFile(evidenceFile, `${JSON.stringify(synthesis, null, 2)}\n`);
        return text(JSON.stringify({ ...synthesis, evidenceFile }, null, 2), { ...synthesis, evidenceFile }, synthesis.status !== 'complete');
      }
      if (action === 'escalate') return text('escalated', null, true);
      return text(`unsupported workflow action: ${action}`, null, true);
    },
  });

  pi.on('session_shutdown', async (rawEvent) => {
    const reason = (rawEvent as { reason?: unknown } | null)?.reason;
    const currentRuntime = state.runtime;
    if (state.controller !== undefined) {
      state.controller.lock.release(state.controller.token);
      state.controller = undefined;
    }
    state.store = undefined;
    state.playbook = undefined;
    if (deps.runtime !== undefined && currentRuntime !== undefined) {
      const runtime = deps.runtime;
      if (reason !== 'reload' && currentRuntime.workspace !== undefined) {
        try { await runtime.closeWorkspace({ operationId: 'session-shutdown', ref: currentRuntime.workspace.ref }); } catch { /* best effort */ }
      }
      if (reason === 'reload' && runtime.releaseOwner !== undefined) {
        try { await runtime.releaseOwner({ ownerRef: currentRuntime.ownerRef, token: currentRuntime.owner.token }); } catch { /* best effort */ }
      } else {
        try { await runtime.closeOwner({ ownerRef: currentRuntime.ownerRef, token: currentRuntime.owner.token }); } catch { /* best effort */ }
      }
    }
  });

  pi.on('before_agent_start', async (rawEvent, ctx) => {
    const event = rawEvent as { messageType?: string; prompt?: string; systemPrompt?: string };
    if (event.messageType !== 'user' || deps.registry === undefined || deps.autoActivate !== true || state.enabled === false) return undefined;
    if (state.staleRun !== undefined) {
      ctx.ui?.notify?.(`STALE_WORKFLOW: active run ${state.staleRun.runId} was created from a different definition; cancel/off or restore the binding.`, 'error');
      return { systemPrompt: `${event.systemPrompt}\n\n## STALE_WORKFLOW\n\nActive run ${state.staleRun.runId} was created from a different definition/Skill set (${state.staleRun.playbookId}). Refusing to create a new run; cancel/off or restore the original binding.` };
    }
    if (state.store !== undefined) {
      const existing = current();
      if (existing !== undefined && existing.status !== 'completed' && existing.status !== 'cancelled') return undefined;
      if (deps.runtime !== undefined && state.runtime !== undefined) {
        try { if (state.runtime.workspace !== undefined) await deps.runtime.closeWorkspace({ operationId: `${existing?.id ?? 'terminal'}-close`, ref: state.runtime.workspace.ref }); } catch { /* best effort */ }
        try { await deps.runtime.closeOwner({ ownerRef: state.runtime.ownerRef, token: state.runtime.owner.token }); } catch { /* best effort */ }
      }
      state.runtime = undefined;
      state.runtimeRestoreRequired = false;
      state.reconcileRequired = false;
      if (state.controller !== undefined) rmSync(path.join(state.controller.runDir, 'runtime.json'), { force: true });
      state.controller?.lock.release(state.controller.token);
      state.controller = undefined;
      state.store = undefined;
      state.playbook = undefined;
      state.scopeAuthorized = false;
      state.scopeRequired = false;
      state.approvals = [];
    }
    const goal = (event.prompt ?? '').trim();
    if (goal.length === 0 || goal.startsWith('/')) return undefined;
    const previousGoal = state.previousGoal;
    state.previousGoal = goal;
    if (state.executionConstraint === 'plan') {
      return { systemPrompt: `${event.systemPrompt}\n\n## Session Plan: read-only\n\nDo not edit files, run mutating commands, or create a managed coding run. Produce analysis only.` };
    }
    let selection;
    const explicit = state.explicitSelection;
    state.explicitSelection = undefined;
    const sessionEntries = (ctx.sessionManager as unknown as { getBranch?: () => readonly unknown[] }).getBranch?.() ?? [];
    const priorUser = sessionEntries.flatMap((entry) => {
      const record = entry as { type?: string; message?: { role?: string; content?: unknown } };
      if (record.type !== 'message' || record.message?.role !== 'user') return [];
      const content = record.message.content;
      if (typeof content === 'string') return [content];
      if (!Array.isArray(content)) return [];
      return [content.flatMap((item) => typeof (item as { text?: unknown }).text === 'string' ? [(item as { text: string }).text] : []).join('')];
    }).filter((text) => text.trim().length > 0 && text.trim() !== goal).at(-1);
    const continuation = /^(?:now|then|also|and|so|next|please)(?![A-Za-z0-9_])/iu.test(goal.trim()) || /^(?:继续|接着|然后)/u.test(goal.trim()) || /^(?:现在|再|请)(?:修复|修|改|调整|应用|优化|重构|继续|接着|排查|解决)/u.test(goal.trim()) || /^(?:fix|change|update|adjust|apply|do)\s+(?:it|that|this)(?![A-Za-z0-9_])/iu.test(goal.trim()) || /^(?:修复|改|调整|应用)(?:它|这个|那个)/u.test(goal.trim());
    const contextGoal = continuation ? (priorUser ?? previousGoal) : undefined;
    const selectionGoal = contextGoal === undefined ? goal : `${goal}\n${contextGoal}`;
    try { selection = deps.registry.select({ selection: explicit === undefined ? (state.selection ?? deps.selection ?? { kind: 'auto' }) : { kind: 'explicit', workflowId: explicit }, goal: selectionGoal }); }
    catch { return undefined; }
    pi.events?.emit('jackice:workflow:selection:v1', { workflowId: selection.definition.id, kind: selection.kind, source: selection.source, mode: selection.definition.kind === 'managed' ? selection.definition.playbook.mode : 'direct' });
    const entries = deps.registry.catalog();
    const visible = entries.slice(0, 8);
    const catalog = `${visible.map((entry) => `${entry.id} (${entry.kind})`).join(', ')}${entries.length > visible.length ? `; ${entries.length - visible.length} more; query workflow catalog` : ''}`;
    if (selection.kind === 'direct') {
      return {
        systemPrompt: `${event.systemPrompt}

## Workflow selection: ${selection.definition.id} (${selection.source})

${selection.definition.instructions}

Available workflows: ${catalog}`,
      };
    }
    if (selection.definition.id.startsWith('bug-fix') && deps.autoBugFixAvailable !== undefined && !deps.autoBugFixAvailable(ctx)) {
      return { systemPrompt: `${event.systemPrompt}\n\n## Workflow selection: chat (fallback)\n\nAuto bug-fix is unavailable in this workspace; answering without a managed run.` };
    }
    try {
      const created = await create({ goal, plan: false, playbookId: selection.definition.playbook.id, modeOverride: selection.definition.playbook.mode }, ctx);
      state.scopeRequired = true;
      state.scopeAuthorized = false;
      state.scopeAllowedPaths = undefined;
      state.scopeDigest = undefined;
      if (deps.autoBugFix !== undefined && created.playbookId.startsWith('bug-fix')) {
        const executed = await deps.autoBugFix(ctx, created);
        const evaluated = executed.gateContext === undefined ? undefined : evaluateGates(executed.gateContext);
        const gates = evaluated === undefined ? undefined : { G3: evaluated.G3.status, G4: evaluated.G4.status, G5: evaluated.G5.status };
        const tasks = executed.gateContext?.tasks ?? executed.gateContext?.run.tasks ?? [];
        if (executed.status === 'completed' && (executed.evidenceIds?.length ?? 0) > 0 && evaluated !== undefined && gates !== undefined && gates.G3 === 'pass' && gates.G4 === 'pass' && gates.G5 === 'pass' && tasks.length > 0 && tasks.every((task) => task.status === 'done') && executed.gateContext?.snapshot !== undefined) {
          state.gateResults?.save({ runRevision: created.revision, results: [evaluated.G3, evaluated.G4, evaluated.G5] });
          apply({ type: 'COMPLETE', evidenceIds: executed.evidenceIds as readonly string[], completionProof: { gates: { G3: 'pass', G4: 'pass', G5: 'pass' }, packageDigest: executed.gateContext.snapshot.digest, tasks } }, ctx);
        } else apply({ type: 'BLOCK', reason: executed.reasons.join(',') || 'AUTO_BUGFIX_UNPROVEN' }, ctx);
      }
    } catch (error) {
      if (state.store !== undefined && current()?.status === 'ready') {
        apply({ type: 'BLOCK', reason: `AUTO_BUGFIX_FAILED:${error instanceof Error ? error.message : String(error)}` }, ctx);
      }
      return undefined;
    }
    return {
      systemPrompt: `${event.systemPrompt}

## Workflow selection: ${selection.definition.id} (${selection.source})

Managed workflow activated. Available workflows: ${catalog}`,
    };
  });

  pi.on('session_start', async (_event, ctx) => {
    state.staleRun = undefined;
    const nextSessionId = ctx.sessionManager.getSessionId();
    if (state.sessionId !== undefined && state.sessionId !== nextSessionId) {
      state.previousGoal = undefined;
      if (state.controller !== undefined) rmSync(path.join(state.controller.runDir, 'runtime.json'), { force: true });
      state.controller?.lock.release(state.controller.token);
      state.controller = undefined;
      state.runtime = undefined;
      state.runtimeRestoreRequired = false;
      state.reconcileRequired = false;
      state.store = undefined;
      state.playbook = undefined;
      state.scopeAuthorized = false;
      state.scopeRequired = false;
      state.approvals = [];
    }
    state.generation += 1;
    state.sessionId = nextSessionId;
    state.todoBridge = new SessionTodoBridge(nextSessionId);
    try {
      const preferences = new SessionPreferenceStore(deps.agentDir, state.sessionId);
      const loaded = preferences.load();
      state.preferences = preferences;
      state.enabled = loaded.enabled;
      state.selection = loaded.selection;
      state.executionConstraint = loaded.executionConstraint;
    } catch {
      state.enabled = false;
      state.selection = { kind: 'auto' };
    }
    state.explicitSelection = undefined;
    const active = current();
    if (active !== undefined) {
      const bound = deps.playbooks.get(active.playbookId);
      if (bound === undefined || digestPlaybook(bound) !== active.playbookDigest) state.staleRun = { runId: active.id, playbookId: active.playbookId };
    }
    await restoreRun(ctx);
    render(ctx);
    return undefined;
  });


  pi.on('message_end', (raw) => {
    const message = (raw as { message?: { role?: string; content?: Array<{ type?: string; name?: string }> } })?.message;
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) return undefined;
    const names = message.content.filter((part) => part?.type === 'toolCall').map((part) => part.name ?? '');
    if (names.includes(WORKFLOW_TOOL) && names.some((name) => !READ_ONLY_TOOLS.includes(name) && name !== WORKFLOW_TOOL)) {
      state.sameBatchBarrier = true;
    }
    return undefined;
  });

  pi.on('tool_call', (event, ctx) => {
    const payload = event as { toolName?: string; input?: Record<string, unknown> } | null;
    if (payload?.toolName === undefined) return undefined;
    const block = (reason: string) => { if (process.env.PI_WORKFLOW_DEBUG === '1') console.error(`[workflow-block] ${payload.toolName} ${reason}`); return { block: true, reason }; };
    if (state.sameBatchBarrier === true && payload.toolName !== WORKFLOW_TOOL && !READ_ONLY_TOOLS.includes(payload.toolName)) {
      return block('SAME_BATCH_SELECT_WRITE_BLOCKED: select and write cannot run in the same tool batch');
    }
    if (state.executionConstraint === 'plan' && payload.toolName !== WORKFLOW_TOOL && !READ_ONLY_TOOLS.includes(payload.toolName)) {
      return block('SESSION_PLAN_READ_ONLY: session Plan constraint blocks writes');
    }
    if (state.pendingActivation !== undefined && payload.toolName !== WORKFLOW_TOOL && !READ_ONLY_TOOLS.includes(payload.toolName)) {
      return block('WORKFLOW_ACTIVATION_PENDING: wait for activation before writing');
    }
    const run = current();
    if (run === undefined) return undefined;
    if ((pendingReconcileFiles(state.controller?.runDir).length > 0 || state.reconcileRequired === true) && payload.toolName !== WORKFLOW_TOOL && !READ_ONLY_TOOLS.includes(payload.toolName)) {
      return block('RECONCILE_REQUIRED: retained check lease/claim must be reconciled before further actions');
    }
    if (state.scopeRequired === true && (run.mode === 'coding' || run.mode === 'writing') && state.scopeAuthorized !== true && payload.toolName !== WORKFLOW_TOOL && !READ_ONLY_TOOLS.includes(payload.toolName)) {
      return block('SCOPE_AUTHORIZATION_REQUIRED: submit and approve scope before writing');
    }
    if (run.mode === 'coding' && NATIVE_WRITE_TOOLS.includes(payload.toolName)) {
      return block('CODING_NATIVE_WRITE_BLOCKED: coding writes must go through managed Task/SDD');
    }
    const internalTask = state.sddActive === true || hostTaskDepth > 0;
    if (deps.enforceProductionGates === true && run.mode === 'coding' && payload.toolName === 'task' && !internalTask) {
      return block('CODING_TASK_REQUIRES_STAGE_LOOP: coding Task must run inside managed task-loop');
    }
    if (run.mode === 'coding' && payload.toolName === 'task' && state.sddActive !== true && hostTaskDepth === 0) {
      if (state.runtime?.workspace === undefined) return block('RUNTIME_WORKSPACE_REQUIRED: managed workspace runtime is not attached');
      if (run.status !== 'running') return block(`TASK_REQUIRES_RUNNING: coding Task is only allowed while run is running (${run.status})`);
      if (run.risk === 'complex') {
        const stages = state.playbook?.stages ?? [];
        const currentIndex = stages.findIndex((stage) => stage.id === run.cursor.stageId);
        const implementIndex = stages.findIndex((stage) => stage.kind === 'task-loop');
        if (implementIndex === -1 || currentIndex < implementIndex) return block('TASK_REQUIRES_PLAN_APPROVAL: complex coding Task allowed only after spec/plan approval');
      }
    }
    if (payload.toolName === 'task' && run.status === 'running' && state.runtime?.workspace !== undefined && payload.input !== undefined) {
      if (payload.input.deliveryId !== undefined) return block('LEGACY_SDD_DISABLED: use workspaceRef Task dispatch');
      const existing = payload.input.workspaceRef as { workspaceId?: string; generation?: number } | undefined;
      if (existing !== undefined && (existing.workspaceId !== state.runtime.workspace.ref.workspaceId || existing.generation !== state.runtime.workspace.ref.generation)) {
        return block('WORKSPACE_REF_MISMATCH: Task must use the workflow-managed workspace');
      }
      payload.input.workspaceRef = { ...state.runtime.workspace.ref };
    }
    if (payload.toolName === 'task' && internalTask) return undefined;
    const guarded = run.mode === 'plan' || run.mode === 'writing' || run.status === 'waiting_approval' || run.status === 'ready' || (deps.enforceProductionGates === true && run.mode === 'coding');
    if (!guarded || payload.toolName === WORKFLOW_TOOL) return undefined;
    if (READ_ONLY_TOOLS.includes(payload.toolName)) return undefined;
    return block(`workflow ${run.mode} phase only allows read-only tools; ${payload.toolName} is blocked`);
  });

  const onAgentSettled = async (_event: unknown, ctx: HostContext): Promise<void> => {
    state.sameBatchBarrier = false;
    if (state.pendingActivation !== undefined && state.store === undefined) {
      const pending = state.pendingActivation;
      state.pendingActivation = undefined;
      const definition = deps.registry?.get(pending.workflowId);
      if (definition?.kind === 'managed') {
        try { await create({ goal: pending.goal, plan: false, playbookId: definition.playbook.id, modeOverride: definition.playbook.mode }, ctx); state.scopeRequired = true; } catch { /* activation failure stays unactivated */ }
      }
    }
    if (state.store === undefined || state.playbook === undefined) return;
    let run = current();
    if (run === undefined) return;
    if (['paused', 'blocked', 'reconcile_required', 'interrupted', 'finalizing'].includes(run.status)) return;
    const handoff = run.pendingHandoff;
    if (handoff === undefined || state.consumedHandoff === handoff.requestId) return;
    const abandonHandoff = (): void => {
      if (current()?.pendingHandoff !== undefined) apply({ type: 'ABANDON_HANDOFF', requestId: handoff.requestId }, ctx);
      state.consumedHandoff = undefined;
    };
    const blockHandoff = (reason: string): void => {
      abandonHandoff();
      if (current()?.status === 'blocked') apply({ type: 'RESUME' }, ctx);
      apply({ type: 'BLOCK', reason }, ctx);
      ctx.ui?.notify?.(`workflow blocked: ${reason}`, 'error');
    };
    const index = state.playbook.stages.findIndex((stage) => stage.id === handoff.stageId);
    const next = state.playbook.stages[Math.min(index + 1, state.playbook.stages.length - 1)] ?? state.playbook.stages[0];
    if (next === undefined) return;
    const production = deps.enforceProductionGates === true;
    if (production && (run.mode === 'coding' || run.mode === 'writing') && state.scopeRequired === true && state.scopeAuthorized !== true) {
      blockHandoff('SCOPE_AUTHORIZATION_REQUIRED');
      return;
    }
    const currentStage = state.playbook.stages.find((stage) => stage.id === handoff.stageId);
    if (production && run.mode === 'coding' && run.risk === 'complex' && next.kind === 'task-loop' && run.tasks.length > 0 && state.approvalStore !== undefined) {
      const dependencyDigests = currentDependencyMap(run.id, ['spec', 'plan', 'scope']);
      const { content, manifestDigest } = codingManifestDigest(deps.agentDir, run.tasks, dependencyDigests);
      const manifestRecords = state.approvalStore.list(run.id);
      const approvedManifests = manifestRecords.filter((record) => record.status === 'approved');
      for (const record of manifestRecords) {
        if (record.kind === 'check-manifest' && record.status === 'pending' && record.targetDigest !== manifestDigest) {
          try { state.approvalStore.invalidate(record.requestId); } catch { /* 保留原记录供对账 */ }
        }
      }
      if (!approvedManifests.some((record) => record.kind === 'check-manifest' && record.targetDigest === manifestDigest)) {
        const pendingManifest = manifestRecords.find((record) => record.kind === 'check-manifest' && record.targetDigest === manifestDigest && record.status === 'pending');
        if (pendingManifest === undefined) {
          state.approvalStore.request({ kind: 'check-manifest', runId: run.id, sessionId: state.sessionId ?? 'unknown-session', generation: state.generation, revision: run.revision, targetDigest: manifestDigest, content, dependencyDigests });
        }
        abandonHandoff();
        ctx.ui?.notify?.('CHECK_MANIFEST_APPROVAL_REQUIRED', 'info');
        return;
      }
    }
    if (production && run.mode === 'coding' && currentStage?.kind === 'task-loop') {
      if (run.status !== 'running') return;
      const runDir = state.controller?.runDir ?? deps.agentDir;
      const intentFile = path.join(runDir, 'task-loop-intent.json');
      if (existsSync(intentFile)) {
        state.reconcileRequired = true;
        let intent: { runId?: unknown; requestId?: unknown };
        try { intent = JSON.parse(readFileSync(intentFile, 'utf8')) as typeof intent; } catch { intent = {}; }
        const validIntent = intent.runId === run.id && intent.requestId === handoff.requestId;
        if (current()?.status !== 'blocked') apply({ type: 'BLOCK', reason: validIntent ? 'TASK_LOOP_RECOVERY_REQUIRED' : 'TASK_LOOP_INTENT_INVALID' }, ctx);
        ctx.ui?.notify?.(validIntent ? 'TASK_LOOP_RECOVERY_REQUIRED: retained task-loop intent; reconcile before resume' : 'TASK_LOOP_INTENT_INVALID: retained intent does not match current run/handoff', 'error');
        return;
      }
      if (state.scopeAuthorized !== true || state.scopeAllowedPaths === undefined || state.scopeAllowedPaths.length === 0) { blockHandoff('SCOPE_AUTHORIZATION_REQUIRED'); return; }
      let currentRoot = ctx.cwd;
      try { currentRoot = realpathSync(ctx.cwd); } catch { currentRoot = path.resolve(ctx.cwd); }
      if (state.scopeRoot !== undefined && state.scopeRoot !== currentRoot) { blockHandoff('SCOPE_ROOT_DRIFT'); return; }
      let baselineDigest = '';
      try { baselineDigest = String((JSON.parse(readFileSync(path.join(runDir, 'scope-baseline.json'), 'utf8')) as { digest?: unknown }).digest ?? ''); } catch { baselineDigest = ''; }
      if (baselineDigest.length === 0 || (state.scopeBaselineDigest !== undefined && state.scopeBaselineDigest !== baselineDigest)) { blockHandoff('SCOPE_BASELINE_DRIFT'); return; }
      const nestedCtx: HostContext = ctx.executeTool !== undefined ? ctx : (state.executeTool === undefined ? ctx : { ...ctx, executeTool: state.executeTool });
      const workspace = state.runtime?.workspace;
      if (workspace === undefined || deps.runtime === undefined || deps.gate === undefined) { blockHandoff('CODING_RUNTIME_PORTS_REQUIRED'); return; }
      let checks: Readonly<Record<string, CheckDefinition>>;
      try {
        checks = readCheckDefinitions(deps.agentDir);
        bindCheckManifest(runDir, readCheckManifestDigest(deps.agentDir));
      } catch (error) { blockHandoff(error instanceof Error ? error.message : 'CHECK_MANIFEST_CHANGED'); return; }
      if (run.tasks.length === 0) { blockHandoff('TASKS_MISSING'); return; }
      const activeRun = run;
      const records = state.approvalStore?.list(activeRun.id) ?? [];
      const approvedRecords = records.filter((record) => record.status === 'approved');
      const planDraft = state.drafts?.list().find((artifact) => artifact.id.startsWith(`${activeRun.id}:`) && artifact.kind === 'plan');
      const specDraft = state.drafts?.list().find((artifact) => artifact.id.startsWith(`${activeRun.id}:`) && artifact.kind === 'spec');
      let shortPlanDigest: string | undefined;
      if (activeRun.risk !== 'simple') {
        if (planDraft === undefined) { blockHandoff('PLAN_REQUIRED'); return; }
        const approvedPlan = approvedRecords.find((record) => record.kind === 'plan' && record.targetDigest === planDraft.digest);
        if (approvedPlan === undefined) {
          const pendingPlan = records.find((record) => record.kind === 'plan' && record.targetDigest === planDraft.digest && record.status === 'pending');
          if (pendingPlan === undefined && state.approvalStore !== undefined) {
            state.approvalStore.request({ kind: 'plan', runId: activeRun.id, sessionId: state.sessionId ?? 'unknown-session', generation: state.generation, revision: activeRun.revision, targetDigest: planDraft.digest, content: planDraft.content, dependencyDigests: {} });
          }
          abandonHandoff();
          ctx.ui?.notify?.('PLAN_APPROVAL_REQUIRED', 'info');
          return;
        }
        shortPlanDigest = approvedPlan.targetDigest;
      }
      if (activeRun.risk === 'complex') {
        const dependencyDigests = currentDependencyMap(activeRun.id, ['spec', 'plan', 'scope']);
        const { content, manifestDigest } = codingManifestDigest(deps.agentDir, activeRun.tasks, dependencyDigests);
        for (const record of records) {
          if (record.kind === 'check-manifest' && record.status === 'pending' && record.targetDigest !== manifestDigest) {
            try { state.approvalStore?.invalidate(record.requestId); } catch { /* 保留原记录供对账 */ }
          }
        }
        if (!approvedRecords.some((record) => record.kind === 'check-manifest' && record.targetDigest === manifestDigest)) {
          const pending = records.find((record) => record.kind === 'check-manifest' && record.targetDigest === manifestDigest && record.status === 'pending');
          if (pending === undefined && state.approvalStore !== undefined) {
            state.approvalStore.request({ kind: 'check-manifest', runId: activeRun.id, sessionId: state.sessionId ?? 'unknown-session', generation: state.generation, revision: activeRun.revision, targetDigest: manifestDigest, content, dependencyDigests });
          }
          abandonHandoff();
          ctx.ui?.notify?.('CHECK_MANIFEST_APPROVAL_REQUIRED', 'info');
          return;
        }
      }
      const productionEvidence = createProductionEvidence(deps.agentDir)(ctx, activeRun, state.runtime?.workspace === undefined ? undefined : { root: canonicalRootPath(state.runtime.workspace.root) });
      const g0 = evaluateGate('G0', { ...productionEvidence, run: activeRun } as GateContext);
      if (g0.status !== 'pass') { blockHandoff(`G0:${g0.status}:${g0.reasons.join(',')}`); return; }
      const scopeRecord = approvedRecords.filter((record) => record.kind === 'scope').at(-1);
      const scopeDigest = scopeRecord?.targetDigest ?? state.scopeDigest;
      const specRecord = approvedRecords.filter((record) => record.kind === 'spec').at(-1);
      const planApproval = approvedRecords.filter((record) => record.kind === 'plan').at(-1);
      const validation = validatePlaybookEntry({
        playbook: state.playbook,
        goalDigest: createHash('sha256').update(activeRun.goal).digest('hex'),
        ...(typeof scopeDigest === 'string' ? { scopeDigest } : {}),
        ...(shortPlanDigest === undefined ? {} : { shortPlanDigest }),
        ...(specRecord === undefined ? {} : { specApprovalDigest: specRecord.targetDigest }),
        ...(planApproval === undefined ? {} : { planApprovalDigest: planApproval.targetDigest }),
        ...entryEvidenceForPlaybook(runDir, state.playbook, approvedRecords),
      });
      if (!validation.ok) { blockHandoff(`PLAYBOOK_ENTRY_BLOCKED:${validation.reasons.join(',')}`); return; }
      atomicWriteFile(intentFile, `${JSON.stringify({ runId: activeRun.id, requestId: handoff.requestId, startedAt: Date.now() }, null, 2)}\n`);
      state.sddActive = true;
      let loop;
      try {
        loop = await runCodingTaskLoop({ run: activeRun, runDir, agentDir: deps.agentDir, workspace, runtime: deps.runtime, gate: deps.gate, checks, allowedPaths: state.scopeAllowedPaths, ownerRef: state.runtime?.ownerRef ?? state.sessionId ?? 'unknown-session', ...(state.scopeDigest === undefined ? {} : { authorizationRef: state.scopeDigest }), controllerGeneration: state.generation, executeTask: (agent, task, name) => executeHostTask(nestedCtx, agent, task, name), isActive: () => current()?.status === 'running' });
      } catch (error) {
        state.sddActive = false;
        rmSync(intentFile, { force: true });
        if ((error as { code?: unknown } | null)?.code === 'TASK_LOOP_PAUSED') {
          ctx.ui?.notify?.('TASK_LOOP_PAUSED', 'info');
          return;
        }
        if ((error as { code?: unknown } | null)?.code === 'GATE_LEASE_BUSY' || String(error).includes('GATE_LEASE_BUSY')) {
          ctx.ui?.notify?.('GATE_BUSY_HANDOFF_PENDING: gate is busy; retry after activity settles', 'info');
          return;
        }
        blockHandoff(`CODING_TASK_LOOP_FAILED:${error instanceof Error ? error.message : String(error)}`);
        return;
      } finally {
        state.sddActive = false;
      }
      rmSync(intentFile, { force: true });
      if (loop.status !== 'completed') { blockHandoff(`CODING_TASK_LOOP_${loop.status.toUpperCase()}:${loop.reasons.join(',')}`); return; }
      const changed = loop.tasks.some((task) => activeRun.tasks.find((entry) => entry.id === task.id)?.status !== task.status);
      if (changed) apply({ type: 'SET_TASKS', tasks: loop.tasks }, ctx);
      run = current() ?? run;
    }
    if (next.kind === 'complete' && run.mode !== 'coding') {
      const runDir = state.controller?.runDir ?? deps.agentDir;
      let definitions: CheckDefinition[];
      try {
        definitions = Object.values(readCheckDefinitions(deps.agentDir)).filter((definition) => definition.phase === 'integration');
      } catch {
        blockHandoff('CHECK_MANIFEST_INVALID');
        return;
      }
      try { bindCheckManifest(runDir, readCheckManifestDigest(deps.agentDir)); } catch (error) {
        blockHandoff(error instanceof Error ? error.message : 'CHECK_MANIFEST_CHANGED');
        return;
      }
      if (run.mode === 'writing') {
        if (definitions.length === 0) { blockHandoff('CHECK_MANIFEST_MISSING'); return; }
        for (const definition of definitions) {
          const latestCheck = readGateChecks(runDir).filter((check) => check.checkId === definition.id && check.phase === 'integration').at(-1);
          const passing = latestCheck !== undefined && greenPassed({ cleanup: latestCheck.cleanup, timedOut: latestCheck.timedOut, signal: latestCheck.signal, exitCode: latestCheck.exitCode, stderr: '', report: latestCheck.report }, definition) && latestCheck.accessBinding?.releaseConfirmed === true && latestCheck.deliverableDigest === deliverableDigestFor(run.id);
          if (passing) continue;
          try {
            const evidence = await executeHostCheck({ definition, root: ctx.cwd, runDir, gate: deps.plan?.gate ?? deps.gate, ownerRef: state.runtime?.ownerRef ?? state.sessionId ?? 'unknown-session', ...(state.scopeDigest === undefined ? {} : { authorizationRef: state.scopeDigest }), controllerGeneration: state.generation, ...(deliverableDigestFor(run.id) === undefined ? {} : { deliverableDigest: deliverableDigestFor(run.id) as string }) });
            if (!greenPassed(evidence, definition)) { blockHandoff(`CHECK_FAILED:${definition.id}`); return; }
          } catch {
            blockHandoff('CHECK_EXECUTION_UNKNOWN');
            return;
          }
        }
      } else {
        const failed = [...new Map(readGateChecks(runDir).filter((check) => check.phase === 'integration').map((check) => [check.checkId, check])).values()].find((check) => !((check.expectedExitCodes ?? [0]).includes(check.exitCode ?? -1) && check.cleanup === 'confirmed' && !check.timedOut && check.signal === null));
        if (failed !== undefined) { blockHandoff(`CHECK_FAILED:${failed.checkId}`); return; }
      }
    }
    const baseEvidence = production ? undefined : deps.evidence?.(ctx, run);
    if ((baseEvidence !== undefined || production) && state.gateResults !== undefined) {
      const persisted = createProductionEvidence(deps.agentDir)(ctx, run, state.runtime?.workspace === undefined ? undefined : { root: canonicalRootPath(state.runtime.workspace.root) });
      const evidence = baseEvidence === undefined ? persisted : {
        ...persisted,
        ...baseEvidence,
        checks: [...(baseEvidence.checks ?? []), ...(persisted.checks ?? []).filter((check) => !(baseEvidence.checks ?? []).some((entry) => entry.id === check.id))],
        ...(baseEvidence.scope === undefined && persisted.scope !== undefined ? { scope: persisted.scope } : {}),
        ...(baseEvidence.plan === undefined && persisted.plan !== undefined ? { plan: persisted.plan } : {}),
        ...(baseEvidence.regression === undefined && persisted.regression !== undefined ? { regression: persisted.regression } : {}),
        ...(baseEvidence.review === undefined && persisted.review !== undefined ? { review: persisted.review } : {}),
        ...(baseEvidence.finalReview === undefined && persisted.finalReview !== undefined ? { finalReview: persisted.finalReview } : {}),
        ...(baseEvidence.snapshot === undefined && persisted.snapshot !== undefined ? { snapshot: persisted.snapshot } : {}),
        ...(baseEvidence.report === undefined && persisted.report !== undefined ? { report: persisted.report } : {}),
        ...(baseEvidence.handoff === undefined && persisted.handoff !== undefined ? { handoff: persisted.handoff } : {}),
        ...(baseEvidence.approvals === undefined && persisted.approvals !== undefined ? { approvals: persisted.approvals } : {}),
      };
      const checks = [...new Map([...(evidence.checks ?? []), ...readGateChecks(state.controller?.runDir ?? deps.agentDir)].map((check) => [check.id, check])).values()];
      const allIntegrations = checks.filter((check) => check.phase === 'integration');
      const integrations = [...new Map(allIntegrations.map((check) => [check.checkId, check])).values()];
      const integration = allIntegrations.at(-1);
      const deliverable = state.drafts?.list().filter((artifact) => artifact.id.startsWith(`${run.id}:`)).at(-1);
      const deliverableState = deliverable === undefined || state.drafts === undefined ? undefined : state.drafts.status(deliverable.id).state;
      const stageDeliverable = state.drafts?.get(`${run.id}:${run.cursor.stageId}`) ?? deliverable;
      const stageDraftState = stageDeliverable === undefined || state.drafts === undefined ? undefined : state.drafts.status(stageDeliverable.id).state;
      const draftReviews = stageDeliverable === undefined || state.drafts === undefined || (stageDraftState !== 'reviewed' && stageDraftState !== 'approved')
        ? []
        : state.drafts.snapshot().reviews.filter((review) => review.artifactId === stageDeliverable.id && review.artifactDigest === stageDeliverable.digest && review.verdict === 'pass');
      const latestDraftReview = draftReviews.at(-1);
      const reviewForDraft = (artifact: typeof stageDeliverable): (GateContext['review'] & { readonly digest: string; readonly currentDigest: string }) | undefined => {
        if (artifact === undefined || state.drafts === undefined) return undefined;
        const stateValue = state.drafts.status(artifact.id).state;
        if (stateValue !== 'reviewed' && stateValue !== 'approved') return undefined;
        const review = state.drafts.snapshot().reviews.filter((entry) => entry.artifactId === artifact.id && entry.artifactDigest === artifact.digest && entry.verdict === 'pass').at(-1);
        if (review?.schemaValid !== true || review.fresh !== true || review.reused !== false || review.dimensions === undefined || review.attemptId === undefined || review.attemptRunId === undefined || review.attemptRunId.length === 0) return undefined;
        return {
          verdict: 'pass',
          kind: artifact.kind === 'spec' || artifact.kind === 'investigation' || artifact.kind === 'writing' ? 'document' : 'code',
          dimensions: review.dimensions,
          fresh: review.fresh === true,
          reused: false,
          attempt: { runId: review.attemptRunId, attemptId: review.attemptId },
          packageDigest: artifact.digest,
          currentPackageDigest: artifact.digest,
          digest: artifact.digest,
          currentDigest: artifact.digest,
          schemaValid: review.schemaValid === true,
        };
      };
      const derivedReview: GateContext['review'] = evidence.review ?? reviewForDraft(stageDeliverable);
      const specDraft = state.drafts?.list().find((artifact) => artifact.id.startsWith(`${run.id}:`) && artifact.kind === 'spec');
      const planDraft = state.drafts?.list().find((artifact) => artifact.id.startsWith(`${run.id}:`) && artifact.kind === 'plan');
      const specReview = evidence.specReview ?? reviewForDraft(specDraft);
      const planReview = evidence.planReview ?? reviewForDraft(planDraft);
      let declaredChecks = 0;
      try { declaredChecks = Object.keys(readCheckDefinitions(deps.agentDir)).length; } catch { declaredChecks = 0; }
      const currentStage = state.playbook.stages.find((stage) => stage.id === run.cursor.stageId);
      let checkManifestDigest: string | undefined;
      if (production && run.mode === 'coding' && run.risk === 'complex') {
        try {
          const dependencyDigests = currentDependencyMap(run.id, ['spec', 'plan', 'scope']);
          checkManifestDigest = codingManifestDigest(deps.agentDir, run.tasks, dependencyDigests).manifestDigest;
        } catch { checkManifestDigest = undefined; }
      }
      const gateRunDir = state.controller?.runDir ?? deps.agentDir;
      const gate = evaluateTransitionGates({
        playbook: state.playbook,
        currentStageId: run.cursor.stageId,
        nextStageId: next.id,
        context: { ...evidence, checks, tasks: run.tasks, declaredChecks, ...(production && run.mode === 'coding' ? { taskEvidenceRequired: true } : {}), ...(state.runtime?.workspace === undefined ? {} : { accessExpectation: { workspaceRef: state.runtime.workspace.ref, ...(redWorkspaceRefs(gateRunDir).length === 0 ? {} : { additionalWorkspaceRefs: redWorkspaceRefs(gateRunDir) }), ownerRef: state.runtime.ownerRef } }), ...(checkManifestDigest === undefined ? {} : { checkManifestDigest }), ...(currentStage === undefined ? {} : { stage: { kind: currentStage.kind, ...('target' in currentStage && typeof currentStage.target === 'string' ? { target: currentStage.target } : {}) } }), ...(integrations.length === 0 ? {} : { integrations }), ...(integration === undefined ? {} : { integration }), ...(deliverable === undefined || deliverableState === undefined ? {} : { deliverable: { digest: deliverable.digest, state: deliverableState } }), ...(derivedReview === undefined ? {} : { review: derivedReview }), ...(specReview === undefined ? {} : { specReview }), ...(planReview === undefined ? {} : { planReview }), run, approvals: [...(evidence.approvals ?? []), ...state.approvals] },
      });
      state.gateResults.save({ runRevision: run.revision, results: gate.results });
      if (!gate.ok) {
        const reason = gate.blocking.map((result) => `${result.gate}:${result.status}:${result.reasons.join(',')}`).join('; ');
        let repairSuffix = '';
        if (state.repairLoop !== undefined) {
          state.repairLoop.record({ passed: false, improved: false, failureReason: reason });
          saveRepair();
          const decision = state.repairLoop.next();
          repairSuffix = decision.action === 'blocked' ? `;repair:${decision.reasons.join(',')}` : decision.action === 'repair' ? `;repair:round-${decision.round}` : ';repair:completed';
        }
        blockHandoff(`${reason}${repairSuffix}`);
        return;
      }
    }
    if (state.repairLoop !== undefined && state.repairLoop.snapshot().attempts.length > 0 && state.repairLoop.snapshot().status === 'repairing') {
      state.repairLoop.record({ passed: true, improved: true });
      saveRepair();
    }
    state.consumedHandoff = handoff.requestId;
    apply({ type: 'CONSUME_HANDOFF', requestId: handoff.requestId, stageId: next.id, step: 'enter' }, ctx);
    if (next.kind === 'complete' && run.mode === 'coding' && production) {
      const runDir = state.controller?.runDir ?? deps.agentDir;
      const workspace = state.runtime?.workspace;
      if (workspace === undefined || deps.runtime === undefined) { blockHandoff('CODING_FINALIZE_PORTS_REQUIRED'); return; }
      try { bindCheckManifest(runDir, readCheckManifestDigest(deps.agentDir)); } catch (error) { blockHandoff(error instanceof Error ? error.message : 'CHECK_MANIFEST_CHANGED'); return; }
      const persisted = createProductionEvidence(deps.agentDir)(ctx, run, { root: canonicalRootPath(workspace.root) });
      const incompleteBinding = persisted.checks.filter((check) => !accessBindingComplete(check.accessBinding)).map((check) => check.id);
      if (incompleteBinding.length > 0) { blockHandoff(`CHECK_ACCESS_BINDING_INCOMPLETE:${incompleteBinding.join(',')}`); return; }
      const taskEvidenceRaw = (() => {
        try { return JSON.parse(readFileSync(path.join(runDir, 'task-evidence.json'), 'utf8')) as { tasks?: Record<string, { bindings?: Array<{ logicalDigest?: unknown; executionDigest?: unknown }>; bindingDetails?: RegressionBinding[] }> }; } catch { return undefined; }
      })();
      const definitions = readCheckDefinitions(deps.agentDir);
      for (const task of run.tasks) {
        const details = taskEvidenceRaw?.tasks?.[task.id]?.bindingDetails;
        const summaries = taskEvidenceRaw?.tasks?.[task.id]?.bindings;
        if (!Array.isArray(details) || details.length === 0 || !Array.isArray(summaries) || summaries.length !== details.length) {
          blockHandoff(`TASK_BINDING_DETAILS_MISSING:${task.id}`);
          return;
        }
        for (const [index, binding] of details.entries()) {
          if (summaries[index]?.logicalDigest !== binding.logicalRegressionDigest || summaries[index]?.executionDigest !== binding.executionIdentityDigest) {
            blockHandoff(`TASK_BINDING_SUMMARY_MISMATCH:${task.id}`);
            return;
          }
          if (!task.checkIds.includes(binding.checkId)) { blockHandoff(`TASK_BINDING_CHECK_NOT_IN_TASK:${task.id}:${binding.checkId}`); return; }
          const greenDefinition = definitions[binding.checkId];
          if (greenDefinition === undefined) { blockHandoff(`TASK_BINDING_CHECK_MISSING:${task.id}:${binding.checkId}`); return; }
          const verified = verifyRegressionBinding({ binding, root: canonicalRootPath(workspace.root), check: { ...greenDefinition, phase: 'green', expectedExitCodes: [0] }, executable: greenDefinition.argv[0] ?? 'unknown', envDigest: 'sdd-managed' });
          if (!verified.valid) { blockHandoff(`TASK_BINDING_INVALID:${task.id}:${verified.reasons.join(',')}`); return; }
        }
      }
      const allIntegrations = persisted.checks.filter((check) => check.phase === 'integration');
      const integrations = [...new Map(allIntegrations.map((check) => [check.checkId, check])).values()];
      const integration = allIntegrations.at(-1);
      const gates = evaluateGates({ ...persisted, run, tasks: run.tasks, taskEvidenceRequired: true, ...(state.runtime?.workspace === undefined ? {} : { accessExpectation: { workspaceRef: state.runtime.workspace.ref, ...(redWorkspaceRefs(runDir).length === 0 ? {} : { additionalWorkspaceRefs: redWorkspaceRefs(runDir) }), ownerRef: state.runtime.ownerRef } }), ...(integrations.length === 0 ? {} : { integrations }), ...(integration === undefined ? {} : { integration }), approvals: [...(persisted.approvals ?? []), ...state.approvals] } as GateContext);
      if (gates.G3.status !== 'pass' || gates.G4.status !== 'pass' || gates.G5.status !== 'pass') {
        blockHandoff(`CODING_COMPLETE_GATES:${gates.G3.gate}:${gates.G3.status}:${gates.G3.reasons.join(',')};${gates.G4.gate}:${gates.G4.status}:${gates.G4.reasons.join(',')};${gates.G5.gate}:${gates.G5.status}:${gates.G5.reasons.join(',')}`);
        return;
      }
      const viewed = await deps.runtime.inspectWorkspace({ ref: workspace.ref });
      const leftover = leftoverClaimReason(viewed.claims);
      if (leftover !== undefined) { blockHandoff(leftover); return; }
      const snapshot = JSON.parse(readFileSync(path.join(runDir, 'snapshot.json'), 'utf8')) as { ref?: unknown; digest?: unknown; baseOid?: unknown; headOid?: unknown; changedPaths?: unknown; workspaceDigest?: unknown };
      let currentWorkspaceDigest: string;
      try { currentWorkspaceDigest = captureGitBaseline(workspace.root).digest; } catch { currentWorkspaceDigest = ''; }
      if (snapshot.workspaceDigest !== currentWorkspaceDigest) { blockHandoff('SNAPSHOT_DRIFT: workspace changed after verification snapshot'); return; }
      const finalReview = JSON.parse(readFileSync(path.join(runDir, 'final-review.json'), 'utf8')) as { packageDigest?: unknown; packageRef?: unknown; workspaceDigest?: unknown };
      if (typeof finalReview.packageRef !== 'string' || typeof finalReview.packageDigest !== 'string' || typeof finalReview.workspaceDigest !== 'string') { blockHandoff('FINAL_REVIEW_BINDING_MISSING'); return; }
      const reviewPackageCheck = await verifyReviewPackage(finalReview.packageRef, finalReview.packageDigest);
      if (!reviewPackageCheck.valid) { blockHandoff(`FINAL_REVIEW_PACKAGE_INVALID:${reviewPackageCheck.reasons.join(',')}`); return; }
      let packageManifest: { runId?: unknown; baseOid?: unknown; headOid?: unknown; files?: Array<{ path?: unknown }>; snapshot?: { statusDigest?: unknown } };
      try {
        packageManifest = JSON.parse(readFileSync(path.join(finalReview.packageRef, 'manifest.json'), 'utf8')) as typeof packageManifest;
      } catch {
        blockHandoff('FINAL_REVIEW_PACKAGE_UNREADABLE');
        return;
      }
      const manifestPaths = (packageManifest.files ?? []).map((file) => String(file.path)).sort();
      const snapshotPaths = Array.isArray(snapshot.changedPaths) ? snapshot.changedPaths.map(String).sort() : [];
      if (packageManifest.runId !== run.id || packageManifest.baseOid !== snapshot.baseOid || packageManifest.headOid !== snapshot.headOid) {
        blockHandoff('FINAL_REVIEW_PACKAGE_BINDING_MISMATCH');
        return;
      }
      if (manifestPaths.join('\0') !== snapshotPaths.join('\0')) { blockHandoff('FINAL_REVIEW_PACKAGE_PATHS_MISMATCH'); return; }
      if (packageManifest.snapshot?.statusDigest !== createHash('sha256').update(snapshotPaths.join('\0')).digest('hex')) {
        blockHandoff('FINAL_REVIEW_PACKAGE_STATUS_MISMATCH');
        return;
      }
      if (finalReview.workspaceDigest !== snapshot.workspaceDigest) { blockHandoff('FINAL_REVIEW_WORKSPACE_DRIFT'); return; }
      const checks = readGateChecks(runDir);
      const snapshotDigest = String(snapshot.digest ?? '');
      const snapshotRef = String(snapshot.ref ?? '');
      const reviewDigest = createHash('sha256').update(JSON.stringify(finalReview)).digest('hex');
      const checksDigest = createHash('sha256').update(JSON.stringify(checks.map((check) => ({ id: check.id, checkId: check.checkId, phase: check.phase, exitCode: check.exitCode })))).digest('hex');
      const evidenceIds = [...new Set([...checks.map((check) => check.id), ...(typeof finalReview.packageDigest === 'string' ? [finalReview.packageDigest] : []), snapshotDigest])];
      const tasks = run.tasks;
      if (tasks.length === 0 || tasks.some((task) => task.status !== 'done')) { blockHandoff('CODING_TASKS_NOT_DONE'); return; }
      const packageDigest = createHash('sha256').update(JSON.stringify({ snapshotDigest, reviewDigest, checksDigest })).digest('hex');
      const finalReport = {
        runId: run.id,
        workspace: { ...workspace.ref, root: workspace.root, baseOid: String(snapshot.baseOid ?? ''), headOid: String(snapshot.headOid ?? '') },
        tasks: tasks.map((task) => task.id),
        checksDigest,
        reviewDigest,
        snapshot: { ref: snapshotRef, digest: snapshotDigest },
        changedPaths: Array.isArray(snapshot.changedPaths) ? snapshot.changedPaths.map(String) : [],
        retained: true,
      };
      atomicWriteFile(path.join(runDir, 'finalize-request.json'), `${JSON.stringify({ runId: run.id, report: finalReport, receiptDigest: packageDigest }, null, 2)}\n`);
      try {
        apply({ type: 'BEGIN_FINALIZE', evidenceIds, completionProof: { gates: { G3: 'pass', G4: 'pass', G5: 'pass' }, packageDigest, tasks } }, ctx);
      } catch (error) { blockHandoff(`FINALIZE_START_FAILED:${error instanceof Error ? error.message : String(error)}`); return; }
      let finalLease: { leaseId: string; token: string } | undefined;
      try {
        if (deps.gate !== undefined) {
          const grant = await deps.gate.tryAcquire({ ownerRef: state.runtime?.ownerRef ?? run.sessionId, requestId: randomUUID() });
          if (!grant.granted) {
            const reason = 'reason' in grant && typeof grant.reason === 'string' ? grant.reason : 'DENIED';
            throw Object.assign(new Error(`GATE_LEASE_${reason.toUpperCase()}`), { code: 'GATE_LEASE_BUSY' });
          }
          finalLease = { leaseId: grant.leaseId, token: grant.token };
        }
        const receipt = await finalizeManaged({
          runDir,
          report: finalReport,
          ports: {
            async retainWorkspace(inputRef) {
              const closed = await deps.runtime?.closeWorkspace({ operationId: `final-retain-${run.id}`, ref: inputRef });
              if (closed?.state !== 'closed' || closed.workspaceId !== inputRef.workspaceId || closed.generation !== inputRef.generation) return { state: 'unknown' as const };
              return { state: 'closed' as const };
            },
            async closeOwner() {
              const ownerRef = state.runtime?.ownerRef ?? 'unknown-session';
              const generation = state.runtime?.owner.generation;
              const closed = await deps.runtime?.closeOwner({ ownerRef, token: state.runtime?.owner.token ?? '' });
              if (closed?.state !== 'closed' || closed.ownerRef !== ownerRef || closed.generation !== generation) throw new Error('OWNER_CLOSE_UNCONFIRMED');
              return { state: 'closed' as const };
            },
          },
        });
        if (!receipt.retained || !receipt.ownerClosed) throw new Error('FINALIZE_UNCONFIRMED');
        apply({ type: 'FINALIZE_COMPLETE', receiptDigest: receipt.report.digest }, ctx);
        state.runtime = undefined;
        state.runtimeRestoreRequired = false;
        rmSync(path.join(runDir, 'runtime.json'), { force: true });
        render(ctx);
        pi.sendMessage({ customType: 'workflow-complete', content: `workflow completed at ${next.id}`, display: false }, { triggerTurn: true });
        return;
      } catch (error) {
        state.reconcileRequired = true;
        ctx.ui?.notify?.(`workflow finalize failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
        return;
      } finally {
        if (finalLease !== undefined && deps.gate !== undefined) {
          try { await deps.gate.release(finalLease); } catch { state.reconcileRequired = true; }
        }
      }
    }
    if (production && run.mode === 'writing' && (next.kind === 'verify' || next.kind === 'complete')) {
      const runDir = state.controller?.runDir ?? deps.agentDir;
      const approvedRecords = state.approvalStore?.list(run.id).filter((record) => record.status === 'approved') ?? [];
      const scopeRecord = approvedRecords.filter((record) => record.kind === 'scope').at(-1);
      const draftRecord = approvedRecords.filter((record) => record.kind === 'draft').at(-1);
      const validation = validatePlaybookEntry({
        playbook: state.playbook,
        goalDigest: createHash('sha256').update(run.goal).digest('hex'),
        ...(scopeRecord === undefined ? {} : { scopeDigest: scopeRecord.targetDigest }),
        ...(draftRecord === undefined ? {} : { specApprovalDigest: draftRecord.targetDigest }),
      });
      if (!validation.ok) { blockHandoff(`PLAYBOOK_ENTRY_BLOCKED:${validation.reasons.join(',')}`); return; }
    }
    if (next.kind === 'verify' && next.scope === 'integration' && run.mode !== 'coding') {
      try {
        const definitions = Object.values(readCheckDefinitions(deps.agentDir)).filter((definition) => definition.phase === 'integration');
        if (definitions.length === 0) {
          blockHandoff('CHECK_MANIFEST_MISSING');
          return;
        }
        const runDir = state.controller?.runDir ?? deps.agentDir;
        bindCheckManifest(runDir, readCheckManifestDigest(deps.agentDir));
        for (const definition of definitions) {
          const evidence = await executeHostCheck({ definition, root: ctx.cwd, runDir, gate: deps.plan?.gate ?? deps.gate, ownerRef: state.runtime?.ownerRef ?? state.sessionId ?? 'unknown-session', ...(state.scopeDigest === undefined ? {} : { authorizationRef: state.scopeDigest }), controllerGeneration: state.generation, ...(deliverableDigestFor(run.id) === undefined ? {} : { deliverableDigest: deliverableDigestFor(run.id) as string }) });
          if (!greenPassed(evidence, definition)) {
            blockHandoff(`CHECK_FAILED:${definition.id}`);
            return;
          }
        }
      } catch (error) {
        blockHandoff('CHECK_EXECUTION_UNKNOWN');
        return;
      }
      apply({ type: 'REQUEST_HANDOFF', requestId: `${handoff.requestId}:verify`, stageId: next.id, step: 'enter' }, ctx);
      await onAgentSettled(_event, ctx);
      return;
    }
    if (next.kind === 'complete' && run.mode !== 'coding') {
      const runDir = state.controller?.runDir ?? deps.agentDir;
      try { bindCheckManifest(runDir, readCheckManifestDigest(deps.agentDir)); } catch (error) {
        blockHandoff(error instanceof Error ? error.message : 'CHECK_MANIFEST_CHANGED');
        return;
      }
      const definitions = Object.values(readCheckDefinitions(deps.agentDir)).filter((definition) => definition.phase === 'integration');
      let checks = readGateChecks(runDir);
      const latest = (checkId: string) => [...checks].reverse().find((check) => check.checkId === checkId && check.phase === 'integration');
      if (run.mode === 'writing') {
        if (definitions.length === 0) {
          blockHandoff('CHECK_MANIFEST_MISSING');
          return;
        }
        for (const definition of definitions) {
          const candidate = latest(definition.id);
          const passing = candidate !== undefined && greenPassed({ cleanup: candidate.cleanup, timedOut: candidate.timedOut, signal: candidate.signal, exitCode: candidate.exitCode, stderr: '', report: candidate.report }, definition) && candidate.accessBinding?.releaseConfirmed === true && candidate.deliverableDigest === deliverableDigestFor(run.id);
          if (passing) continue;
          try {
            const evidence = await executeHostCheck({ definition, root: ctx.cwd, runDir, gate: deps.plan?.gate ?? deps.gate, ownerRef: state.runtime?.ownerRef ?? state.sessionId ?? 'unknown-session', ...(state.scopeDigest === undefined ? {} : { authorizationRef: state.scopeDigest }), controllerGeneration: state.generation, ...(deliverableDigestFor(run.id) === undefined ? {} : { deliverableDigest: deliverableDigestFor(run.id) as string }) });
            if (!greenPassed(evidence, definition)) {
              blockHandoff(`CHECK_FAILED:${definition.id}`);
              return;
            }
          } catch (error) {
            blockHandoff('CHECK_EXECUTION_UNKNOWN');
            return;
          }
        }
        checks = readGateChecks(runDir);
      } else {
        const failed = [...new Map(checks.filter((check) => check.phase === 'integration').map((check) => [check.checkId, check])).values()].find((check) => !((check.expectedExitCodes ?? [0]).includes(check.exitCode ?? -1) && check.cleanup === 'confirmed' && !check.timedOut && check.signal === null));
        if (failed !== undefined) {
          blockHandoff(`CHECK_FAILED:${failed.checkId}`);
          return;
        }
      }
      const deliverable = state.drafts?.list().filter((artifact) => artifact.id.startsWith(`${run.id}:`)).at(-1);
      const deliverableState = deliverable === undefined || state.drafts === undefined ? undefined : state.drafts.status(deliverable.id).state;
      if (deliverable === undefined || (deliverableState !== 'reviewed' && deliverableState !== 'approved')) {
        blockHandoff('DELIVERABLE_NOT_REVIEWED');
        return;
      }
      if (pendingReconcileFiles(runDir).length > 0 || state.reconcileRequired === true) { blockHandoff('RECONCILE_REQUIRED'); return; }
      const incompleteBinding = checks.filter((check) => check.phase === 'integration' && !accessBindingComplete(check.accessBinding)).map((check) => check.id);
      if (incompleteBinding.length > 0) { blockHandoff(`CHECK_ACCESS_BINDING_INCOMPLETE:${incompleteBinding.join(',')}`); return; }
      const packageDigest = createHash('sha256').update(JSON.stringify({ checks, deliverable: deliverable.digest })).digest('hex');
      apply({ type: 'COMPLETE', evidenceIds: [...checks.map((check) => check.id), deliverable.digest], completionProof: { gates: { G3: 'pass', G4: 'pass', G5: 'pass' }, packageDigest, tasks: run.tasks } }, ctx);
      pi.sendMessage({ customType: 'workflow-complete', content: `workflow completed at ${next.id}`, display: false }, { triggerTurn: true });
      return;
    }
    pi.sendMessage({ customType: 'workflow-handoff', content: `workflow advanced to ${next.id}`, display: false }, { triggerTurn: true });
  };
  pi.on('agent_settled', onAgentSettled);

  if (pi.events !== undefined) {
    pi.events.on('pi-annotate:review:v2:ready', (event: any) => {
      if (state.annotate === undefined) return undefined;
      const ack = state.annotate.ready(event);
      pi.events?.emit('pi-annotate:review:v2:ack', ack);
      return ack;
    });
    pi.events.on('pi-annotate:review:v2:decision', (event: any) => {
      if (state.annotate === undefined) return undefined;
      const record = state.approvalStore?.get(event.requestId);
      const dependencyDigests = record?.dependencyDigests ?? {};
      const currentDependencyDigests = Object.fromEntries(Object.keys(dependencyDigests).map((key) => [key, (state.approvals.find((approval) => approval.kind === key)?.targetDigest) ?? 'MISSING']));
      const action = event.action === 'exit' ? 'close' : event.action;
      const ack = state.annotate.decide({ ...event, action, currentDependencyDigests });
      pi.events?.emit('pi-annotate:review:v2:ack', ack);
      const accepted = ack.status === 'accepted';
      pi.events?.emit('pi-annotate:review:v2:decision-result', {
        protocolVersion: 2, requestId: event.requestId, generation: event.generation, accepted,
        ...(ack.reason === undefined ? {} : { reason: ack.reason }),
      });
      if (accepted && event.action === 'approve' && state.approvalStore !== undefined) {
        const record = state.approvalStore.get(event.requestId);
        if (record !== undefined && !state.approvals.some((approval) => approval.kind === record.kind && approval.targetDigest === record.targetDigest)) {
          state.approvals.push({ kind: record.kind as GateApproval['kind'], targetDigest: record.targetDigest });
        }
        if (record !== undefined && record.kind === 'draft' && state.drafts !== undefined) {
          const active = current();
          const artifact = active === undefined ? undefined : state.drafts.list().filter((entry) => entry.id.startsWith(`${active.id}:`) && entry.digest === record.targetDigest).at(-1);
          if (artifact !== undefined) {
            state.drafts.approve({ artifactId: artifact.id, artifactDigest: record.targetDigest, approver: state.sessionId ?? 'unknown-session' });
            persistDrafts();
          }
        }
      }
      return ack;
    });
    pi.events.on('pi-annotate:review:v2:close', (event: any) => {
      if (state.annotate === undefined) return undefined;
      return state.annotate.close(event.requestId);
    });
  }

  return { state };
}
