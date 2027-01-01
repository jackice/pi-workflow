import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Journal } from './journal.ts';
import { readCheckDefinitions, type CheckDefinition } from './check.ts';
import { runCheck, type CheckRunEvidence } from './check-runner.ts';
import { greenPassed, redAssertionObserved } from './check-report.ts';
import { captureGitBaseline, committedChangedPaths, validateScope, type GitBaseline } from './scope.ts';
import { parseReviewReport, type ReviewReport } from './review-schema.ts';
import { canonicalJson } from './digest.ts';
import type { Delivery, Target } from './schema.ts';
import { compileVariant, digestWorkflowDefinition, variantRequires, type ManagedDefinition, type Risk, type WorkflowStage } from './schema.ts';
import { captureFileState, diffWorkspaceBaseline, normalizeProjectPath, validateFormalWritePaths } from './workspace-baseline.ts';
import { validateDocumentDelivery, extractDocumentBody } from './document-validator.ts';
import { buildReportDeliveryReceipt, sha256Text, verifyFileDeliveryReceipt, type DeliveryReceipt } from './delivery-receipt.ts';
import { extractRequestedPaths } from './target.ts';
import { analyzeRevision, type RevisionImpact } from './revision.ts';

function checkReportPath(check: CheckDefinition): string | undefined {
  if (check.report === undefined) return undefined;
  const cwd = check.cwd.replace(/\\/gu, '/').replace(/^\.\//u, '');
  const report = check.report.path.replace(/\\/gu, '/').replace(/^\.\//u, '');
  return path.posix.normalize(path.posix.join(cwd === '.' ? '' : cwd, report)).replace(/^\.\//u, '');
}

export type RunStatus = 'ready' | 'running' | 'repairing' | 'blocked' | 'finalizing' | 'completed' | 'cancelled';
export type CursorStep = 'enter' | 'red' | 'green' | 'integration' | 'review' | 'complete' | 'await-approval';

export interface ArtifactRecord {
  readonly id: string;
  readonly type: string;
  readonly digest: string;
  readonly content: unknown;
  readonly stageId: string;
  readonly producer?: string;
  readonly runId?: string;
  readonly epoch?: number;
  readonly reusedFromEpoch?: number;
  readonly inputDigests?: Readonly<Record<string, string>>;
}

export interface CheckRecord {
  readonly id: string;
  readonly checkId: string;
  readonly phase: 'red' | 'green' | 'integration';
  readonly stageId: string;
  readonly evidence: CheckRunEvidence;
  readonly passed: boolean;
  readonly inputDigests?: Readonly<Record<string, string>>;
  readonly epoch?: number;
}

export interface ReviewRecord {
  readonly id: string;
  readonly stageId: string;
  readonly target: string;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly fresh: boolean;
  readonly packageDigest: string;
  readonly snapshotDigest?: string;
  readonly report: ReviewReport;
  readonly reviewerRole?: string;
  readonly reviewerDigest?: string;
  readonly epoch?: number;
}

export interface TaskAttemptReceipt {
  readonly taskId?: string;
  readonly stageId: string;
  readonly role: string;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly epoch: number;
  readonly agentDigest?: string;
  readonly state: 'succeeded';
  readonly phase?: 'red' | 'green';
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface ApprovalRecord {
  readonly stageId: string;
  readonly target: string;
  readonly digest: string;
  readonly approvedAt: number;
  readonly epoch?: number;
}

export interface RevisionRecord {
  readonly revision: number;
  readonly epoch: number;
  readonly previousRevision: number;
  readonly previousEpoch: number;
  readonly goal: string;
  readonly target: Target;
  readonly allowedPaths: readonly string[];
  requestedPaths?: readonly string[];
  readonly risk: Risk;
  readonly reason: string;
  readonly decision: RevisionImpact;
  readonly archivedSnapshot?: { readonly goal: string; readonly target: Target; readonly allowedPaths: readonly string[]; readonly requestedPaths: readonly string[]; readonly risk: Risk; readonly definitionDigest: string };
  readonly archivedArtifacts?: readonly ArtifactRecord[];
  readonly residualPaths?: readonly string[];
  readonly recordedAt: number;
}

export interface AcceptanceEvidenceRecord {
  readonly acceptanceId: string;
  readonly verificationMethod: 'plan-task' | 'inline-task-loop' | 'review' | 'plan-artifact' | 'requirements-approval';
  readonly checkIds: readonly string[];
  readonly evidenceRefs: readonly string[];
  readonly snapshotDigest: string;
  readonly verified: boolean;
  readonly verifiedAt: number;
  readonly taskIds?: readonly string[];
}

export interface TaskBinding {
  readonly taskId: string;
  readonly stageId: string;
  readonly checkDigests: Readonly<Record<string, string>>;
  readonly inputDigests: Readonly<Record<string, string>>;
  readonly manifestDigest: string;
  readonly role?: string;
  readonly attempt?: { readonly runId: string; readonly attemptId: string };
  readonly agentDigest?: string;
  readonly epoch?: number;
}

export interface TaskPlanItem {
  readonly id: string;
  readonly title: string;
  readonly brief: string;
  readonly dependencies: readonly string[];
  readonly ownedPaths: readonly string[];
  readonly acceptance: readonly string[];
  readonly checkIds: readonly string[];
}

export interface GoalSnapshot {
  readonly goal: string;
  readonly intent: string;
  readonly delivery: Delivery;
  readonly target: Target;
  readonly requestedPaths: readonly string[];
  readonly source: 'explicit' | 'natural-language' | 'default';
  readonly reason: string;
  readonly risk: Risk;
  readonly scope: { readonly root: string; readonly allowedPaths: readonly string[] };
  readonly revision: number;
  readonly definitionDigest: string;
  readonly planDigest: string;
}

export interface G0Receipt {
  readonly version: 1;
  readonly receiptId: string;
  readonly workflowId: string;
  readonly definitionDigest: string;
  readonly goal: string;
  readonly risk: Risk;
  readonly target: Target;
  readonly requestedPaths: readonly string[];
  readonly allowedPaths: readonly string[];
  readonly root: string;
  readonly decision: 'approve';
  readonly source: 'interactive-user' | 'settings-preauthorized';
  readonly approvedAt: string;
  readonly planDigest: string;
  readonly roleDigests?: Readonly<Record<string, string>>;
}

export interface EffectChildOperation {
  readonly operationId: string;
  readonly kind: 'fanout-member' | 'fanout-verifier';
  readonly taskIndex?: number;
}

function parseRecoveredJson(value: string): unknown {
  try { return JSON.parse(value); } catch { /* fall through */ }
  const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/iu);
  if (fenced !== null) { try { return JSON.parse(fenced[1] ?? ''); } catch { /* ignore */ } }
  const start = value.indexOf('{');
  const end = value.lastIndexOf('}');
  if (start >= 0 && end > start) { try { return JSON.parse(value.slice(start, end + 1)); } catch { /* ignore */ } }
  return undefined;
}

interface FanoutCommit {
  readonly startedAt: number;
  readonly verifierStartedAt: number;
  readonly memberResults: readonly (AgentResult | undefined)[];
  readonly verifier: AgentResult;
  readonly artifact: unknown;
}

export interface ManagedRun {
  readonly version: 3;
  readonly id: string;
  readonly sessionId: string;
  readonly workflowId: string;
  readonly definitionDigest: string;
  readonly definition?: ManagedDefinition;
  goalSnapshot?: GoalSnapshot;
  readonly g0Receipt?: G0Receipt;
  variant: Risk;
  risk: Risk;
  strategy: 'readonly' | 'inline' | 'serial-sdd';
  readonly delivery: Delivery;
  roleDigests?: Readonly<Record<string, string>>;
  observedEvidence?: readonly string[];
  target: Target;
  goal: string;
  goalRevision?: number;
  root: string;
  readonly originRoot: string;
  worktree?: { readonly path: string; readonly baseOid: string };
  workspaceRef?: { readonly workspaceId: string; readonly generation: number };
  allowedPaths: readonly string[];
  requestedPaths?: readonly string[];
  stages: readonly WorkflowStage[];
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  base: GitBaseline;
  originBase?: GitBaseline;
  status: RunStatus;
  cursor: { stageId: string; step: CursorStep; round: number; taskIndex: number };
  artifacts: ArtifactRecord[];
  checkRecords: CheckRecord[];
  reviews: ReviewRecord[];
  rejectedReviewAttempts: { readonly runId: string; readonly attemptId: string }[];
  approvals: ApprovalRecord[];
  epoch?: number;
  revision?: number;
  revisions?: RevisionRecord[];
  taskBindings: TaskBinding[];
  taskReceipts?: TaskAttemptReceipt[];
  repairs: number;
  maxRepairs: number;
  delegations: number;
  maxDelegations: number;
  maxParallel: number;
  blockReason?: string;
  cancelReason?: string;
  taskPhase?: 'red-agent' | 'red-check' | 'green-agent' | 'green-check' | 'review';
  taskFailure?: { readonly reason: string; readonly taskIndex: number };
  inflight?: { readonly kind: 'agent' | 'review' | 'check' | 'fanout'; readonly operationId: string; readonly stageId: string; readonly taskId?: string; readonly startedAt: number; readonly childOperations?: readonly EffectChildOperation[] };
  pendingLease?: { readonly leaseId: string; readonly requestId: string; readonly state?: 'acquiring' | 'active' | 'cleanup_confirmed' };
  finalize?: { readonly snapshotDigest: string; readonly changedPaths: readonly string[]; readonly beganAt: number };
  approvalChallenge?: { readonly challengeId: string; readonly stageId: string; readonly target: string; readonly digest: string; readonly epoch: number; readonly createdAt: number };
  cancelIntent?: { readonly reason: string; readonly requestedAt: number; readonly operationId?: string };
  createdAt: number;
  updatedAt: number;
  stateVersion?: number;
  terminal?: { readonly snapshotDigest: string; readonly changedPaths: readonly string[]; readonly completedAt: number };
  acceptanceEvidence?: AcceptanceEvidenceRecord[];
  deliveryReceipt?: DeliveryReceipt;
  workspaceClosed?: {
    readonly operationId: string;
    readonly workspaceId: string;
    readonly generation: number;
    readonly disposition: 'retain' | 'remove_clean';
    readonly state: string;
    readonly closedAt: number;
  };
  admissionId?: string;
}

export interface ReviewerResult {
  readonly raw: unknown;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly fresh: boolean;
  readonly packageDigest?: string;
  readonly role?: string;
  readonly epoch?: number;
  readonly reviewerDigest?: string;
}

export interface ReviewerPort {
  readonly requiresReceiptFields?: boolean;
  review(input: {
    readonly run: ManagedRun;
    readonly stageId: string;
    readonly agent: string;
    readonly target: string;
    readonly packageDigest: string;
    readonly changedPaths: readonly string[];
    readonly inputs?: readonly { readonly id: string; readonly digest: string; readonly content: unknown }[];
    readonly operationId?: string;
    readonly authorizeOperation?: () => Promise<boolean>;
    readonly expectedAgentDigest?: string;
  }): Promise<ReviewerResult>;
}

export interface AgentResult {
  readonly content: unknown;
  readonly attempt?: { readonly runId: string; readonly attemptId: string };
  readonly role?: string;
  readonly epoch?: number;
  readonly agentDigest?: string;
  readonly state?: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';
}

export interface AgentPort {
  readonly requiresReceiptFields?: boolean;
  listRoles?(): Promise<readonly string[]>;
  listBindings?(): Promise<readonly { readonly agentId: string; readonly agentDigest: string; readonly resourceManifestDigest?: string }[]>;
  run(input: {
    readonly run: ManagedRun;
    readonly stageId: string;
    readonly agent: string;
    readonly task: string;
    readonly output: { readonly id: string; readonly type: string };
    readonly inputs: readonly unknown[];
    readonly access: 'read' | 'write';
    readonly operationId?: string;
    readonly authorizeOperation?: () => Promise<boolean>;
    readonly expectedAgentDigest?: string;
  }): Promise<AgentResult>;
}

export interface GateLeasePort {
  tryAcquire(input: { readonly ownerRef: string; readonly requestId: string }): Promise<{ readonly granted: boolean; readonly leaseId?: string; readonly token?: string; readonly reason?: string }>;
  release(input: { readonly leaseId: string; readonly token: string }): Promise<{ readonly released: boolean }>;
  recoverRelease(input: { readonly leaseId: string; readonly requestId: string }): Promise<{ readonly state?: string }>;
}

export interface WorkspaceClosePort {
  close(input: { readonly operationId: string; readonly ref: { readonly workspaceId: string; readonly generation: number }; readonly disposition: 'retain' | 'remove_clean' }): Promise<{ readonly workspaceId: string; readonly generation: number; readonly state: string }>;
}

const RUNTIME_TERMINAL_STATES = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

export interface OperationLookupPort {
  getByOperation(operationId: string, ownerRef?: string): Promise<{
    readonly state?: string;
    readonly reason?: string;
    readonly receipt?: { readonly members?: readonly { readonly index?: number; readonly ref: { readonly runId: string; readonly attemptId: string } }[] };
  }>;
  cancel?(ref: { readonly runId: string; readonly attemptId: string }, commandId: string): Promise<Record<string, unknown>>;
  wait?(ref: { readonly runId: string; readonly attemptId: string }): Promise<Record<string, unknown>>;
  confirmCleanup?(ref: { readonly runId: string; readonly attemptId: string }): Promise<Record<string, unknown>>;
}

export interface EngineDeps {
  readonly agentDir: string;
  readonly reviewer?: ReviewerPort;
  readonly agentPort?: AgentPort;
  readonly gateLease?: GateLeasePort;
  readonly workspaceClose?: WorkspaceClosePort;
  readonly operationLookup?: OperationLookupPort;
  readonly onRunChanged?: (run: ManagedRun) => void;
  readonly commitLockTimeoutMs?: number;
}

export interface EngineResult {
  readonly run: ManagedRun;
  readonly action: 'awaiting-submit' | 'awaiting-review' | 'awaiting-approval' | 'awaiting-delivery' | 'advanced' | 'completed' | 'cancelled' | 'blocked';
  readonly reason?: string;
  readonly prompt?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function legacyRunProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:state_missing';
  if (typeof value.id !== 'string' || typeof value.workflowId !== 'string') return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:identity_missing';
  if (value.version !== 3) return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:version_unsupported';
  if (!Array.isArray(value.stages) || value.stages.length === 0) return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:stages_missing';
  if (!isRecord(value.cursor) || typeof value.cursor.stageId !== 'string' || typeof value.cursor.step !== 'string') return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:cursor_missing';
  if (!Array.isArray(value.artifacts) || !Array.isArray(value.checkRecords) || !Array.isArray(value.reviews) || !Array.isArray(value.approvals) || !Array.isArray(value.taskBindings)) return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:ledger_missing';
  if (!isRecord(value.checks) || !isRecord(value.base)) return 'LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:baseline_missing';
  return undefined;
}

const RISK_ORDER: readonly Risk[] = ['simple', 'standard', 'complex'];

function riskRank(risk: Risk): number {
  return RISK_ORDER.indexOf(risk);
}

function riskFloorFromGoalText(goal: string): Risk {
  if (/(complex|architecture|migration|refactor across|architecture-wide|system-wide|multi-module|系统级|跨模块重构|迁移|并发|安全审计|公开\s*api|public\s*api)/iu.test(goal)) return 'complex';
  if (/(multiple files|integration|cross-module|多文件|集成|模块间)/iu.test(goal)) return 'standard';
  return 'simple';
}

function maxRiskValue(left: Risk, right: Risk): Risk {
  return riskRank(left) >= riskRank(right) ? left : right;
}

function parsePlanTasks(content: unknown, requireChecks = true): TaskPlanItem[] {
  if (!isRecord(content) || !Array.isArray(content.tasks) || content.tasks.length === 0) throw new Error('TASKS_MISSING');
  const tasks = content.tasks.map((item, index) => {
    if (!isRecord(item)) throw new Error(`TASK_INVALID:${index}`);
    const id = typeof item.id === 'string' && item.id.length > 0 ? item.id : '';
    const title = typeof item.title === 'string' && item.title.length > 0 ? item.title : '';
    const brief = typeof item.brief === 'string' && item.brief.length > 0 ? item.brief : '';
    if (!id || !title || !brief) throw new Error(`TASK_FIELDS_MISSING:${index}`);
    const strings = (value: unknown, field: string, required = true): string[] => {
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
        if (!required && value === undefined) return [];
        throw new Error(`TASK_FIELD_INVALID:${index}:${field}`);
      }
      return value as string[];
    };
    const acceptance = acceptanceIds(strings(item.acceptance, 'acceptance', false), `TASK_ACCEPTANCE_INVALID:${id}`, true);
    return {
      id, title, brief,
      dependencies: strings(item.dependencies, 'dependencies', false),
      ownedPaths: strings(item.ownedPaths, 'ownedPaths', false),
      acceptance,
      checkIds: strings(item.checkIds, 'checkIds', false),
    };
  });
  const seen = new Set<string>();
  tasks.forEach((task, index) => {
    if (seen.has(task.id)) throw new Error(`TASK_DUPLICATE_ID:${task.id}`);
    for (const dependency of task.dependencies) {
      if (!seen.has(dependency)) throw new Error(`TASK_DEPENDENCY_INVALID:${task.id}:${dependency}`);
    }
    seen.add(task.id);
    if (requireChecks && task.checkIds.length === 0) throw new Error(`TASK_CHECKS_MISSING:${task.id}`);
    acceptanceIds(task.acceptance, `TASK_ACCEPTANCE_INVALID:${task.id}`, true);
    void index;
  });
  return tasks;
}

function derivedOperationUuid(parent: string, suffix: string): string {
  const bytes = createHash('sha256').update(`pi-workflow:fanout:${parent}:${suffix}`).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function contentDigest(content: unknown): string {
  return createHash('sha256').update(canonicalJson(content)).digest('hex');
}

function acceptanceIds(value: unknown, where: string, allowEmpty = false): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)) {
    throw new Error(`${where}: acceptance ids must be non-empty strings`);
  }
  const ids = (value as string[]).map((entry) => entry.trim());
  if (!allowEmpty && ids.length === 0) throw new Error(`${where}: acceptance ids required`);
  if (new Set(ids).size !== ids.length) throw new Error(`${where}: duplicate acceptance id`);
  return ids;
}


export class WorkflowEngine {
  private readonly agentDir: string;
  private readonly reviewer: ReviewerPort | undefined;
  private readonly agentPort: AgentPort | undefined;
  private readonly gateLease: GateLeasePort | undefined;
  private readonly workspaceClose: WorkspaceClosePort | undefined;
  private readonly operationLookup: OperationLookupPort | undefined;
  private readonly onRunChanged: ((run: ManagedRun) => void) | undefined;
  private readonly commitLockTimeoutMs: number;
  private readonly conflictedRuns = new WeakSet<ManagedRun>();

  constructor(deps: EngineDeps) {
    this.agentDir = deps.agentDir;
    this.reviewer = deps.reviewer;
    this.agentPort = deps.agentPort;
    this.gateLease = deps.gateLease;
    this.workspaceClose = deps.workspaceClose;
    this.operationLookup = deps.operationLookup;
    this.onRunChanged = deps.onRunChanged;
    this.commitLockTimeoutMs = deps.commitLockTimeoutMs ?? 30000;
  }

  private runDir(runId: string): string { return path.join(this.agentDir, 'workflows', 'v3', 'runs', runId); }

  private persistedState(runId: string): ManagedRun | undefined {
    const dir = this.runDir(runId);
    const checkpointPath = path.join(dir, 'state.json');
    if (!existsSync(checkpointPath) && !existsSync(path.join(dir, 'events.jsonl'))) return undefined;
    if (existsSync(checkpointPath)) {
      try {
        const parsed = JSON.parse(readFileSync(checkpointPath, 'utf8')) as { v?: unknown; state?: unknown; stateHash?: unknown };
        if (parsed.v === 1 && 'state' in parsed && typeof parsed.stateHash === 'string') {
          const actual = createHash('sha256').update(canonicalJson(parsed.state)).digest('hex');
          if (actual === parsed.stateHash) return parsed.state as ManagedRun;
        }
      } catch { /* fall back to full journal validation */ }
    }
    return new Journal(dir).restore().state as ManagedRun | undefined;
  }

  private isPidAlive(pid: number): boolean {
    try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
  }

  private acquireRunCommitLock(runId: string): { release(): void } {
    const dir = this.runDir(runId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const lockPath = path.join(dir, 'commit.lock');
    const token = randomUUID();
    const tempPath = path.join(dir, `.commit.claim.${process.pid}.${token}.tmp`);
    writeFileSync(tempPath, JSON.stringify({ pid: process.pid, token, startedAt: Date.now() }), { mode: 0o600 });
    const deadline = Date.now() + this.commitLockTimeoutMs;
    try {
      for (;;) {
        try {
          // 通过硬链接原子发布带完整 owner 内容的锁，避免“空锁文件”初始化崩溃。
          linkSync(tempPath, lockPath);
          return {
            release: () => {
              try {
                const owner = JSON.parse(readFileSync(lockPath, 'utf8')) as { token?: string };
                if (owner.token === token) unlinkSync(lockPath);
              } catch { /* 只删除仍属于自己的锁 */ }
            },
          };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          let owner: { pid?: number; token?: string } | undefined;
          try { owner = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number; token?: string }; } catch { owner = undefined; }
          if (owner !== undefined && typeof owner.pid === 'number' && !this.isPidAlive(owner.pid)) {
            const ownerToken = typeof owner.token === 'string' ? owner.token : `pid-${owner.pid}`;
            const reapPath = path.join(dir, `.commit.reap.${ownerToken}`);
            let reaperOwned = false;
            let reaperProgress = false;
            try {
              const reaperTemp = path.join(dir, `.commit.reap.claim.${process.pid}.${token}.tmp`);
              writeFileSync(reaperTemp, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), { mode: 0o600 });
              try {
                linkSync(reaperTemp, reapPath);
                reaperOwned = true;
              } finally {
                try { unlinkSync(reaperTemp); } catch { /* best effort */ }
              }
            } catch (reapError) {
              if ((reapError as NodeJS.ErrnoException).code !== 'EEXIST') throw reapError;
              // 回收崩溃 reaper 残留；损坏或空文件在短暂宽限后清理。
              try {
                const reaper = JSON.parse(readFileSync(reapPath, 'utf8')) as { pid?: number };
                if (typeof reaper.pid === 'number' && !this.isPidAlive(reaper.pid)) {
                  try { unlinkSync(reapPath); reaperProgress = true; } catch { /* raced */ }
                }
              } catch {
                try {
                  const stat = statSync(reapPath);
                  if (Date.now() - stat.mtimeMs > 1000) { unlinkSync(reapPath); reaperProgress = true; }
                } catch { /* raced or still initializing */ }
              }
            }
            if (reaperOwned) {
              try {
                const current = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number; token?: string };
                if (current.pid === owner.pid && current.token === owner.token && !this.isPidAlive(current.pid)) {
                  try { unlinkSync(lockPath); } catch { /* lock may already be gone */ }
                }
              } catch { /* lock replaced or removed */ } finally {
                try { unlinkSync(reapPath); } catch { /* best effort */ }
              }
              continue;
            }
            if (reaperProgress) continue;
          }
          if (Date.now() >= deadline) throw new Error(`RUN_COMMIT_LOCK_TIMEOUT:${runId}`);
          // 活进程持有锁时立即返回 busy，不阻塞 Pi 主事件循环；调用方可重试或进入对账。
          throw new Error(`RUN_COMMIT_LOCK_TIMEOUT:${runId}`);
        }
      }
    } finally {
      try { unlinkSync(tempPath); } catch { /* temp claim already published or removed */ }
    }
  }

  private lockedPersistedState(runId: string): ManagedRun | undefined {
    const lock = this.acquireRunCommitLock(runId);
    try {
      return this.persistedState(runId);
    } finally {
      lock.release();
    }
  }

  private persist(run: ManagedRun, event: unknown): void {
    if (this.conflictedRuns.has(run)) throw new Error(`RUN_STATE_CONFLICT:${run.id}`);
    const lock = this.acquireRunCommitLock(run.id);
    try {
      const dir = this.runDir(run.id);
      const authoritative = this.persistedState(run.id);
      if (authoritative !== undefined && authoritative.id === run.id) {
        const persistedVersion = authoritative.stateVersion ?? 0;
        const localVersion = run.stateVersion ?? 0;
        if (persistedVersion !== localVersion) {
          this.conflictedRuns.add(run);
          throw new Error(`RUN_STATE_CONFLICT:${run.id}:expected=${localVersion}:persisted=${persistedVersion}`);
        }
      }
      const journal = new Journal(dir);
      run.stateVersion = (run.stateVersion ?? 0) + 1;
      run.updatedAt = Date.now();
      journal.append(event, run);
      journal.checkpoint(run, { durable: false });
      this.onRunChanged?.(run);
    } finally {
      lock.release();
    }
  }

  load(runId: string): ManagedRun | undefined {
    const dir = this.runDir(runId);
    if (!existsSync(path.join(dir, 'state.json')) && !existsSync(path.join(dir, 'events.jsonl'))) return undefined;
    const restored = new Journal(dir).restore();
    return restored.state as ManagedRun | undefined;
  }

  runIds(): string[] {
    const runsDir = path.join(this.agentDir, 'workflows', 'v3', 'runs');
    if (!existsSync(runsDir)) return [];
    return readdirSync(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  }

  latestRunId(sessionId?: string, activeOnly = false): string | undefined {
    let latest: { id: string; updatedAt: number } | undefined;
    for (const id of this.runIds()) {
      try {
        const run = this.load(id);
        if (run === undefined) continue;
        if (sessionId !== undefined && run.sessionId !== sessionId) continue;
        if (activeOnly && (run.status === 'completed' || run.status === 'cancelled' || run.status === 'blocked')) continue;
        if (latest === undefined || run.updatedAt > latest.updatedAt) latest = { id, updatedAt: run.updatedAt };
      } catch { /* corrupt/incomplete run directories stay isolated for explicit recovery */ }
    }
    return latest?.id;
  }

  private finishCancelAfterEffect(run: ManagedRun): void {
    const intent = run.cancelIntent;
    if (intent === undefined) return;
    if (run.pendingLease !== undefined) {
      run.status = 'blocked';
      run.blockReason = `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return;
    }
    if (run.workspaceRef !== undefined && (run.workspaceClosed === undefined || run.workspaceClosed.workspaceId !== run.workspaceRef.workspaceId || run.workspaceClosed.generation !== run.workspaceRef.generation)) {
      run.status = 'blocked';
      run.blockReason = `CANCEL_RECONCILE_REQUIRED:workspace:${run.workspaceRef.workspaceId}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return;
    }
    this.finalizeCancel(run, intent.reason);
  }

  private effectSubmissionGate(run: ManagedRun, operationId: string): () => Promise<boolean> {
    return async () => {
      try {
        const authoritative = this.lockedPersistedState(run.id);
        if (authoritative === undefined) return false;
        if (authoritative.cancelIntent !== undefined || authoritative.status === 'cancelled' || authoritative.status === 'blocked') return false;
        return authoritative.inflight?.operationId === operationId;
      } catch {
        return false;
      }
    };
  }

  private settleRevokedOperation(run: ManagedRun, effect: { kind: string; stageId: string }, operationId: string, error: unknown): void {
    let target = run;
    let authoritative: ManagedRun | undefined;
    try { authoritative = this.lockedPersistedState(run.id); } catch { authoritative = undefined; }
    if (authoritative !== undefined && authoritative.id === run.id) target = authoritative;
    if (target.inflight?.operationId === operationId) delete target.inflight;
    this.persist(target, { type: 'EFFECT_RECEIPT', runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: 'revoked', error: error instanceof Error ? error.message : String(error) });
    if (target.cancelIntent !== undefined) this.finishCancelAfterEffect(target);
    if (target !== run) {
      this.conflictedRuns.add(run);
      run.status = target.status;
      if (target.blockReason !== undefined) run.blockReason = target.blockReason;
      if (target.cancelReason !== undefined) run.cancelReason = target.cancelReason;
      if (target.cancelIntent !== undefined) run.cancelIntent = target.cancelIntent;
      if (target.stateVersion !== undefined) run.stateVersion = target.stateVersion;
      delete run.inflight;
    }
  }

  recordObservedEvidence(run: ManagedRun, refs: readonly string[]): void {
    if (refs.length === 0) return;
    const normalizedRefs: string[] = [];
    for (const raw of refs) {
      const ref = raw.trim();
      if (ref.length === 0) continue;
      if (/^https?:\/\//iu.test(ref)) {
        try { normalizedRefs.push(new URL(ref).href); } catch { /* ignore malformed */ }
        continue;
      }
      const pathRef = normalizeProjectPath(run.root, ref);
      if (pathRef === undefined) continue;
      const state = captureFileState(run.root, pathRef);
      if (!state.exists) continue;
      normalizedRefs.push(`file:${pathRef}:${state.sha256}`);
    }
    if (normalizedRefs.length === 0) return;
    const existing = new Set(run.observedEvidence ?? []);
    const added = normalizedRefs.filter((ref) => !existing.has(ref));
    if (added.length === 0) return;
    run.observedEvidence = [...(run.observedEvidence ?? []), ...added];
    this.persist(run, { type: 'EVIDENCE_OBSERVED', runId: run.id, refs: added });
  }

  private async withEffect<T>(run: ManagedRun, effect: { kind: 'agent' | 'review' | 'check' | 'fanout'; stageId: string; taskId?: string; operationId?: string; childOperations?: readonly EffectChildOperation[] }, action: (gate: () => Promise<boolean>) => Promise<T>, after?: (value: T) => void): Promise<T> {
    const operationId = effect.operationId ?? randomUUID();
    run.inflight = { kind: effect.kind, operationId, stageId: effect.stageId, ...(effect.taskId === undefined ? {} : { taskId: effect.taskId }), ...(effect.childOperations === undefined || effect.childOperations.length === 0 ? {} : { childOperations: effect.childOperations }), startedAt: Date.now() };
    this.persist(run, { type: 'EFFECT_INTENT', runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, ...(effect.childOperations === undefined ? {} : { childOperations: effect.childOperations }) });
    const submissionGate = this.effectSubmissionGate(run, operationId);
    let actionReturned = false;
    let settledCancel = false;
    const settleCancelled = (outcome: 'cancelled_late' | 'cancelled_error', error?: unknown): void => {
      delete run.inflight;
      this.persist(run, { type: 'EFFECT_RECEIPT', runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome, ...(error === undefined ? {} : { error: error instanceof Error ? error.message : String(error) }) });
      this.finishCancelAfterEffect(run);
    };
    try {
      const value = await action(submissionGate);
      actionReturned = true;
      let authoritative: ManagedRun | undefined;
      try {
        authoritative = this.lockedPersistedState(run.id);
      } catch (error) {
        this.conflictedRuns.add(run);
        settledCancel = true;
        throw new Error(`RUN_STATE_UNREADABLE:${run.id}:${error instanceof Error ? error.message : String(error)}`);
      }
      if (authoritative !== undefined && (authoritative.stateVersion ?? 0) !== (run.stateVersion ?? 0)) {
        this.conflictedRuns.add(run);
        run.status = authoritative.status;
        if (authoritative.blockReason !== undefined) run.blockReason = authoritative.blockReason;
        if (authoritative.cancelReason !== undefined) run.cancelReason = authoritative.cancelReason;
        if (authoritative.cancelIntent !== undefined) run.cancelIntent = authoritative.cancelIntent;
        if (authoritative.stateVersion !== undefined) run.stateVersion = authoritative.stateVersion;
        settledCancel = true;
        throw new Error(`RUN_STATE_CONFLICT:${run.id}`);
      }
      if (run.cancelIntent !== undefined) {
        settledCancel = true;
        settleCancelled('cancelled_late');
        throw new Error('CANCELLED_BY_USER');
      }
      if (after !== undefined) after(value);
      delete run.inflight;
      this.persist(run, { type: 'EFFECT_RECEIPT', runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: 'completed' });
      return value;
    } catch (error) {
      const code = error !== null && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : '';
      const message = error instanceof Error ? error.message : String(error);
      const revoked = code === 'OPERATION_CANCELLED' || message.includes('OPERATION_CANCELLED');
      if (settledCancel) {
        // 已处理取消/冲突/不可读，不再写状态。
      } else if (this.conflictedRuns.has(run) || message.startsWith('RUN_STATE_CONFLICT') || message.startsWith('RUN_STATE_UNREADABLE')) {
        this.conflictedRuns.add(run);
      } else if (revoked) {
        try {
          this.settleRevokedOperation(run, effect, operationId, error);
        } catch { /* authoritative state may have moved; caller re-reads/recovers */ }
      } else if (actionReturned) {
        delete run.inflight;
        try {
          this.persist(run, { type: 'EFFECT_RECEIPT', runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: 'failed', error: message });
        } catch { /* conflict is authoritative */ }
      } else {
        // 操作结果未知（超时/通信失败）：保留 inflight，等待 Runtime 对账，绝不直接清除或确认取消。
        try {
          this.persist(run, { type: 'EFFECT_RECEIPT', runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: 'unknown', error: message });
        } catch { /* conflict is authoritative */ }
      }
      throw error;
    }
  }

  create(input: {
    sessionId: string;
    goal: string;
    loaded: { id: string; definition: ManagedDefinition };
    risk: Risk;
    root: string;
    allowedPaths: readonly string[];
    target?: 'response' | 'project-file';
    maxRepairs?: number;
    worktree?: { readonly path: string; readonly baseOid: string };
    workspaceRef?: { readonly workspaceId: string; readonly generation: number };
    goalSnapshot?: GoalSnapshot;
    g0Receipt?: G0Receipt;
    roleDigests?: Readonly<Record<string, string>>;
    requestedPaths?: readonly string[];
    admissionId?: string;
  }): ManagedRun {
    if (input.goal.trim().length === 0) throw new Error('GOAL_REQUIRED');
    if (input.loaded.definition.execution !== 'managed') throw new Error('NOT_MANAGED_WORKFLOW');
    if (input.loaded.definition.delivery === 'code' && !input.allowedPaths.length) throw new Error('G0_SCOPE_REQUIRED');
    const compiled = compileVariant(input.loaded.definition, input.risk, input.target ?? 'response');
    const checks = readCheckDefinitions(this.agentDir);
    const redGreen = Object.values(checks).filter((check) => check.phase === 'red-green');
    if (input.loaded.definition.delivery === 'code' && compiled.stages.some((stage) => stage.kind === 'task-loop') && redGreen.length === 0) throw new Error('CHECK_MANIFEST_REQUIRED');
    const rawRequestedPaths = input.requestedPaths ?? (input.loaded.definition.delivery === 'document' ? extractRequestedPaths(input.goal) : []);
    const requestedPaths = [...new Set(rawRequestedPaths.map((candidate) => normalizeProjectPath(input.root, candidate) ?? candidate))];
    const target = input.target ?? 'response';
    const reportPaths = Object.values(checks).flatMap((check) => {
      const reportPath = checkReportPath(check);
      return reportPath === undefined ? [] : [reportPath];
    });
    let base = captureGitBaseline(input.root, {
      includeEntries: true,
      entryPaths: input.loaded.definition.access === 'read-only' || (input.loaded.definition.delivery === 'document' && target === 'response')
        ? ['**']
        : [...input.allowedPaths, ...requestedPaths],
      excludePaths: reportPaths,
    });
    let originBase: GitBaseline | undefined;
    if (input.loaded.definition.delivery === 'code' && base.kind === 'non-git') throw new Error('G0_GIT_REQUIRED');
    const first = compiled.stages[0];
    if (first === undefined) throw new Error('EMPTY_WORKFLOW');
    const runId = randomUUID();
    let root = input.root;
    let worktree: ManagedRun['worktree'];
    if (compiled.effectiveStrategy === 'serial-sdd') {
      if (base.head === null) throw new Error('G0_GIT_REQUIRED');
      if (input.worktree !== undefined) {
        root = input.worktree.path;
        worktree = input.worktree;
      } else {
        const wt = path.join(this.agentDir, 'workflows', 'v3', 'worktrees', runId);
        mkdirSync(path.dirname(wt), { recursive: true, mode: 0o700 });
        execFileSync('git', ['-C', input.root, 'worktree', 'add', '--detach', wt, base.head], { stdio: 'ignore' });
        root = wt;
        worktree = { path: wt, baseOid: base.head };
      }
      if (root !== input.root) {
        originBase = base;
        base = captureGitBaseline(root, {
          includeEntries: true,
          entryPaths: [...input.allowedPaths, ...requestedPaths],
          excludePaths: reportPaths,
        });
      }
    }
    const now = Date.now();
    const run: ManagedRun = {
      version: 3,
      id: runId,
      ...(input.admissionId === undefined ? {} : { admissionId: input.admissionId }),
      sessionId: input.sessionId,
      workflowId: input.loaded.id,
      definitionDigest: digestWorkflowDefinition(input.loaded.definition),
      definition: input.loaded.definition,
      ...(input.goalSnapshot === undefined ? {} : { goalSnapshot: input.goalSnapshot }),
      ...(input.g0Receipt === undefined ? {} : { g0Receipt: input.g0Receipt }),
      ...(input.roleDigests === undefined ? {} : { roleDigests: input.roleDigests }),
      variant: input.risk,
      risk: input.risk,
      strategy: compiled.effectiveStrategy,
      delivery: input.loaded.definition.delivery,
      target: input.target ?? 'response',
      goal: input.goal,
      goalRevision: 1,
      root,
      originRoot: input.root,
      ...(worktree === undefined ? {} : { worktree }),
      ...(input.workspaceRef === undefined ? {} : { workspaceRef: input.workspaceRef }),
      allowedPaths: [...input.allowedPaths],
      requestedPaths: [...requestedPaths],
      stages: compiled.stages,
      checks,
      base,
      ...(originBase === undefined ? {} : { originBase }),
      status: 'ready',
      cursor: { stageId: first.id, step: 'enter', round: 0, taskIndex: 0 },
      artifacts: [],
      checkRecords: [],
      reviews: [],
      rejectedReviewAttempts: [],
      approvals: [],
      epoch: 1,
      revision: 1,
      revisions: [],
      taskBindings: [],
      taskReceipts: [],
      repairs: 0,
      maxRepairs: Math.min(input.maxRepairs ?? compiled.variant.budget?.maxRepairRounds ?? 3, 10),
      delegations: 0,
      maxDelegations: Math.min(compiled.variant.budget?.maxDelegations ?? 32, 64),
      maxParallel: Math.min(compiled.variant.budget?.maxParallel ?? 4, 4),
      createdAt: now,
      updatedAt: now,
    };
    this.persist(run, { type: 'RUN_CREATED', runId: run.id, goal: run.goal, workflowId: run.workflowId, variant: run.variant, baseDigest: base.digest, strategy: run.strategy, target: run.target, ...(requestedPaths.length === 0 ? {} : { requestedPaths }), ...(run.goalSnapshot === undefined ? {} : { goalSnapshot: run.goalSnapshot }), ...(run.g0Receipt === undefined ? {} : { g0Receipt: run.g0Receipt }), ...(worktree === undefined ? {} : { worktree: worktree.path }) });
    return run;
  }

  private currentStage(run: ManagedRun): WorkflowStage {
    const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
    if (stage === undefined) throw new Error(`STAGE_NOT_FOUND:${run.cursor.stageId}`);
    return stage;
  }

  private nextStage(run: ManagedRun): void {
    const index = run.stages.findIndex((entry) => entry.id === run.cursor.stageId);
    const next = run.stages[index + 1];
    if (next === undefined) {
      run.cursor = { ...run.cursor, stageId: run.cursor.stageId, step: 'complete' };
      return;
    }
    run.cursor = { ...run.cursor, stageId: next.id, step: 'enter', taskIndex: 0 };
  }

  private checkOf(run: ManagedRun, phase: 'red-green' | 'green' | 'integration', checkIds?: readonly string[]): CheckDefinition[] {
    const all = Object.values(run.checks).filter((check) => checkIds === undefined || checkIds.includes(check.id));
    if (phase === 'red-green') return all.filter((check) => check.phase === 'red-green');
    if (phase === 'green') return all.filter((check) => check.phase === 'green' || check.phase === 'red-green');
    return all.filter((check) => check.phase === 'integration');
  }

  private reportPaths(run: ManagedRun): string[] {
    return Object.values(run.checks).flatMap((check) => {
      const reportPath = checkReportPath(check);
      return reportPath === undefined ? [] : [reportPath];
    });
  }

  private captureRunBaseline(run: ManagedRun): GitBaseline {
    return captureGitBaseline(run.root, {
      includeEntries: true,
      entryPaths: run.strategy === 'readonly' || (run.delivery === 'document' && run.target === 'response')
        ? ['**']
        : [...run.allowedPaths, ...(run.requestedPaths ?? [])],
      excludePaths: this.reportPaths(run),
    });
  }

  private changedPathsFrom(run: ManagedRun, after: GitBaseline): string[] {
    const reportFiles = this.reportPaths(run);
    const delta = run.base.entries !== undefined && after.entries !== undefined
      ? diffWorkspaceBaseline(run.base, after)
      : run.delivery === 'document' || run.base.kind === 'non-git' || after.kind === 'non-git'
        ? diffWorkspaceBaseline(run.base, after)
        : [...new Set([...run.base.changedPaths, ...after.changedPaths])];
    const committed = run.base.kind === 'git' && run.base.head !== null ? committedChangedPaths(run.root, run.base.head) : [];
    const statusDelta: string[] = [];
    if (run.base.kind === 'git' && after.kind === 'git') {
      const parse = (statusZ: string): Map<string, string> => {
        const map = new Map<string, string>();
        const records = statusZ.split('\0').filter((record) => record.length > 0);
        for (let index = 0; index < records.length; index += 1) {
          const record = records[index]!;
          const code = record.slice(0, 2);
          const target = record.slice(3);
          if (target.length > 0) map.set(target, code);
          if (code.includes('R') || code.includes('C')) index += 1;
        }
        return map;
      };
      const beforeStatus = parse(run.base.statusZ);
      const afterStatus = parse(after.statusZ);
      for (const [pathKey, code] of afterStatus) if (beforeStatus.get(pathKey) !== code) statusDelta.push(pathKey);
      for (const pathKey of beforeStatus.keys()) if (!afterStatus.has(pathKey)) statusDelta.push(pathKey);
    }
    return [...new Set([...delta, ...committed, ...statusDelta])].filter((entry) => !reportFiles.includes(entry)).sort();
  }

  private currentChangedPaths(run: ManagedRun): string[] {
    return this.changedPathsFrom(run, this.captureRunBaseline(run));
  }

  private runEpoch(run: ManagedRun): number {
    return (run as unknown as { epoch?: number }).epoch ?? 1;
  }

  private validateAgentResult(run: ManagedRun, role: string, result: AgentResult): void {
    if (result === null || typeof result !== 'object') throw new Error('AGENT_RECEIPT_INVALID');
    const rawAttempt = (result as unknown as { attempt?: unknown }).attempt;
    if (rawAttempt !== undefined && (rawAttempt === null || typeof rawAttempt !== 'object')) throw new Error('AGENT_RECEIPT_ATTEMPT_INVALID');
    if (this.agentPort?.requiresReceiptFields === true) {
      if (result.role === undefined || result.epoch === undefined || result.agentDigest === undefined || result.state === undefined || result.attempt === undefined) {
        throw new Error('AGENT_RECEIPT_FIELDS_MISSING');
      }
    }
    if (result.role !== undefined && result.role !== role) throw new Error(`AGENT_RECEIPT_ROLE_MISMATCH:expected=${role}:got=${result.role}`);
    if (result.epoch !== undefined && result.epoch !== this.runEpoch(run)) throw new Error(`AGENT_RECEIPT_EPOCH_MISMATCH:expected=${this.runEpoch(run)}:got=${result.epoch}`);
    if (result.agentDigest !== undefined && !/^[0-9a-f]{64}$/u.test(result.agentDigest)) throw new Error('AGENT_RECEIPT_DIGEST_INVALID');
    if (result.state !== undefined && result.state !== 'succeeded') throw new Error(`AGENT_STATE_NOT_SUCCEEDED:${result.state}`);
    if (result.attempt !== undefined && (typeof result.attempt.runId !== 'string' || result.attempt.runId.length === 0 || typeof result.attempt.attemptId !== 'string' || result.attempt.attemptId.length === 0)) {
      throw new Error('AGENT_RECEIPT_ATTEMPT_INVALID');
    }
  }

  private async invokeAgent(input: Parameters<AgentPort['run']>[0]): Promise<AgentResult> {
    if (this.agentPort === undefined) throw new Error('AGENT_PORT_UNAVAILABLE');
    if (input.run.delegations >= input.run.maxDelegations) throw new Error('DELEGATION_BUDGET_EXHAUSTED');
    input.run.delegations += 1;
    this.persist(input.run, { type: 'DELEGATION_CHARGED', runId: input.run.id, operationId: input.operationId, delegations: input.run.delegations });
    const expectedAgentDigest = input.expectedAgentDigest ?? input.run.roleDigests?.[input.agent];
    const result = await this.agentPort.run({ ...input, ...(expectedAgentDigest === undefined ? {} : { expectedAgentDigest }) });
    this.validateAgentResult(input.run, input.agent, result);
    return result;
  }

  private recordTaskReceipt(run: ManagedRun, stageId: string, role: string, result: AgentResult, startedAt: number, taskId?: string, phase?: 'red' | 'green'): void {
    if (result.attempt === undefined && result.role === undefined && result.agentDigest === undefined) return;
    if (result.attempt === undefined) return;
    const receipt: TaskAttemptReceipt = {
      ...(taskId === undefined ? {} : { taskId }),
      stageId,
      role: result.role ?? role,
      attempt: result.attempt,
      epoch: result.epoch ?? this.runEpoch(run),
      ...(result.agentDigest === undefined ? {} : { agentDigest: result.agentDigest }),
      state: 'succeeded',
      ...(phase === undefined ? {} : { phase }),
      startedAt,
      endedAt: Date.now(),
    };
    run.taskReceipts = [...(run.taskReceipts ?? []), receipt];
    this.persist(run, { type: 'TASK_RECEIPT', runId: run.id, stageId, taskId: taskId ?? null, role: receipt.role, attempt: receipt.attempt, epoch: receipt.epoch, state: receipt.state, ...(receipt.phase === undefined ? {} : { phase: receipt.phase }), ...(receipt.agentDigest === undefined ? {} : { agentDigest: receipt.agentDigest }) });
  }

  private fatalAgentReason(error: unknown): string | undefined {
    const message = error instanceof Error ? error.message : String(error);
    const code = error !== null && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : '';
    const combined = code.length > 0 ? `${code}:${message}` : message;
    if (/AGENT_RECEIPT_|AGENT_STATE_|NOT_FOUND|UNAVAILABLE|TIMEOUT|ATTEMPT_MISMATCH|INVALID_RESPONSE|INVALID_REQUEST|CONFLICT|ROLE_UNAVAILABLE|DELEGATION_BUDGET_EXHAUSTED/u.test(combined)) return `AGENT_FATAL:${combined}`;
    return undefined;
  }

  private isFatalReviewReason(reason: string): boolean {
    return reason.startsWith('REVIEW_RECEIPT_') || reason.startsWith('REVIEWER_') || reason === 'DELEGATION_BUDGET_EXHAUSTED';
  }

  private async runChecks(run: ManagedRun, phase: 'red' | 'green' | 'integration', stageId: string, checkIds?: readonly string[], options: { onPassed?: () => void; onFailed?: (reason: string) => void } = {}): Promise<{ ok: boolean; reason?: string }> {
    if (run.pendingLease !== undefined) return { ok: false, reason: 'GATE_LEASE_RELEASE_UNKNOWN' };
    const checks = phase === 'red'
      ? this.checkOf(run, 'red-green', checkIds)
      : phase === 'green'
        ? this.checkOf(run, 'green', checkIds)
        : this.checkOf(run, 'integration');
    if (checks.length === 0) return { ok: false, reason: `CHECK_MISSING:${phase}` };
    for (let index = 0; index < checks.length; index += 1) {
      const check = checks[index]!;
      if (phase === 'green' && check.phase === 'red-green') {
        const red = [...run.checkRecords].reverse().find((record) => record.phase === 'red' && record.stageId === stageId && record.checkId === check.id && record.passed && (record.epoch === undefined || record.epoch === this.runEpoch(run)));
        if (red === undefined) return { ok: false, reason: `RED_CHECK_MISSING:${check.id}` };
        if (red.inputDigests === undefined) return { ok: false, reason: `REGRESSION_BINDING_MISSING:${check.id}` };
        if (contentDigest(red.inputDigests) !== contentDigest(this.checkInputDigests(run, check))) {
          return { ok: false, reason: `REGRESSION_INPUT_CHANGED:${check.id}` };
        }
      }
      const checkInputDigests = this.checkInputDigests(run, check);
      const redInputDigests = phase === 'red' ? checkInputDigests : undefined;
      if (run.status === 'cancelled' || run.cancelIntent !== undefined) return { ok: false, reason: 'RUN_CANCELLED' };
      let leaseId: string | undefined;
      let leaseToken: string | undefined;
      let cleanupConfirmed = true;
      if (this.gateLease !== undefined) {
        const rawRequestId = `${run.id}_${stageId}_${phase}_${check.id}_${run.checkRecords.length + 1}`;
        const cleaned = rawRequestId.replace(/[^A-Za-z0-9._-]/gu, '_');
        const requestId = cleaned.slice(0, 128);
        run.pendingLease = { leaseId: `pending:${requestId}`, requestId, state: 'acquiring' };
        this.persist(run, { type: 'CHECK_LEASE_REQUESTED', runId: run.id, stageId, checkId: check.id, requestId });
        let grant: { readonly granted: boolean; readonly leaseId?: string; readonly token?: string; readonly reason?: string };
        try {
          grant = await this.gateLease.tryAcquire({ ownerRef: run.id, requestId });
        } catch (error) {
          return { ok: false, reason: `GATE_LEASE_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` };
        }
        if (!grant.granted || grant.leaseId === undefined || grant.token === undefined) {
          delete run.pendingLease;
          this.persist(run, { type: 'CHECK_LEASE_NOT_GRANTED', runId: run.id, stageId, checkId: check.id, requestId });
          return { ok: false, reason: `GATE_LEASE_BUSY:${grant.reason ?? 'busy'}` };
        }
        leaseId = grant.leaseId;
        leaseToken = grant.token;
        const releaseUnusedGrant = async (): Promise<string | undefined> => {
          try {
            const released = await this.gateLease!.release({ leaseId: leaseId!, token: leaseToken! });
            if (!released.released) return 'GATE_LEASE_RELEASE_UNKNOWN:release_false';
            return undefined;
          } catch (error) {
            return `GATE_LEASE_RELEASE_UNKNOWN:${error instanceof Error ? error.message : String(error)}`;
          }
        };
        // 授权返回后再次验证取消/权威状态，取消后绝不启动新检查。
        let authoritative: ManagedRun | undefined;
        try { authoritative = this.lockedPersistedState(run.id); } catch (error) { authoritative = undefined; }
        const cancelledNow = (run.status as string) === 'cancelled' || run.cancelIntent !== undefined || authoritative?.cancelIntent !== undefined || authoritative?.status === 'cancelled';
        const staleNow = authoritative !== undefined && (authoritative.stateVersion ?? 0) !== (run.stateVersion ?? 0);
        if (cancelledNow || staleNow) {
          const releaseError = await releaseUnusedGrant();
          if (releaseError !== undefined) {
            run.pendingLease = { leaseId, requestId, state: 'active' };
            this.persist(run, { type: 'CHECK_LEASE_RELEASE_UNKNOWN', runId: run.id, stageId, checkId: check.id, reason: releaseError });
            return { ok: false, reason: releaseError };
          }
          if (cancelledNow && authoritative?.cancelIntent !== undefined) {
            run.cancelIntent = authoritative.cancelIntent;
          }
          delete run.pendingLease;
          if (cancelledNow) {
            this.finishCancelAfterEffect(run);
            return { ok: false, reason: 'RUN_CANCELLED' };
          }
          return { ok: false, reason: 'RUN_STATE_CONFLICT' };
        }
        run.pendingLease = { leaseId, requestId, state: 'active' };
        this.persist(run, { type: 'CHECK_LEASE_ACQUIRED', runId: run.id, stageId, checkId: check.id, requestId });
      }
      let passed = false;
      let record: CheckRecord | undefined;
      try {
        await this.withEffect(run, { kind: 'check', stageId, ...(check.id === undefined ? {} : { taskId: check.id }) }, () => runCheck({ definition: check, root: run.root }), (evidence) => {
          cleanupConfirmed = evidence.cleanup === 'confirmed';
          passed = cleanupConfirmed && (phase === 'red' ? redAssertionObserved(evidence, check) : greenPassed(evidence, check));
          record = { id: randomUUID(), checkId: check.id, phase, stageId, evidence, passed, inputDigests: redInputDigests ?? checkInputDigests, epoch: this.runEpoch(run) };
          run.checkRecords.push(record);
          this.persist(run, { type: 'CHECK_RECORDED', runId: run.id, checkId: check.id, phase, evidenceId: record.id, exitCode: evidence.exitCode, cleanup: evidence.cleanup, timedOut: evidence.timedOut, passed });
          if (passed) { if (index === checks.length - 1) options.onPassed?.(); }
          else options.onFailed?.(phase === 'red' ? 'RED_ASSERTION_NOT_OBSERVED' : `GREEN_NOT_PASSED:${check.id}`);
        });
      } catch (error) {
        if (leaseId !== undefined && leaseToken !== undefined && this.gateLease !== undefined) {
          if (run.inflight !== undefined) {
            // 执行结果未知/仍在进行：保留 lease 与 inflight，等待对账。
            return { ok: false, reason: `CHECK_EXECUTION_UNKNOWN:${error instanceof Error ? error.message : String(error)}` };
          }
          try {
            const released = await this.gateLease.release({ leaseId, token: leaseToken });
            if (released.released) {
              delete run.pendingLease;
              this.persist(run, { type: 'CHECK_LEASE_RELEASED', runId: run.id, stageId, checkId: check.id });
            } else {
              if (run.pendingLease !== undefined) this.persist(run, { type: 'CHECK_LEASE_RELEASE_UNKNOWN', runId: run.id, stageId, checkId: check.id, reason: 'release_false' });
              return { ok: false, reason: 'GATE_LEASE_RELEASE_UNKNOWN' };
            }
          } catch {
            if (run.pendingLease !== undefined) this.persist(run, { type: 'CHECK_LEASE_RELEASE_UNKNOWN', runId: run.id, stageId, checkId: check.id, reason: 'release_threw' });
            return { ok: false, reason: 'GATE_LEASE_RELEASE_UNKNOWN' };
          }
        }
        return { ok: false, reason: `CHECK_EXECUTION_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
      if (leaseId !== undefined && leaseToken !== undefined && this.gateLease !== undefined) {
        if (!cleanupConfirmed) {
          return { ok: false, reason: `CHECK_CLEANUP_UNKNOWN:${check.id}` };
        }
        if (run.pendingLease?.leaseId === leaseId) {
          run.pendingLease = { leaseId, requestId: run.pendingLease.requestId, state: 'cleanup_confirmed' };
          this.persist(run, { type: 'CHECK_LEASE_CLEANUP_CONFIRMED', runId: run.id, stageId, checkId: check.id, leaseId });
        }
        try {
          const released = await this.gateLease.release({ leaseId, token: leaseToken });
          if (!released.released) {
            if (run.pendingLease !== undefined) this.persist(run, { type: 'CHECK_LEASE_RELEASE_UNKNOWN', runId: run.id, stageId, checkId: check.id, reason: 'release_false' });
            return { ok: false, reason: 'GATE_LEASE_RELEASE_UNKNOWN' };
          }
          delete run.pendingLease;
          this.persist(run, { type: 'CHECK_LEASE_RELEASED', runId: run.id, stageId, checkId: check.id });
        } catch (error) {
          if (run.pendingLease !== undefined) this.persist(run, { type: 'CHECK_LEASE_RELEASE_UNKNOWN', runId: run.id, stageId, checkId: check.id, reason: error instanceof Error ? error.message : String(error) });
          return { ok: false, reason: 'GATE_LEASE_RELEASE_UNKNOWN' };
        }
      }
      if (!passed) return { ok: false, reason: phase === 'red' ? 'RED_ASSERTION_NOT_OBSERVED' : `GREEN_NOT_PASSED:${check.id}` };
    }
    return { ok: true };
  }

  private async runReview(run: ManagedRun, stageId: string, target: string, agent: string, options: { changeset?: boolean; taskId?: string; inputs?: readonly string[]; onAccepted?: (record: ReviewRecord) => void } = {}): Promise<{ ok: boolean; reason?: string; failed?: boolean }> {
    if (this.reviewer === undefined) return { ok: false, reason: 'REVIEWER_UNAVAILABLE' };
    if (run.delegations >= run.maxDelegations) return { ok: false, reason: 'DELEGATION_BUDGET_EXHAUSTED' };
    run.delegations += 1;
    const after = this.captureRunBaseline(run);
    const changedPaths = this.changedPathsFrom(run, after);
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok) return { ok: false, reason: `SCOPE_VIOLATION:${scope.outOfScope.join(',')}` };
    const targetArtifact = this.findArtifact(run, target);
    const inputArtifacts = (options.inputs ?? [])
      .map((id) => this.findArtifact(run, id))
      .filter((artifact): artifact is ArtifactRecord => artifact !== undefined)
      .map((artifact) => ({ id: artifact.id, digest: artifact.digest, content: artifact.content }));
    const reviewTargetKind = options.changeset === true ? 'changeset' : (targetArtifact === undefined ? 'external' : targetArtifact.type);
    const effectiveTarget = options.taskId === undefined ? target : `${target}@${options.taskId}`;
    const packageDigest = this.reviewPackageDigest(run, stageId, effectiveTarget, after);
    const reviewKind = reviewTargetKind === 'document' || run.delivery === 'document' ? 'document' : 'code';
    let outcome: { ok: boolean; reason?: string; failed?: boolean } = { ok: false, reason: 'REVIEW_NOT_COMPLETED' };
    const operationId = randomUUID();
    try {
      const expectedReviewerDigest = run.roleDigests?.[agent];
      await this.withEffect(run, { kind: 'review', stageId, operationId }, (gate) => this.reviewer!.review({ run, stageId, agent, target: effectiveTarget, packageDigest, changedPaths, ...(inputArtifacts.length === 0 ? {} : { inputs: inputArtifacts }), operationId, authorizeOperation: gate, ...(expectedReviewerDigest === undefined ? {} : { expectedAgentDigest: expectedReviewerDigest }) }), (result) => {
        if (this.reviewer?.requiresReceiptFields === true && (result.role === undefined || result.epoch === undefined || result.reviewerDigest === undefined)) {
          outcome = { ok: false, reason: 'REVIEW_RECEIPT_FIELDS_MISSING' };
          return;
        }
        if (typeof result.attempt?.runId !== 'string' || result.attempt.runId.length === 0 || typeof result.attempt?.attemptId !== 'string' || result.attempt.attemptId.length === 0) {
          outcome = { ok: false, reason: 'REVIEW_RECEIPT_ATTEMPT_INVALID' };
          return;
        }
        if (result.role !== undefined && result.role !== agent) {
          outcome = { ok: false, reason: `REVIEW_RECEIPT_ROLE_MISMATCH:expected=${agent}:got=${result.role}` };
          return;
        }
        if (result.epoch !== undefined && result.epoch !== this.runEpoch(run)) {
          outcome = { ok: false, reason: `REVIEW_RECEIPT_EPOCH_MISMATCH:expected=${this.runEpoch(run)}:got=${result.epoch}` };
          return;
        }
        if (result.reviewerDigest !== undefined && !/^[0-9a-f]{64}$/u.test(result.reviewerDigest)) {
          outcome = { ok: false, reason: 'REVIEW_RECEIPT_DIGEST_INVALID' };
          return;
        }
        let report: ReviewReport;
        try {
          report = parseReviewReport(result.raw, { kind: reviewKind === 'document' ? 'document' : 'code' });
        } catch (error) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, `REVIEW_SCHEMA_INVALID:${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        const attemptUsed = run.reviews.some((entry) => entry.attempt.runId === result.attempt.runId && entry.attempt.attemptId === result.attempt.attemptId)
          || run.rejectedReviewAttempts.some((entry) => entry.runId === result.attempt.runId && entry.attemptId === result.attempt.attemptId);
        if (attemptUsed) { outcome = this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_ATTEMPT_REUSED'); return; }
        if (report.reviewedPackageDigest !== packageDigest) { outcome = this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_PACKAGE_DIGEST_MISMATCH'); return; }
        const priorSameTarget = [...run.reviews].reverse().find((entry) => entry.target === effectiveTarget && entry.stageId !== stageId);
        const snapshotDigest = this.reviewSnapshotDigest(run, effectiveTarget, after);
        if (priorSameTarget !== undefined && (priorSameTarget.snapshotDigest ?? priorSameTarget.packageDigest) !== snapshotDigest) { outcome = this.recordRejectedReview(run, stageId, result.attempt, 'DUAL_PASS_SNAPSHOT_MISMATCH'); return; }
        if (!this.reviewCoverageValid(report, effectiveTarget, targetArtifact, changedPaths)) { outcome = this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_COVERAGE_MISSING'); return; }
        const afterReview = this.captureRunBaseline(run);
        if (afterReview.digest !== after.digest) { outcome = this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_SNAPSHOT_DRIFT'); return; }
        if (!result.fresh) { outcome = this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_NOT_FRESH'); return; }
        const record: ReviewRecord = {
          id: randomUUID(), stageId, target: effectiveTarget, attempt: result.attempt, fresh: result.fresh, packageDigest, snapshotDigest, report,
          ...(result.role === undefined ? {} : { reviewerRole: result.role }),
          ...(result.reviewerDigest === undefined ? {} : { reviewerDigest: result.reviewerDigest }),
          epoch: result.epoch ?? this.runEpoch(run),
        };
        run.reviews.push(record);
        run.updatedAt = Date.now();
        this.persist(run, {
          type: 'REVIEW_RECORDED', runId: run.id, stageId, reviewId: record.id, verdict: report.verdict, attempt: result.attempt,
          fresh: result.fresh, packageDigest,
          ...(record.reviewerRole === undefined ? {} : { reviewerRole: record.reviewerRole }),
          ...(record.reviewerDigest === undefined ? {} : { reviewerDigest: record.reviewerDigest }),
          epoch: record.epoch ?? this.runEpoch(run),
        });
        const allowFailedReport = run.strategy === 'readonly' && run.delivery === 'report';
        if (report.verdict !== 'pass') {
          outcome = allowFailedReport ? { ok: true, failed: true } : { ok: false, reason: `REVIEW_${report.verdict.toUpperCase()}` };
          if (outcome.ok) options.onAccepted?.(record);
          return;
        }
        if (report.dimensions.spec === 'fail' || (reviewKind === 'code' && report.dimensions.quality !== 'pass') || (reviewKind === 'document' && report.dimensions.quality === 'fail')) { outcome = { ok: false, reason: 'REVIEW_DIMENSIONS_FAILED' }; return; }
        if (report.findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high')) { outcome = { ok: false, reason: 'REVIEW_HIGH_FINDING' }; return; }
        outcome = { ok: true };
        options.onAccepted?.(record);
      });
    } catch (error) {
      return { ok: false, reason: `REVIEWER_ERROR:${error instanceof Error ? error.message : String(error)}` };
    }
    return outcome;
  }

  private reviewContext(run: ManagedRun, after: GitBaseline): Record<string, unknown> {
    const spec = [...run.artifacts].reverse().find((entry) => entry.type === 'spec');
    const plan = [...run.artifacts].reverse().find((entry) => entry.type === 'plan');
    const requirements = [...run.artifacts].reverse().find((entry) => entry.type === 'requirements');
    const latestChecks = new Map<string, CheckRecord>();
    for (const record of run.checkRecords) latestChecks.set(`${record.stageId}:${record.checkId}:${record.phase}`, record);
    const checks = [...latestChecks.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, record]) => ({
      key,
      checkId: record.checkId,
      phase: record.phase,
      passed: record.passed,
      exitCode: record.evidence.exitCode,
      signal: record.evidence.signal,
      timedOut: record.evidence.timedOut,
      cleanup: record.evidence.cleanup,
      ...(record.inputDigests === undefined ? {} : { inputDigests: record.inputDigests }),
      ...(record.evidence.commandDigest === undefined ? {} : { commandDigest: record.evidence.commandDigest }),
      ...(record.evidence.report === undefined ? {} : {
        report: {
          stale: record.evidence.report.stale,
          parseError: record.evidence.report.parseError ?? null,
          cases: record.evidence.report.cases.map((entry) => ({ name: entry.name, status: entry.status })),
        },
      }),
    }));
    return {
      changedPaths: this.changedPathsFrom(run, after),
      allowedPaths: [...run.allowedPaths],
      acceptance: this.requiredAcceptance(run),
      ...(requirements === undefined ? {} : { requirements: { id: requirements.id, digest: requirements.digest, content: requirements.content } }),
      ...(spec === undefined ? {} : { spec: { id: spec.id, digest: spec.digest, content: spec.content } }),
      ...(plan === undefined ? {} : { plan: { id: plan.id, digest: plan.digest, content: plan.content } }),
      checks,
    };
  }

  private reviewSnapshotDigest(run: ManagedRun, target: string, after: GitBaseline): string {
    const baseTarget = target.split('@')[0] ?? target;
    const targetArtifact = this.findArtifact(run, baseTarget);
    return contentDigest({
      snapshot: after.digest,
      targetRef: target,
      ...(targetArtifact === undefined ? {} : { target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } }),
    });
  }

  private reviewPackageDigest(run: ManagedRun, stageId: string, target: string, after: GitBaseline): string {
    const baseTarget = target.split('@')[0] ?? target;
    const targetArtifact = this.findArtifact(run, baseTarget);
    const stage = run.stages.find((entry) => entry.id === stageId);
    const inputArtifacts = (stage?.kind === 'review' ? (stage.inputs ?? []) : [])
      .map((id) => this.findArtifact(run, id))
      .filter((artifact): artifact is ArtifactRecord => artifact !== undefined)
      .map((artifact) => ({ id: artifact.id, digest: artifact.digest, content: artifact.content }));
    return contentDigest({
      snapshot: after.digest,
      targetRef: target,
      ...(targetArtifact === undefined ? {} : { target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } }),
      ...(inputArtifacts.length === 0 ? {} : { inputs: inputArtifacts }),
      context: this.reviewContext(run, after),
    });
  }

  private reviewMatchesSnapshot(run: ManagedRun, review: ReviewRecord, after: GitBaseline): boolean {
    if (review.epoch !== undefined && review.epoch !== this.runEpoch(run)) return false;
    const expected = this.reviewPackageDigest(run, review.stageId, review.target, after);
    return review.packageDigest === expected;
  }

  private reviewCoverageValid(report: ReviewReport, target: string, targetArtifact: ArtifactRecord | undefined, changedPaths: readonly string[]): boolean {
    const covered = new Set(report.coverage);
    const baseTarget = target.split('@')[0] ?? target;
    if (changedPaths.some((entry) => !covered.has(entry))) return false;
    if (targetArtifact !== undefined && !covered.has(targetArtifact.id)) return false;
    if (targetArtifact === undefined && changedPaths.length === 0 && !covered.has(baseTarget)) return false;
    return report.coverage.length > 0;
  }

  private recordRejectedReview(run: ManagedRun, stageId: string, attempt: { runId: string; attemptId: string }, reason: string): { ok: boolean; reason: string } {
    run.rejectedReviewAttempts.push({ ...attempt });
    this.persist(run, { type: 'REVIEW_REJECTED', runId: run.id, stageId, attempt, reason });
    return { ok: false, reason };
  }

  private stageIndex(run: ManagedRun, stageId: string): number {
    return run.stages.findIndex((entry) => entry.id === stageId);
  }

  private invalidateFromStage(run: ManagedRun, stageId: string): void {
    const index = this.stageIndex(run, stageId);
    if (index < 0) return;
    const stageIndexById = new Map(run.stages.map((stage, position) => [stage.id, position]));
    run.artifacts = run.artifacts.filter((artifact) => (stageIndexById.get(artifact.stageId) ?? -1) < index);
    run.approvals = run.approvals.filter((approval) => (stageIndexById.get(approval.stageId) ?? -1) < index);
    run.reviews = run.reviews.filter((review) => (stageIndexById.get(review.stageId) ?? -1) < index);
  }

  private returnToStage(run: ManagedRun, stageId: string, reason: string): EngineResult {
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    this.invalidateFromStage(run, stageId);
    run.status = 'running';
    run.cursor = { ...run.cursor, stageId, step: 'enter', taskIndex: 0 };
    this.persist(run, { type: 'RETURN_STAGE', runId: run.id, stageId, reason });
    this.persist(run, { type: 'STEP', runId: run.id, stageId, step: 'enter' });
    return { run, action: 'awaiting-submit', reason, prompt: `return to ${stageId}: ${reason}` };
  }

  private handleReviewFailure(run: ManagedRun, stage: Extract<WorkflowStage, { kind: 'review' }>, target: string, reason: string): EngineResult {
    const targetArtifact = this.findArtifact(run, target);
    if (targetArtifact !== undefined) {
      const producer = run.stages.find((entry) => entry.id === targetArtifact.stageId);
      if (producer !== undefined && producer.kind !== 'complete' && producer.kind !== 'approval') {
        const latestReview = [...run.reviews].reverse().find((entry) => entry.stageId === stage.id);
        const evidenceInsufficient = /EVIDENCE_INSUFFICIENT/u.test(reason)
          || latestReview?.report.findings.some((finding) => /EVIDENCE_INSUFFICIENT/u.test(finding.message)) === true;
        if (evidenceInsufficient && targetArtifact.type === 'document' && producer.kind === 'agent' && (producer.inputs?.length ?? 0) > 0) {
          const upstream = (producer.inputs ?? [])
            .map((id) => this.findArtifact(run, id))
            .filter((artifact): artifact is ArtifactRecord => artifact !== undefined)
            .sort((left, right) => this.stageIndex(run, left.stageId) - this.stageIndex(run, right.stageId))[0];
          if (upstream !== undefined) {
            if (run.repairs >= run.maxRepairs) {
              const blockedReason = `REPAIR_LIMIT:EVIDENCE_INSUFFICIENT:${upstream.stageId}`;
              return this.block(run, blockedReason);
            }
            run.repairs += 1;
            this.persist(run, { type: 'EVIDENCE_INVALIDATED', runId: run.id, reason: 'EVIDENCE_INSUFFICIENT', stageId: upstream.stageId });
            return this.returnToStage(run, upstream.stageId, 'EVIDENCE_INSUFFICIENT');
          }
        }
        if (run.repairs >= run.maxRepairs) return this.block(run, `REPAIR_LIMIT:${reason}`);
        run.repairs += 1;
        return this.returnToStage(run, producer.id, reason);
      }
    }
    return this.repairOrBlock(run, reason);
  }

  private restoreTaskCursor(run: ManagedRun, taskLoopId: string, taskIndex: number, reason: string): void {
    run.status = 'repairing';
    delete run.taskPhase;
    delete run.taskFailure;
    run.cursor = { ...run.cursor, stageId: taskLoopId, step: 'red', taskIndex, round: run.cursor.round + 1 };
    this.persist(run, { type: 'EVIDENCE_INVALIDATED', runId: run.id, reason, taskIndex });
  }

  private repairOrBlock(run: ManagedRun, reason: string, step: 'red' | 'green' = 'green'): EngineResult {
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    if (this.conflictedRuns.has(run)) return { run, action: 'blocked', reason: 'RUN_STATE_CONFLICT' };
    if (run.cancelIntent !== undefined && run.status === 'blocked') return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    if (reason.includes('DELEGATION_BUDGET_EXHAUSTED')) return this.block(run, reason);
    run.repairs += 1;
    if (run.repairs > run.maxRepairs) {
      run.status = 'blocked';
      run.blockReason = `REPAIR_LIMIT:${reason}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    }
    const currentIndex = this.stageIndex(run, run.cursor.stageId);
    const taskLoop = run.stages.find((stage) => stage.kind === 'task-loop' && this.stageIndex(run, stage.id) <= currentIndex);
    if (taskLoop === undefined) {
      run.status = 'blocked';
      run.blockReason = `BLOCKED:${reason}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return { run, action: 'blocked', reason: run.blockReason };
    }
    run.status = 'repairing';
    delete run.taskPhase;
    delete run.taskFailure;
    run.cursor = { ...run.cursor, stageId: taskLoop.id, step, round: run.cursor.round + 1 };
    this.persist(run, { type: 'REPAIRING', runId: run.id, reason, step: run.cursor.step, round: run.cursor.round });
    return { run, action: 'awaiting-submit', ...(reason === undefined ? {} : { reason }), prompt: `repair required: ${reason}` };
  }

  private findArtifact(run: ManagedRun, id: string): ArtifactRecord | undefined {
    const epoch = this.runEpoch(run);
    return [...run.artifacts].reverse().find((entry) => entry.id === id && (entry.epoch === undefined || entry.epoch === epoch));
  }

  private validateArtifact(output: { readonly id: string; readonly type: string }, content: unknown, options: { reviewKind?: 'code' | 'document' } = {}, run?: ManagedRun): unknown {
    if (!isRecord(content)) throw new Error('INVALID_ARTIFACT:object required');
    if (output.type === 'requirements') {
      try { acceptanceIds(content.acceptance, 'INVALID_ARTIFACT:acceptance'); } catch { throw new Error('INVALID_ARTIFACT:acceptance required'); }
      if (typeof content.goal !== 'string' || content.goal.trim().length === 0) throw new Error('INVALID_ARTIFACT:goal required');
    } else if (output.type === 'spec') {
      if (typeof content.summary !== 'string' || typeof content.design !== 'string' || !Array.isArray(content.acceptance) || !Array.isArray(content.risks)) throw new Error('INVALID_ARTIFACT:spec shape');
      let specAcceptance: string[];
      try { specAcceptance = acceptanceIds(content.acceptance, 'INVALID_ARTIFACT:spec acceptance'); } catch { throw new Error('INVALID_ARTIFACT:spec acceptance required'); }
      const required = run === undefined ? [] : this.requiredAcceptance(run);
      if (required.length > 0) {
        const specSet = new Set(specAcceptance);
        const reqSet = new Set(required);
        for (const id of required) if (!specSet.has(id)) throw new Error(`INVALID_ARTIFACT:spec acceptance missing ${id}`);
        for (const id of specAcceptance) if (!reqSet.has(id)) throw new Error(`INVALID_ARTIFACT:spec acceptance unknown ${id}`);
      }
    } else if (output.type === 'plan') {
      return { ...content, tasks: parsePlanTasks(content, run?.delivery !== 'document') };
    } else if (output.type === 'report' || output.type === 'document') {
      if (typeof content.body !== 'string' || content.body.trim().length === 0 || !Array.isArray(content.coverage) || !Array.isArray(content.evidenceRefs)) throw new Error(`INVALID_ARTIFACT:${output.type} shape`);
      if (run?.workflowId === 'investigation' && output.type === 'report') {
        if (content.coverage.length === 0 || content.evidenceRefs.length === 0) throw new Error('INVALID_ARTIFACT:report EVIDENCE_MISSING: coverage and evidenceRefs required');
        const coverage = content.coverage as unknown[];
        const evidenceRefs = content.evidenceRefs as unknown[];
        if (coverage.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)) throw new Error('INVALID_ARTIFACT:report EVIDENCE_INVALID: coverage entries must be non-empty strings');
        for (const rawRef of evidenceRefs) {
          if (typeof rawRef !== 'string' || rawRef.trim().length === 0) throw new Error('INVALID_ARTIFACT:report EVIDENCE_REF_INVALID: empty evidence ref');
          const ref = rawRef.trim();
          if (/^https?:\/\//iu.test(ref)) {
            let parsed: URL;
            try { parsed = new URL(ref); } catch { throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_INVALID:${ref}`); }
            const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
            const reserved = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.invalid') || host.endsWith('.example') || host.endsWith('.test') || host === 'example.com' || host === 'example.org' || host === 'example.net';
            if (reserved || !host.includes('.')) throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_UNVERIFIED:${ref}`);
            const observed = new Set((run.observedEvidence ?? []).map((entry) => { try { return new URL(entry).href; } catch { return entry; } }));
            if (!observed.has(parsed.href)) throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_UNOBSERVED:${ref}`);
            continue;
          }
          let normalized = normalizeProjectPath(run.root, ref);
          if (normalized !== undefined && !existsSync(path.join(run.root, normalized))) {
            const lineSuffix = /^(.+?):\d+(?:[-,]\d+)?(?::\d+)?$/u.exec(ref);
            if (lineSuffix !== null) normalized = normalizeProjectPath(run.root, lineSuffix[1]!);
          }
          if (normalized === undefined) throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_INVALID:${ref}`);
          const state = captureFileState(run.root, normalized);
          if (!state.exists) throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_INVALID:${ref}`);
          const observed = new Set(run.observedEvidence ?? []);
          const withinAllowed = validateScope({ allowedPaths: run.allowedPaths, changedPaths: [normalized] }).ok;
          if (!observed.has(`file:${normalized}:${state.sha256}`) && !withinAllowed) throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_UNOBSERVED:${ref}`);
        }
      }
    } else if (output.type === 'review') {
      parseReviewReport(content, { kind: options.reviewKind ?? 'code' });
    } else if (output.type === 'findings') {
      if (!Array.isArray(content.findings) && !(Array.isArray(content.globalIds) && Array.isArray(content.members) && isRecord(content.verifier))) throw new Error('INVALID_ARTIFACT:findings shape');
    }
    return content;
  }

  private requiredAcceptance(run: ManagedRun): string[] {
    const req = [...run.artifacts].reverse().find((entry) => entry.type === 'requirements');
    if (req !== undefined && isRecord(req.content)) return acceptanceIds(req.content.acceptance, 'requirements');
    const spec = [...run.artifacts].reverse().find((entry) => entry.type === 'spec');
    if (spec !== undefined && isRecord(spec.content)) return acceptanceIds(spec.content.acceptance, 'spec acceptance');
    return [];
  }

  private latestConfirmedCheckRecord(run: ManagedRun, phase: CheckRecord['phase'], checkId: string, check?: CheckDefinition): CheckRecord | undefined {
    const record = [...run.checkRecords].reverse().find((entry) => entry.phase === phase && entry.checkId === checkId && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
    if (record === undefined || !record.passed) return undefined;
    if (record.evidence === undefined || record.evidence.cleanup !== 'confirmed') return undefined;
    if (phase === 'red' && check !== undefined) {
      if (record.inputDigests === undefined) return undefined;
      if (contentDigest(record.inputDigests) !== contentDigest(this.checkInputDigests(run, check))) return undefined;
    }
    return record;
  }

  private documentFinalCopy(run: ManagedRun): ArtifactRecord | undefined {
    const named = [...run.artifacts].reverse().find((entry) => entry.type === 'document' && entry.id === 'final-copy');
    return named ?? [...run.artifacts].reverse().find((entry) => entry.type === 'document');
  }

  private documentReviewed(run: ManagedRun, finalCopy: ArtifactRecord, after: GitBaseline): { readonly reviewedDigests: readonly string[]; readonly reviewedBySnapshot: boolean } {
    const reviewedDigests: string[] = [];
    let reviewedBySnapshot = false;
    const finalCopyIndex = this.stageIndex(run, finalCopy.stageId);
    for (const review of run.reviews) {
      if (!review.fresh || review.report.verdict !== 'pass') continue;
      const baseTarget = review.target.split('@')[0] ?? review.target;
      if (baseTarget === 'review-input' || baseTarget === 'changeset') {
        if (this.stageIndex(run, review.stageId) > finalCopyIndex && this.reviewMatchesSnapshot(run, review, after)) reviewedBySnapshot = true;
        continue;
      }
      const artifact = this.findArtifact(run, baseTarget);
      if (artifact !== undefined && artifact.type === 'document') reviewedDigests.push(artifact.digest);
    }
    return { reviewedDigests: [...new Set(reviewedDigests)], reviewedBySnapshot };
  }

  private validateDocumentStage(run: ManagedRun, requireReviewed: boolean): { readonly ok: true; readonly receipt: DeliveryReceipt; readonly contentDigest: string } | { readonly ok: false; readonly reason: string } {
    const finalCopy = this.documentFinalCopy(run);
    if (finalCopy === undefined) return { ok: false, reason: 'FINAL_COPY_MISSING' };
    const after = this.captureRunBaseline(run);
    let reviewedDigests: readonly string[] | undefined;
    if (requireReviewed) {
      const reviewed = this.documentReviewed(run, finalCopy, after);
      if (!reviewed.reviewedBySnapshot && !reviewed.reviewedDigests.includes(finalCopy.digest)) return { ok: false, reason: 'FINAL_COPY_UNREVIEWED' };
      reviewedDigests = [...new Set([...reviewed.reviewedDigests, ...(reviewed.reviewedBySnapshot ? [finalCopy.digest] : [])])];
    }
    const validation = validateDocumentDelivery({
      root: run.root,
      target: run.target,
      goal: run.goal,
      requestedPaths: run.requestedPaths ?? [],
      allowedPaths: run.allowedPaths,
      finalCopy: { digest: finalCopy.digest, content: finalCopy.content },
      ...(reviewedDigests === undefined ? {} : { reviewedDigests }),
      checkedIds: ['document-structure', 'utf8', 'readback'],
      runId: run.id,
      epoch: (run as unknown as { epoch?: number }).epoch ?? 1,
    });
    if (!validation.ok) return validation;
    return { ok: true, receipt: validation.receipt, contentDigest: validation.contentDigest };
  }

  private verifyRequirements(run: ManagedRun): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    if (run.definition === undefined) return { ok: true };
    const required = variantRequires(run.definition, run.risk);
    if (required.length === 0) return { ok: true };
    const epoch = this.runEpoch(run);
    const fresh = run.reviews.filter((entry) => entry.fresh && (entry.epoch === undefined || entry.epoch === epoch));
    const accepted = run.delivery === 'report' && run.workflowId === 'review'
      ? fresh
      : run.delivery === 'document'
        ? fresh.filter((entry) => entry.report.verdict === 'pass' && entry.report.dimensions.quality === 'pass')
        : fresh.filter((entry) => entry.report.verdict === 'pass' && entry.report.dimensions.spec === 'pass');
    const currentRecords = run.checkRecords.filter((record) => record.passed && (record.epoch === undefined || record.epoch === epoch) && record.evidence.cleanup === 'confirmed');
    for (const requirement of required) {
      if (requirement === 'independent-review') {
        if (accepted.length === 0) return { ok: false, reason: 'REQUIREMENT_EVIDENCE_MISSING:independent-review' };
      } else if (requirement === 'dual-pass-review') {
        const counts = new Map<string, number>();
        for (const review of accepted) counts.set(review.target, (counts.get(review.target) ?? 0) + 1);
        if (![...counts.values()].some((count) => count >= 2)) return { ok: false, reason: 'REQUIREMENT_EVIDENCE_MISSING:dual-pass-review' };
      } else if (requirement === 'regression') {
        const hasRed = currentRecords.some((record) => record.phase === 'red');
        const hasGreen = currentRecords.some((record) => record.phase === 'green');
        const hasIntegration = currentRecords.some((record) => record.phase === 'integration');
        const hasRegressionBinding = currentRecords.some((record) => record.phase === 'red' && run.checks[record.checkId]?.regression !== undefined);
        if (!hasRed || !hasGreen || !hasIntegration || !hasRegressionBinding) return { ok: false, reason: 'REQUIREMENT_EVIDENCE_MISSING:regression' };
      } else if (requirement === 'equivalence') {
        const hasGreen = currentRecords.some((record) => record.phase === 'green');
        const hasIntegration = currentRecords.some((record) => record.phase === 'integration');
        const hasPassingReport = currentRecords.some((record) => record.evidence.report !== undefined
          && !record.evidence.report.stale
          && record.evidence.report.cases.length > 0
          && record.evidence.report.cases.every((entry) => entry.status === 'passed' || entry.status === 'xfail'));
        if (!hasGreen || !hasIntegration || !hasPassingReport) return { ok: false, reason: 'REQUIREMENT_EVIDENCE_MISSING:equivalence' };
      } else if (requirement === 'benchmark') {
        const benchmarkChecks = Object.entries(run.checks).filter(([, check]) => check.purpose === 'benchmark');
        if (benchmarkChecks.length === 0) return { ok: false, reason: 'REQUIREMENT_EVIDENCE_MISSING:benchmark' };
        for (const [checkId, check] of benchmarkChecks) {
          const contract = check.benchmark;
          if (contract === undefined) return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:missing_contract` };
          const record = [...currentRecords].reverse().find((entry) => entry.checkId === checkId);
          if (record === undefined) return { ok: false, reason: `REQUIREMENT_EVIDENCE_MISSING:benchmark:${checkId}` };
          const report = record.evidence.report;
          if (report === undefined || report.stale) return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:report_missing_or_stale` };
          const value = report.metrics?.[contract.metric];
          if (value === undefined || !Number.isFinite(value)) return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:metric_missing:${contract.metric}` };
          const okValue = contract.direction === 'lower' ? value <= contract.threshold : value >= contract.threshold;
          if (!okValue) return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:threshold:${value}` };
        }
      }
    }
    return { ok: true };
  }

  private verifyAcceptanceEvidence(run: ManagedRun, snapshotDigest: string): { readonly ok: true; readonly records: AcceptanceEvidenceRecord[] } | { readonly ok: false; readonly reason: string } {
    const required = this.requiredAcceptance(run);
    if (required.length === 0) return { ok: true, records: [] };
    if (run.delivery === 'document') {
      const reviews = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === 'pass' && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
      if (reviews.length === 0) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${required[0]}` };
      const artifactRefs = run.artifacts.filter((entry) => ['research', 'outline', 'draft', 'final-copy', 'spec', 'plan'].includes(entry.id)).map((entry) => entry.id);
      const records: AcceptanceEvidenceRecord[] = required.map((acceptanceId) => ({
        acceptanceId,
        verificationMethod: 'review',
        checkIds: [],
        evidenceRefs: [...new Set([...reviews.map((entry) => entry.id), ...artifactRefs])],
        snapshotDigest,
        verified: true,
        verifiedAt: Date.now(),
      }));
      return { ok: true, records };
    }
    const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === 'plan');
    const planTasks = planArtifact === undefined ? undefined : parsePlanTasks(planArtifact.content);
    const taskLoop = run.stages.find((stage) => stage.kind === 'task-loop');
    const records: AcceptanceEvidenceRecord[] = [];
    for (const acceptanceId of required) {
      if (planTasks !== undefined) {
        const matching = planTasks.filter((task) => task.acceptance.includes(acceptanceId));
        if (matching.length === 0) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING:${acceptanceId}` };
        if (taskLoop === undefined) {
          const artifactRefs = run.artifacts.filter((entry) => entry.type === 'requirements' || entry.type === 'spec' || entry.type === 'plan').map((entry) => entry.id);
          records.push({ acceptanceId, verificationMethod: 'plan-artifact', checkIds: [], evidenceRefs: artifactRefs, snapshotDigest, verified: true, verifiedAt: Date.now(), taskIds: matching.map((task) => task.id) });
          continue;
        }
        const checkIds = new Set<string>();
        const evidenceRefs = new Set<string>();
        const taskIds: string[] = [];
        for (const task of matching) {
          taskIds.push(task.id);
          if (run.strategy === 'serial-sdd') {
            const binding = run.taskBindings.find((entry) => entry.taskId === task.id);
            if (binding === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_BINDING:${acceptanceId}:${task.id}` };
            if (binding.manifestDigest !== this.manifestDigest() || contentDigest(binding.checkDigests) !== contentDigest(this.taskCheckDigests(run, task)) || this.taskInputsChanged(binding, this.taskInputDigests(run, task))) {
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_STALE:${acceptanceId}:${task.id}` };
            }
            if (this.agentPort?.requiresReceiptFields === true && (binding.role === undefined || binding.attempt === undefined || binding.agentDigest === undefined || binding.epoch === undefined)) {
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_RECEIPT:${acceptanceId}:${task.id}` };
            }
          }
          if (task.checkIds.length === 0) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_CHECK:${acceptanceId}:${task.id}` };
          for (const checkId of task.checkIds) {
            const check = Object.values(run.checks).find((entry) => entry.id === checkId);
            if (check === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_CHECK:${acceptanceId}:${checkId}` };
            if (check.phase === 'red-green') {
              const red = this.latestConfirmedCheckRecord(run, 'red', checkId, check);
              if (red === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${checkId}:red` };
              evidenceRefs.add(red.id);
            }
            const greenPhase: CheckRecord['phase'] = check.phase === 'integration' ? 'integration' : 'green';
            const green = this.latestConfirmedCheckRecord(run, greenPhase, checkId, check);
            if (green === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${checkId}` };
            evidenceRefs.add(green.id);
            checkIds.add(checkId);
          }
          if (run.strategy === 'serial-sdd') {
            const passes = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === 'pass' && entry.target === `changeset@${task.id}` && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
            const requiredPasses = run.risk === 'complex' ? 2 : 1;
            if (passes.length < requiredPasses) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}:${task.id}` };
            const chosen = passes.slice(-requiredPasses);
            const snapshots = new Set(chosen.map((entry) => entry.snapshotDigest ?? entry.packageDigest));
            if (snapshots.size > 1) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_STALE:${acceptanceId}:${task.id}:review_snapshot` };
            for (const review of chosen) evidenceRefs.add(review.id);
          }
        }
        records.push({ acceptanceId, verificationMethod: 'plan-task', checkIds: [...checkIds].sort(), evidenceRefs: [...evidenceRefs], snapshotDigest, verified: true, verifiedAt: Date.now(), taskIds });
        continue;
      }
      const reviews = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === 'pass' && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
      if (taskLoop === undefined) {
        const acceptanceArtifacts = run.artifacts.filter((entry) => entry.type === 'requirements' || entry.type === 'spec');
        const artifactIds = new Set(acceptanceArtifacts.map((entry) => entry.id));
        const boundReviews = reviews.filter((entry) => artifactIds.has(entry.target.split('@')[0] ?? entry.target));
        if (boundReviews.length > 0) {
          records.push({ acceptanceId, verificationMethod: 'review', checkIds: [], evidenceRefs: boundReviews.map((entry) => entry.id), snapshotDigest, verified: true, verifiedAt: Date.now() });
          continue;
        }
        const approvals = run.approvals.filter((approval) => acceptanceArtifacts.some((artifact) => artifact.id === approval.target && artifact.digest === approval.digest));
        if (approvals.length === 0) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}` };
        records.push({ acceptanceId, verificationMethod: 'requirements-approval', checkIds: [], evidenceRefs: [...acceptanceArtifacts.map((entry) => entry.id), ...approvals.map((approval) => `approval:${approval.target}`)], snapshotDigest, verified: true, verifiedAt: Date.now() });
        continue;
      }
      const redGreenChecks = Object.values(run.checks).filter((check) => check.phase === 'red-green');
      const integrationChecks = Object.values(run.checks).filter((check) => check.phase === 'integration');
      if (redGreenChecks.length === 0 || integrationChecks.length === 0) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_CHECKS:${acceptanceId}` };
      const checkIds = new Set<string>();
      const evidenceRefs = new Set<string>();
      for (const check of Object.values(run.checks)) {
        if (check.phase === 'red-green') {
          const red = this.latestConfirmedCheckRecord(run, 'red', check.id, check);
          if (red === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}:red` };
          evidenceRefs.add(red.id);
          const green = this.latestConfirmedCheckRecord(run, 'green', check.id, check);
          if (green === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}` };
          evidenceRefs.add(green.id);
          checkIds.add(check.id);
        } else if (check.phase === 'green') {
          const green = this.latestConfirmedCheckRecord(run, 'green', check.id, check);
          if (green === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}` };
          evidenceRefs.add(green.id);
          checkIds.add(check.id);
        } else if (check.phase === 'integration') {
          const integration = this.latestConfirmedCheckRecord(run, 'integration', check.id, check);
          if (integration === undefined) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}` };
          evidenceRefs.add(integration.id);
          checkIds.add(check.id);
        }
      }
      if (reviews.length === 0) return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}` };
      for (const review of reviews) evidenceRefs.add(review.id);
      records.push({ acceptanceId, verificationMethod: 'inline-task-loop', checkIds: [...checkIds].sort(), evidenceRefs: [...evidenceRefs], snapshotDigest, verified: true, verifiedAt: Date.now() });
    }
    return { ok: true, records };
  }

  private storeArtifact(run: ManagedRun, stageId: string, output: { readonly id: string; readonly type: string }, content: unknown, options: { reviewKind?: 'code' | 'document' } = {}): void {
    const validated = this.validateArtifact(output, content, options, run);
    if (output.type === 'plan') {
      const required = this.requiredAcceptance(run);
      if (required.length > 0) {
        const tasks = parsePlanTasks(validated, run.delivery !== 'document');
        const covered = new Set(tasks.flatMap((task) => task.acceptance));
        for (const id of required) if (!covered.has(id)) throw new Error(`ACCEPTANCE_UNCOVERED:${id}`);
      }
    }
    const digest = contentDigest(validated);
    const stage = run.stages.find((entry) => entry.id === stageId);
    const inputDigests: Record<string, string> = {};
    const stageInputs = stage !== undefined && 'inputs' in stage ? stage.inputs ?? [] : [];
    for (const inputId of stageInputs) {
      const input = this.findArtifact(run, inputId);
      if (input !== undefined) inputDigests[inputId] = input.digest;
    }
    const epoch = (run as unknown as { epoch?: number }).epoch ?? 1;
    run.artifacts.push({
      id: output.id,
      type: output.type,
      digest,
      content: validated,
      stageId,
      producer: stageId,
      runId: run.id,
      epoch,
      ...(Object.keys(inputDigests).length === 0 ? {} : { inputDigests }),
    });
    this.persist(run, { type: 'ARTIFACT', runId: run.id, stageId, artifactId: output.id, artifactType: output.type, digest, producer: stageId, epoch });
  }

  private async runFanout(run: ManagedRun, stage: Extract<WorkflowStage, { kind: 'fanout' }>, memberOperationIds: readonly string[] = [], verifierOperationId?: string, authorizeOperation?: () => Promise<boolean>): Promise<{ ok: boolean; reason?: string; commit?: FanoutCommit }> {
    if (this.agentPort === undefined) return { ok: false, reason: 'AGENT_PORT_UNAVAILABLE' };
    if (run.delegations + stage.agents.length + 1 > run.maxDelegations) return { ok: false, reason: 'DELEGATION_BUDGET_EXHAUSTED' };
    const members: Array<{ content: unknown; attempt?: { runId: string; attemptId: string } }> = [];
    const memberResults: Array<AgentResult | undefined> = new Array(stage.agents.length);
    const startedAt = Date.now();
    let fatalReason: string | undefined;
    let firstError: string | undefined;
    let nextMember = 0;
    const concurrency = Math.max(1, Math.min(run.maxParallel ?? 1, stage.agents.length));
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = nextMember;
        nextMember += 1;
        if (index >= stage.agents.length) return;
        const agent = stage.agents[index]!;
        const task = stage.tasks[index]!;
        try {
          memberResults[index] = await this.invokeAgent({ run, stageId: stage.id, agent, task, output: { id: `member-${index}`, type: 'findings' }, inputs: [], access: 'read', ...(memberOperationIds[index] === undefined ? {} : { operationId: memberOperationIds[index] }), ...(authorizeOperation === undefined ? {} : { authorizeOperation }) });
        } catch (error) {
          const fatal = this.fatalAgentReason(error);
          if (fatal !== undefined) fatalReason ??= fatal;
          else firstError ??= `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    if (fatalReason !== undefined) return { ok: false, reason: fatalReason };
    if (firstError !== undefined) return { ok: false, reason: firstError };
    const findingIds: string[] = [];
    for (let index = 0; index < stage.agents.length; index += 1) {
      const result = memberResults[index];
      if (result === undefined) return { ok: false, reason: 'FANOUT_MEMBER_MISSING' };
      if (!isRecord(result.content) || !Array.isArray(result.content.findings)) return { ok: false, reason: 'FANOUT_FINDINGS_INVALID' };
      const localIds = new Set<string>();
      for (const finding of result.content.findings) {
        if (!isRecord(finding) || typeof finding.id !== 'string' || finding.id.length === 0) return { ok: false, reason: 'FANOUT_FINDING_ID_MISSING' };
        if (typeof finding.severity !== 'string' || !['critical', 'high', 'medium', 'low'].includes(finding.severity) || typeof finding.message !== 'string' || finding.message.length === 0) return { ok: false, reason: 'FANOUT_FINDING_INVALID' };
        if (localIds.has(finding.id)) return { ok: false, reason: `FANOUT_DUPLICATE_LOCAL_ID:${finding.id}` };
        localIds.add(finding.id);
        findingIds.push(`m${index}:${finding.id}`);
      }
      members.push({ content: result.content, ...(result.attempt === undefined ? {} : { attempt: result.attempt }) });
    }
    let verifier: AgentResult;
    const verifierStartedAt = Date.now();
    try {
      verifier = await this.invokeAgent({ run, stageId: stage.id, agent: stage.verifier, task: `verify findings ${findingIds.join(', ')}`, output: { id: stage.output.id, type: 'findings' }, inputs: members.map((member) => member.content), access: 'read', ...(verifierOperationId === undefined ? {} : { operationId: verifierOperationId }), ...(authorizeOperation === undefined ? {} : { authorizeOperation }) });
    } catch (error) {
      const fatal = this.fatalAgentReason(error);
      return { ok: false, reason: fatal ?? `VERIFIER_ERROR:${error instanceof Error ? error.message : String(error)}` };
    }
    if (!isRecord(verifier.content) || !Array.isArray(verifier.content.results)) return { ok: false, reason: 'FANOUT_VERIFIER_INVALID' };
    const seen = new Set<string>();
    const results: Array<{ globalId: string; status: 'confirmed' | 'refuted' | 'unresolved' }> = [];
    for (const item of verifier.content.results) {
      if (!isRecord(item) || typeof item.globalId !== 'string' || !['confirmed', 'refuted', 'unresolved'].includes(item.status as string)) return { ok: false, reason: 'FANOUT_VERIFIER_ITEM_INVALID' };
      if (seen.has(item.globalId)) return { ok: false, reason: `FANOUT_VERIFIER_DUPLICATE:${item.globalId}` };
      if (!findingIds.includes(item.globalId)) return { ok: false, reason: `FANOUT_VERIFIER_EXTRA:${item.globalId}` };
      seen.add(item.globalId);
      results.push({ globalId: item.globalId, status: item.status as 'confirmed' | 'refuted' | 'unresolved' });
    }
    for (const id of findingIds) if (!seen.has(id)) return { ok: false, reason: `FANOUT_COVERAGE_INVALID:${id}` };
    const confirmedIds = results.filter((item) => item.status === 'confirmed').map((item) => item.globalId);
    const unresolved = results.filter((item) => item.status === 'unresolved').map((item) => item.globalId);
    const commit: FanoutCommit = { startedAt, verifierStartedAt, memberResults, verifier, artifact: { members, verifier: { results }, globalIds: findingIds, confirmedIds, dispositions: results } };
    if (unresolved.length > 0) return { ok: false, reason: `FANOUT_UNRESOLVED:${unresolved.join(',')}`, commit };
    return { ok: true, commit };
  }

  private taskItems(run: ManagedRun): TaskPlanItem[] {
    const plan = [...run.artifacts].reverse().find((entry) => entry.type === 'plan');
    if (plan === undefined) throw new Error('TASKS_MISSING');
    return parsePlanTasks(plan.content, run.delivery !== 'document');
  }

  async reviseGoal(run: ManagedRun, input: { goal?: string; target?: Target; allowedPaths?: readonly string[]; requestedPaths?: readonly string[]; reason?: string; worktree?: { readonly path: string; readonly baseOid: string }; workspaceRef?: { readonly workspaceId: string; readonly generation: number } }): Promise<EngineResult> {
    if (run.status === 'completed' || run.status === 'cancelled') return { run, action: 'blocked', reason: 'GOAL_REVISION_NOT_ALLOWED' };
    if (run.inflight !== undefined) return this.block(run, `GOAL_REVISION_RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
    const leaseError = await this.reconcilePendingLease(run);
    if (leaseError !== undefined) return this.block(run, leaseError);
    const goal = input.goal === undefined ? run.goal : input.goal.trim();
    if (goal.length === 0) throw new Error('GOAL_REQUIRED');
    const previousRisk = run.risk;
    const previousEpoch = run.epoch ?? 1;
    const previousRevision = run.revision ?? run.goalRevision ?? 1;
    let nextRisk = maxRiskValue(run.risk, riskFloorFromGoalText(goal));
    if (run.definition !== undefined) nextRisk = maxRiskValue(nextRisk, run.definition.risk.minimum);
    const nextTarget = input.target ?? run.target;
    const nextAllowedPaths = input.allowedPaths === undefined ? run.allowedPaths : [...input.allowedPaths];
    const rawRequested = input.requestedPaths ?? (nextTarget === 'project-file' ? extractRequestedPaths(goal) : []);
    const normalizedRequested = nextTarget === 'project-file' ? rawRequested.map((candidate) => normalizeProjectPath(run.root, candidate)) : [];
    if (normalizedRequested.some((candidate) => candidate === undefined)) return this.block(run, 'GOAL_REVISION_PATH_OUTSIDE_ROOT');
    const nextRequestedPaths = nextTarget === 'project-file' ? [...new Set(normalizedRequested as string[])] : [];
    if (nextTarget === 'project-file' && nextRequestedPaths.length === 0) return this.block(run, 'GOAL_REVISION_PATH_REQUIRED');
    const riskUpgraded = nextRisk !== run.risk;
    const definitionDigest = run.definitionDigest;
    const previousChangedPaths = this.changedPathsFrom(run, this.captureRunBaseline(run)).filter((entry) => !this.reportPaths(run).includes(entry));
    const oldSnapshot = { goal: run.goal, target: run.target, allowedPaths: [...run.allowedPaths], requestedPaths: [...(run.requestedPaths ?? [])], risk: run.risk, definitionDigest };
    const nextSnapshot = { goal, target: nextTarget, allowedPaths: [...nextAllowedPaths], requestedPaths: [...nextRequestedPaths], risk: nextRisk, definitionDigest };
    const impact = analyzeRevision({
      old: oldSnapshot,
      next: nextSnapshot,
      artifacts: run.artifacts.map((artifact) => ({
        id: artifact.id,
        type: artifact.type,
        ...(artifact.digest === undefined ? {} : { digest: artifact.digest }),
        ...(artifact.epoch === undefined ? {} : { epoch: artifact.epoch }),
        ...(artifact.inputDigests === undefined ? {} : { inputDigests: artifact.inputDigests }),
      })),
    });
    if (!impact.changed) return { run, action: 'awaiting-submit', prompt: 'no revision changes' };
    if (run.definition !== undefined) {
      let compiled: ReturnType<typeof compileVariant>;
      try {
        compiled = compileVariant(run.definition, nextRisk, nextTarget);
      } catch (error) {
        return this.block(run, `GOAL_REVISION_VARIANT_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}`);
      }
      if (compiled.effectiveStrategy === 'serial-sdd' && run.strategy !== 'serial-sdd' && run.worktree === undefined) {
        const base = captureGitBaseline(run.originRoot, { includeEntries: true });
        if (base.head === null) return this.block(run, 'GOAL_REVISION_GIT_REQUIRED');
        if (base.statusZ.length > 0) return this.block(run, 'GOAL_REVISION_ORIGIN_DIRTY');
        run.originBase = base;
        if (input.worktree !== undefined && input.workspaceRef !== undefined) {
          run.root = input.worktree.path;
          run.worktree = { path: input.worktree.path, baseOid: input.worktree.baseOid };
          run.workspaceRef = input.workspaceRef;
        } else {
          const worktreePath = path.join(this.agentDir, 'workflows', 'v3', 'worktrees', run.id);
          if (!existsSync(worktreePath)) {
            mkdirSync(path.dirname(worktreePath), { recursive: true, mode: 0o700 });
            execFileSync('git', ['-C', run.originRoot, 'worktree', 'add', '--detach', worktreePath, base.head], { stdio: 'ignore' });
          }
          run.root = worktreePath;
          run.worktree = { path: worktreePath, baseOid: base.head };
        }
      }
      run.risk = nextRisk;
      run.variant = nextRisk;
      run.strategy = compiled.effectiveStrategy;
      run.stages = compiled.stages;
      run.maxRepairs = Math.min(compiled.variant.budget?.maxRepairRounds ?? 3, 10);
      run.maxDelegations = Math.min(compiled.variant.budget?.maxDelegations ?? 32, 64);
      run.maxParallel = Math.min(compiled.variant.budget?.maxParallel ?? 4, 4);
    } else {
      run.risk = nextRisk;
      run.variant = nextRisk;
    }
    const nextEpoch = previousEpoch + 1;
    const nextRevision = previousRevision + 1;
    const matchingHistory = [...(run.revisions ?? [])].reverse().find((record) => {
      const archived = record.archivedSnapshot;
      return archived !== undefined && archived.goal === nextSnapshot.goal && archived.target === nextSnapshot.target
        && JSON.stringify(archived.allowedPaths) === JSON.stringify(nextSnapshot.allowedPaths)
        && JSON.stringify(archived.requestedPaths ?? []) === JSON.stringify(nextSnapshot.requestedPaths)
        && archived.risk === nextSnapshot.risk && archived.definitionDigest === nextSnapshot.definitionDigest;
    });
    let reusedArtifacts: ArtifactRecord[] = [];
    let appliedImpact: RevisionImpact = impact;
    if (matchingHistory?.archivedArtifacts !== undefined) {
      const firstReviewIndex = run.stages.findIndex((stage) => stage.kind === 'review');
      const candidates = matchingHistory.archivedArtifacts.filter((artifact) => {
        if (artifact.type === 'review') return false;
        const index = run.stages.findIndex((stage) => stage.id === artifact.stageId);
        if (index < 0) return false;
        return firstReviewIndex < 0 || index < firstReviewIndex;
      });
      let selected = [...candidates];
      for (;;) {
        const ids = new Set(selected.map((artifact) => artifact.id));
        const nextSelected = selected.filter((artifact) => artifact.inputDigests === undefined || Object.keys(artifact.inputDigests).every((key) => ids.has(key)));
        if (nextSelected.length === selected.length) break;
        selected = nextSelected;
      }
      reusedArtifacts = selected.map((artifact) => ({
        ...artifact,
        runId: run.id,
        epoch: nextEpoch,
        ...(artifact.epoch === undefined ? {} : { reusedFromEpoch: artifact.epoch }),
      }));
      if (reusedArtifacts.length > 0) {
        const reusedIds = new Set(reusedArtifacts.map((artifact) => artifact.id));
        const artifactDecisions: Record<string, { decision: 'reuse' | 'invalidated' | 'replayRequired'; reason: string }> = {};
        for (const [id, decision] of Object.entries(impact.artifacts)) {
          artifactDecisions[id] = reusedIds.has(id) ? { decision: 'reuse', reason: 'history_reuse' } : decision;
        }
        for (const artifact of reusedArtifacts) {
          artifactDecisions[artifact.id] = { decision: 'reuse', reason: 'history_reuse' };
        }
        appliedImpact = {
          ...impact,
          artifacts: artifactDecisions,
          reuseIds: reusedArtifacts.map((artifact) => artifact.id),
          invalidatedIds: impact.invalidatedIds.filter((id) => !reusedIds.has(id)),
          replayRequiredIds: impact.replayRequiredIds.filter((id) => !reusedIds.has(id)),
        };
      }
    }
    const revisionRecord: RevisionRecord = {
      revision: nextRevision,
      epoch: nextEpoch,
      previousRevision,
      previousEpoch,
      goal,
      target: nextTarget,
      allowedPaths: [...nextAllowedPaths],
      requestedPaths: [...nextRequestedPaths],
      risk: nextRisk,
      reason: input.reason ?? 'user_revision',
      decision: appliedImpact,
      archivedSnapshot: { ...oldSnapshot, target: run.target },
      archivedArtifacts: [...run.artifacts],
      residualPaths: previousChangedPaths,
      recordedAt: Date.now(),
    };
    run.target = nextTarget;
    run.allowedPaths = [...nextAllowedPaths];
    run.requestedPaths = [...nextRequestedPaths];
    run.goal = goal;
    run.epoch = nextEpoch;
    run.revision = nextRevision;
    run.goalRevision = nextRevision;
    if (run.goalSnapshot !== undefined) {
      run.goalSnapshot = {
        ...run.goalSnapshot,
        goal,
        target: nextTarget,
        requestedPaths: [...nextRequestedPaths],
        risk: nextRisk,
        revision: nextRevision,
        scope: { root: run.originRoot, allowedPaths: [...nextAllowedPaths] },
      };
    }
    run.revisions = [...(run.revisions ?? []), revisionRecord];
    run.artifacts = reusedArtifacts;
    run.checkRecords = [];
    run.reviews = [];
    run.rejectedReviewAttempts = [];
    run.approvals = [];
    run.taskBindings = [];
    run.taskReceipts = [];
    run.repairs = 0;
    delete run.acceptanceEvidence;
    delete run.taskPhase;
    delete run.taskFailure;
    delete run.blockReason;
    delete run.finalize;
    run.status = 'ready';
    const first = run.stages[0];
    if (first === undefined) return this.block(run, 'UNKNOWN_STAGE');
    let cursorStage = first;
    if (reusedArtifacts.length > 0) {
      const maxReusedIndex = Math.max(...reusedArtifacts.map((artifact) => run.stages.findIndex((stage) => stage.id === artifact.stageId)));
      const reusedIds = new Set(reusedArtifacts.map((artifact) => artifact.id));
      let cursorIndex = maxReusedIndex + 1;
      for (let index = 0; index <= maxReusedIndex; index += 1) {
        const candidate = run.stages[index];
        if (candidate?.kind === 'approval' && reusedIds.has(candidate.target)) {
          cursorIndex = index;
          break;
        }
      }
      const nextStage = run.stages[cursorIndex];
      if (nextStage !== undefined) cursorStage = nextStage;
    }
    run.cursor = { stageId: cursorStage.id, step: 'enter', round: 0, taskIndex: 0 };
    run.base = this.captureRunBaseline(run);
    run.updatedAt = Date.now();
    this.persist(run, {
      type: 'GOAL_REVISED', runId: run.id, goal: run.goal, revision: nextRevision, epoch: nextEpoch,
      reason: input.reason ?? 'user_revision', risk: run.risk, variant: run.variant, strategy: run.strategy,
      previousRisk, riskUpgraded, requiresG0: appliedImpact.requiresG0, decision: appliedImpact,
      requestedPaths: nextRequestedPaths, residualPaths: previousChangedPaths,
    });
    return this.advance(run);
  }

  async approve(run: ManagedRun, stageId: string, expectedChallengeId?: string): Promise<EngineResult> {
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    if (run.status === 'completed' || run.status === 'blocked') return { run, action: run.status === 'completed' ? 'completed' : 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    const approveLeaseError = await this.reconcilePendingLease(run);
    if (approveLeaseError !== undefined) return { run, action: 'blocked', reason: approveLeaseError };
    const stage = this.currentStage(run);
    if (run.cursor.stageId !== stageId || stage.kind !== 'approval') return { run, action: 'blocked', reason: `NOT_APPROVAL_STAGE:${stageId}` };
    const boundary = this.codeBoundaryViolation(run);
    if (boundary !== undefined) return this.block(run, boundary);
    const artifact = this.findArtifact(run, stage.target);
    if (artifact === undefined) return { run, action: 'blocked', reason: `APPROVAL_TARGET_MISSING:${stage.target}` };
    const digest = contentDigest(artifact.content);
    if (digest !== artifact.digest) return this.block(run, `APPROVAL_ARTIFACT_DRIFT:${stage.target}`);
    let challenge = run.approvalChallenge;
    if (challenge === undefined && run.stateVersion === undefined) {
      // 旧版本 Run 进入审批时没有 challenge；在用户显式审批时基于当前冻结产物补建一次 challenge。
      challenge = { challengeId: randomUUID(), stageId, target: stage.target, digest, epoch: this.runEpoch(run), createdAt: Date.now() };
      run.approvalChallenge = challenge;
    }
    if (challenge === undefined || challenge.stageId !== stageId || challenge.target !== stage.target || challenge.epoch !== this.runEpoch(run) || challenge.digest !== digest) {
      return this.block(run, `APPROVAL_CHALLENGE_MISMATCH:${stage.target}`);
    }
    if (expectedChallengeId === undefined) {
      return this.block(run, `APPROVAL_CHALLENGE_REQUIRED:${stage.target}:${challenge.challengeId}`);
    }
    if (expectedChallengeId !== challenge.challengeId) {
      return this.block(run, `APPROVAL_CHALLENGE_MISMATCH:${stage.target}`);
    }
    delete run.approvalChallenge;
    run.approvals.push({ stageId, target: stage.target, digest, approvedAt: Date.now(), epoch: this.runEpoch(run) });
    this.persist(run, { type: 'APPROVED', runId: run.id, stageId, target: stage.target, digest, epoch: this.runEpoch(run) });
    this.nextStage(run);
    return this.advance(run);
  }

  async reject(run: ManagedRun, stageId: string): Promise<EngineResult> {
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    if (run.status === 'completed' || run.status === 'blocked') return { run, action: run.status === 'completed' ? 'completed' : 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    const rejectLeaseError = await this.reconcilePendingLease(run);
    if (rejectLeaseError !== undefined) return { run, action: 'blocked', reason: rejectLeaseError };
    const stage = this.currentStage(run);
    if (run.cursor.stageId !== stageId || stage.kind !== 'approval') return { run, action: 'blocked', reason: `NOT_APPROVAL_STAGE:${stageId}` };
    const boundary = this.codeBoundaryViolation(run);
    if (boundary !== undefined) return this.block(run, boundary);
    delete run.approvalChallenge;
    this.persist(run, { type: 'REJECTED', runId: run.id, stageId, target: stage.target });
    const artifact = this.findArtifact(run, stage.target);
    const producer = artifact === undefined ? undefined : run.stages.find((entry) => entry.id === artifact.stageId);
    if (producer !== undefined) {
      return this.returnToStage(run, producer.id, 'APPROVAL_REJECTED');
    }
    return this.block(run, 'APPROVAL_REJECTED');
  }

  private taskCheckDigests(run: ManagedRun, task: TaskPlanItem): Record<string, string> {
    const digests: Record<string, string> = {};
    const checks = this.checkOf(run, 'green', task.checkIds);
    for (const check of checks) digests[check.id] = contentDigest(check);
    return digests;
  }

  private taskInputFiles(run: ManagedRun, task: TaskPlanItem): string[] {
    const files = new Set<string>();
    for (const check of this.checkOf(run, 'green', task.checkIds)) {
      for (const file of check.dispatchInputs) files.add(file);
      for (const file of check.regression?.testInputs ?? []) files.add(file);
    }
    return [...files].sort();
  }

  private taskInputDigests(run: ManagedRun, task: TaskPlanItem): Record<string, string> {
    const digests: Record<string, string> = {};
    for (const file of this.taskInputFiles(run, task)) {
      const full = path.join(run.root, file);
      digests[file] = existsSync(full) ? contentDigest(readFileSync(full, 'utf8')) : 'MISSING';
    }
    return digests;
  }

  private checkInputFiles(check: CheckDefinition): string[] {
    const files = new Set<string>();
    for (const file of check.dispatchInputs) files.add(file);
    for (const file of check.regression?.testInputs ?? []) files.add(file);
    return [...files].sort();
  }

  private checkInputDigests(run: ManagedRun, check: CheckDefinition): Record<string, string> {
    const digests: Record<string, string> = {};
    for (const file of this.checkInputFiles(check)) {
      const full = path.join(run.root, file);
      digests[file] = existsSync(full) ? contentDigest(readFileSync(full, 'utf8')) : 'MISSING';
    }
    return digests;
  }

  private regressionInputDrift(run: ManagedRun): string | undefined {
    const latest = new Map<string, CheckRecord>();
    for (const record of run.checkRecords) {
      if (record.phase !== 'red' || !record.passed) continue;
      latest.set(`${record.stageId}\u0000${record.checkId}`, record);
    }
    for (const record of latest.values()) {
      const check = Object.values(run.checks).find((entry) => entry.id === record.checkId);
      if (check === undefined || record.inputDigests === undefined) return `REGRESSION_BINDING_MISSING:${record.checkId}`;
      if (contentDigest(record.inputDigests) !== contentDigest(this.checkInputDigests(run, check))) return `REGRESSION_INPUT_CHANGED:${record.checkId}`;
    }
    return undefined;
  }

  private manifestDigest(): string {
    return contentDigest(readCheckDefinitions(this.agentDir));
  }

  private taskInputsChanged(binding: TaskBinding, current: Readonly<Record<string, string>>): boolean {
    const keys = new Set([...Object.keys(binding.inputDigests), ...Object.keys(current)]);
    for (const key of keys) if (binding.inputDigests[key] !== current[key]) return true;
    return false;
  }

  private recordTaskBinding(run: ManagedRun, stageId: string, task: TaskPlanItem, agentResult?: AgentResult, role?: string): void {
    const fallbackReceipt = agentResult?.attempt === undefined
      ? [...(run.taskReceipts ?? [])].reverse().find((entry) => entry.taskId === task.id && entry.phase === 'green' && (role === undefined || entry.role === role))
      : undefined;
    const attempt = agentResult?.attempt ?? fallbackReceipt?.attempt;
    const agentDigest = agentResult?.agentDigest ?? fallbackReceipt?.agentDigest;
    const binding: TaskBinding = {
      taskId: task.id,
      stageId,
      checkDigests: this.taskCheckDigests(run, task),
      inputDigests: this.taskInputDigests(run, task),
      manifestDigest: this.manifestDigest(),
      ...(role === undefined ? {} : { role }),
      ...(attempt === undefined ? {} : { attempt }),
      ...(agentDigest === undefined ? {} : { agentDigest }),
      epoch: this.runEpoch(run),
    };
    run.taskBindings = [...run.taskBindings.filter((entry) => entry.taskId !== task.id), binding];
    this.persist(run, { type: 'TASK_BINDING', runId: run.id, taskId: task.id, checkDigests: binding.checkDigests, inputDigests: binding.inputDigests, manifestDigest: binding.manifestDigest, ...(binding.role === undefined ? {} : { role: binding.role }), ...(binding.attempt === undefined ? {} : { attempt: binding.attempt }), ...(binding.agentDigest === undefined ? {} : { agentDigest: binding.agentDigest }), epoch: binding.epoch });
  }

  private earliestRegression(run: ManagedRun, tasks: readonly TaskPlanItem[]): { taskId: string; index: number; reason: string } | undefined {
    const currentManifest = this.manifestDigest();
    let earliest: { taskId: string; index: number; reason: string } | undefined;
    for (const binding of run.taskBindings) {
      const task = tasks.find((entry) => entry.id === binding.taskId);
      const index = tasks.findIndex((entry) => entry.id === binding.taskId);
      if (task === undefined || index < 0) continue;
      let reason: string | undefined;
      if (binding.manifestDigest !== currentManifest || contentDigest(this.taskCheckDigests(run, task)) !== contentDigest(binding.checkDigests)) reason = `CHECK_MANIFEST_CHANGED:${task.id}`;
      else if (this.taskInputsChanged(binding, this.taskInputDigests(run, task))) reason = `REGRESSION_INPUT_CHANGED:${task.id}`;
      if (reason !== undefined && (earliest === undefined || index < earliest.index)) earliest = { taskId: task.id, index, reason };
    }
    return earliest;
  }

  private async serialTaskLoop(run: ManagedRun, stage: Extract<WorkflowStage, { kind: 'task-loop' }>): Promise<EngineResult> {
    if (this.agentPort === undefined) return { run, action: 'blocked', reason: 'AGENT_PORT_UNAVAILABLE' };
    const stale = this.revalidateApprovals(run);
    if (stale !== undefined) return this.block(run, stale);
    let tasks: TaskPlanItem[];
    try { tasks = this.taskItems(run); } catch (error) { return this.block(run, error instanceof Error ? error.message : String(error)); }
    let taskIndex = run.cursor.taskIndex;
    let step: 'red' | 'green' = run.cursor.step === 'green' ? 'green' : 'red';
    while (taskIndex < tasks.length) {
      const task = tasks[taskIndex]!;
      let greenAgentResult: AgentResult | undefined;
      if (run.taskFailure !== undefined && run.taskFailure.taskIndex === taskIndex) {
        const failedReason = run.taskFailure.reason;
        delete run.taskFailure;
        return this.repairOrBlock(run, failedReason, step);
      }
      if (step === 'red') {
        run.cursor = { ...run.cursor, stageId: stage.id, step: 'red', taskIndex };
        if (run.taskPhase === undefined || run.taskPhase === 'red-agent') {
          run.taskPhase = 'red-agent';
          this.persist(run, { type: 'TASK_ENTER', runId: run.id, stageId: stage.id, taskId: task.id, round: run.cursor.round, phase: 'red-agent' });
          const redStartedAt = Date.now();
          const operationId = randomUUID();
          try {
            await this.withEffect(run, { kind: 'agent', stageId: stage.id, taskId: task.id, operationId }, (gate) => this.invokeAgent({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] write failing test and report red: ${task.brief}`, output: { id: `task-${task.id}`, type: 'report' }, inputs: [], access: 'write', operationId, authorizeOperation: gate }), (result) => {
              this.recordTaskReceipt(run, stage.id, stage.agent, result, redStartedAt, task.id, 'red');
              run.taskPhase = 'red-check';
              this.persist(run, { type: 'TASK_PHASE', runId: run.id, phase: 'red-check', taskIndex });
            });
          } catch (error) {
            const fatal = this.fatalAgentReason(error);
            if (fatal !== undefined) return this.block(run, fatal);
            return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`, 'red');
          }
        }
        const red = await this.runChecks(run, 'red', stage.id, task.checkIds, { onPassed: () => {
          step = 'green';
          delete run.taskPhase;
          run.cursor = { ...run.cursor, step: 'green' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'green', taskIndex });
        }, onFailed: (reason) => {
          run.taskFailure = { reason, taskIndex };
          this.persist(run, { type: 'TASK_FAILED', runId: run.id, reason, taskIndex });
        } });
        if (!red.ok) return this.repairOrBlock(run, red.reason ?? 'RED_FAILED', 'red');
      }
      if (run.taskPhase === undefined || run.taskPhase === 'green-agent') {
        run.taskPhase = 'green-agent';
        this.persist(run, { type: 'TASK_PHASE', runId: run.id, phase: 'green-agent', taskIndex });
        const greenStartedAt = Date.now();
        const operationId = randomUUID();
        try {
          await this.withEffect(run, { kind: 'agent', stageId: stage.id, taskId: task.id, operationId }, (gate) => this.invokeAgent({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] implement green: ${task.brief}`, output: { id: `task-${task.id}`, type: 'report' }, inputs: [], access: 'write', operationId, authorizeOperation: gate }), (result) => {
            greenAgentResult = result;
            this.recordTaskReceipt(run, stage.id, stage.agent, result, greenStartedAt, task.id, 'green');
            run.taskPhase = 'green-check';
            this.persist(run, { type: 'TASK_PHASE', runId: run.id, phase: 'green-check', taskIndex });
          });
        } catch (error) {
          const fatal = this.fatalAgentReason(error);
          if (fatal !== undefined) return this.block(run, fatal);
          return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`, 'green');
        }
      }
      if (run.taskPhase === 'green-check') {
        const green = await this.runChecks(run, 'green', stage.id, task.checkIds, { onPassed: () => {
          run.taskPhase = 'review';
          this.persist(run, { type: 'TASK_PHASE', runId: run.id, phase: 'review', taskIndex });
        }, onFailed: (reason) => {
          run.taskFailure = { reason, taskIndex };
          this.persist(run, { type: 'TASK_FAILED', runId: run.id, reason, taskIndex });
        } });
        if (!green.ok) return this.repairOrBlock(run, green.reason ?? 'GREEN_FAILED', green.reason?.startsWith('REGRESSION_INPUT_CHANGED:') === true ? 'red' : 'green');
      }
      if (run.taskPhase === 'review') {
        const afterReviewBaseline = this.captureRunBaseline(run);
        const taskReviews = run.reviews.filter((entry) => entry.stageId === stage.id && entry.target === `changeset@${task.id}` && entry.fresh && this.reviewMatchesSnapshot(run, entry, afterReviewBaseline));
        const acceptedReport = (report: ReviewReport): boolean => report.verdict === 'pass' && report.dimensions.spec === 'pass' && report.dimensions.quality === 'pass' && !report.findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high');
        const latestReview = taskReviews.at(-1);
        if (latestReview !== undefined && !acceptedReport(latestReview.report)) {
          return this.repairOrBlock(run, latestReview.report.verdict !== 'pass' ? `REVIEW_${latestReview.report.verdict.toUpperCase()}` : 'REVIEW_FAILED', 'green');
        }
        const requiredPasses = run.risk === 'complex' ? 2 : 1;
        let passing = taskReviews.filter((entry) => acceptedReport(entry.report)).length;
        let referenceSnapshot = taskReviews.find((entry) => acceptedReport(entry.report))?.snapshotDigest;
        while (passing < requiredPasses) {
          const review = await this.runReview(run, stage.id, 'changeset', stage.reviewer ?? 'reviewer', { changeset: true, taskId: task.id });
          if (!review.ok) {
            const reason = review.reason ?? 'REVIEW_FAILED';
            return this.isFatalReviewReason(reason) ? this.block(run, reason) : this.repairOrBlock(run, reason, 'green');
          }
          const newest = run.reviews.at(-1);
          if (newest !== undefined) {
            if (referenceSnapshot === undefined) referenceSnapshot = newest.snapshotDigest;
            else if (newest.snapshotDigest !== referenceSnapshot) return this.repairOrBlock(run, 'DUAL_PASS_SNAPSHOT_MISMATCH', 'green');
          }
          passing += 1;
        }
      }
      this.recordTaskBinding(run, stage.id, task, greenAgentResult, stage.agent);
      const regression = this.earliestRegression(run, tasks);
      if (regression !== undefined) {
        run.taskBindings = run.taskBindings.filter((entry) => {
          const index = tasks.findIndex((candidate) => candidate.id === entry.taskId);
          return index < regression.index;
        });
        this.restoreTaskCursor(run, stage.id, regression.index, regression.reason);
        taskIndex = regression.index;
        step = 'red';
        continue;
      }
      taskIndex += 1;
      step = 'red';
      delete run.taskPhase;
      delete run.taskFailure;
      run.cursor = { ...run.cursor, taskIndex, step: 'red' };
      this.persist(run, { type: 'TASK_COMPLETED', runId: run.id, stageId: stage.id, taskId: task.id, nextTaskIndex: taskIndex });
    }
    this.nextStage(run);
    this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
    return this.advance(run);
  }

  private revalidateApprovals(run: ManagedRun): string | undefined {
    for (const approval of run.approvals) {
      if (approval.epoch !== undefined && approval.epoch !== this.runEpoch(run)) return `APPROVAL_EPOCH_STALE:${approval.target}`;
      const artifact = this.findArtifact(run, approval.target);
      if (artifact === undefined) return `APPROVAL_TARGET_MISSING:${approval.target}`;
      const actual = contentDigest(artifact.content);
      if (actual !== artifact.digest || artifact.digest !== approval.digest) return `APPROVAL_ARTIFACT_TAMPERED:${approval.target}`;
    }
    return undefined;
  }

  private async reconcilePendingLease(run: ManagedRun): Promise<string | undefined> {
    if (run.pendingLease === undefined) return undefined;
    if (run.pendingLease.state !== 'cleanup_confirmed') {
      return `RECONCILE_REQUIRED:lease_active:${run.pendingLease.leaseId}:${run.pendingLease.state ?? 'unknown'}`;
    }
    if (this.gateLease === undefined) return `LEASE_RECONCILE_REQUIRED:${run.pendingLease.leaseId}`;
    try {
      const recoveredLeaseId = run.pendingLease.leaseId;
      await this.gateLease.recoverRelease({ leaseId: run.pendingLease.leaseId, requestId: run.pendingLease.requestId });
      delete run.pendingLease;
      this.persist(run, { type: 'LEASE_RECOVERED', runId: run.id, leaseId: recoveredLeaseId });
      return undefined;
    } catch (error) {
      return `LEASE_RECONCILE_REQUIRED:${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private block(run: ManagedRun, reason: string): EngineResult {
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    if (this.conflictedRuns.has(run)) return { run, action: 'blocked', reason: 'RUN_STATE_CONFLICT' };
    run.status = 'blocked';
    run.blockReason = reason;
    this.persist(run, { type: 'BLOCKED', runId: run.id, reason });
    return { run, action: 'blocked', reason };
  }

  private finalizeCancel(run: ManagedRun, reason: string): EngineResult {
    run.status = 'cancelled';
    run.cancelReason = reason;
    delete run.inflight;
    const lockPath = path.join(this.runDir(run.id), 'finalize.lock');
    if (existsSync(lockPath)) {
      try {
        const owner = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number; runId?: string };
        if (owner.pid === process.pid && owner.runId === run.id) unlinkSync(lockPath);
      } catch { /* unknown/live lock is preserved for explicit reconcile */ }
    }
    this.persist(run, { type: 'CANCELLED', runId: run.id, reason });
    return { run, action: 'cancelled', reason };
  }

  private recordCancelIntent(run: ManagedRun, reason: string): void {
    if (run.cancelIntent !== undefined) return;
    run.cancelIntent = { reason, requestedAt: Date.now(), ...(run.inflight === undefined ? {} : { operationId: run.inflight.operationId }) };
    this.persist(run, { type: 'CANCEL_REQUESTED', runId: run.id, reason, ...(run.inflight === undefined ? {} : { operationId: run.inflight.operationId }) });
  }

  cancel(run: ManagedRun, reason = 'user_cancelled'): EngineResult {
    if (run.status === 'completed' || run.status === 'cancelled') return { run, action: 'cancelled', reason };
    if (run.inflight !== undefined) { this.recordCancelIntent(run, reason); return this.block(run, `CANCEL_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}`); }
    if (run.pendingLease !== undefined) { this.recordCancelIntent(run, reason); return this.block(run, `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`); }
    if (run.workspaceRef !== undefined && run.workspaceClosed === undefined) { this.recordCancelIntent(run, reason); return this.block(run, `WORKSPACE_RECONCILE_REQUIRED:cancel:${run.workspaceRef.workspaceId}`); }
    return this.finalizeCancel(run, reason);
  }

  async cancelWithWorkspace(run: ManagedRun, reason = 'user_cancelled'): Promise<EngineResult> {
    if (run.status === 'completed' || run.status === 'cancelled') return { run, action: 'cancelled', reason };
    if (run.inflight !== undefined) { this.recordCancelIntent(run, reason); return this.block(run, `CANCEL_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}`); }
    if (run.pendingLease !== undefined) { this.recordCancelIntent(run, reason); return this.block(run, `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`); }
    if (run.workspaceRef !== undefined && run.workspaceClosed === undefined) {
      const closed = await this.closeWorkspace(run, 'cancel');
      if (!closed.ok) { this.recordCancelIntent(run, reason); return this.block(run, closed.reason); }
    }
    return this.finalizeCancel(run, run.cancelIntent?.reason ?? reason);
  }

  private async closeWorkspace(run: ManagedRun, reason: 'finalize' | 'cancel'): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
    if (run.workspaceRef === undefined) return { ok: true };
    if (run.workspaceClosed !== undefined && run.workspaceClosed.workspaceId === run.workspaceRef.workspaceId && run.workspaceClosed.generation === run.workspaceRef.generation && run.workspaceClosed.state === 'closed') return { ok: true };
    if (this.workspaceClose === undefined) return { ok: false, reason: 'WORKSPACE_RECONCILE_REQUIRED:close_port_unavailable' };
    if (run.inflight !== undefined) return { ok: false, reason: `WORKSPACE_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}` };
    const operationId = `${run.id}-workspace-close`;
    try {
      const closed = await this.workspaceClose.close({ operationId, ref: run.workspaceRef, disposition: 'retain' });
      if (closed.workspaceId !== run.workspaceRef.workspaceId || closed.generation !== run.workspaceRef.generation || closed.state !== 'closed') {
        return { ok: false, reason: `WORKSPACE_RECONCILE_REQUIRED:receipt_mismatch:${closed.state}` };
      }
      run.workspaceClosed = { operationId, workspaceId: closed.workspaceId, generation: closed.generation, disposition: 'retain', state: closed.state, closedAt: Date.now() };
      this.persist(run, { type: 'WORKSPACE_CLOSED', runId: run.id, operationId, workspaceId: closed.workspaceId, generation: closed.generation, disposition: 'retain', state: closed.state, reason });
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: `WORKSPACE_RECONCILE_REQUIRED:close_failed:${error instanceof Error ? error.message : String(error)}` };
    }
  }

  recordResponseDelivery(runId: string, input: { readonly text: string; readonly messageRef: string; readonly delivered: boolean; readonly reason?: string; readonly stopReason?: string }): ManagedRun | undefined {
    const run = this.load(runId);
    if (run === undefined || (run.deliveryReceipt?.kind !== 'response' && run.deliveryReceipt?.kind !== 'report')) return run;
    if (run.status === 'completed' || run.status === 'cancelled' || run.status === 'blocked' || run.deliveryReceipt.deliveryStatus !== 'pending') return run;
    const receipt = run.deliveryReceipt;
    const normalizeText = (value: string): string => value.replace(/\r\n/gu, '\n').trim();
    const allowedStopReasons = new Set(['stop', 'end_turn', 'stop_sequence']);
    const invalidStopReason = input.stopReason !== undefined && input.stopReason.length > 0 && !allowedStopReasons.has(input.stopReason);
    if (!input.delivered || invalidStopReason) {
      const reason = input.reason ?? (input.stopReason === 'aborted' || input.stopReason === 'error' ? 'DELIVERY_ABORTED' : invalidStopReason ? `DELIVERY_STOP_REASON:${input.stopReason}` : 'RESPONSE_DELIVERY_FAILED');
      run.deliveryReceipt = { ...receipt, deliveryStatus: 'failed', deliveryReason: reason, readback: false, ...(input.messageRef.length === 0 ? {} : { messageRef: input.messageRef }), verifiedAt: Date.now() };
      run.status = 'blocked';
      run.blockReason = `RESPONSE_DELIVERY_FAILED:${reason}`;
      delete run.finalize;
      this.persist(run, { type: 'RESPONSE_DELIVERY_FAILED', runId: run.id, reason: run.blockReason, receipt: run.deliveryReceipt });
      return run;
    }
    const deliveredText = normalizeText(input.text);
    const finalCopy = this.documentFinalCopy(run);
    const reportArtifact = receipt.kind === 'report'
      ? ([...run.artifacts].reverse().find((entry) => entry.type === 'report' || entry.type === 'document')
        ?? [...run.artifacts].reverse().find((entry) => entry.type !== 'review' && entry.type !== 'findings'))
      : undefined;
    const deliveryBody = finalCopy !== undefined ? extractDocumentBody(finalCopy.content) : reportArtifact === undefined ? undefined : extractDocumentBody(reportArtifact.content);
    const expectedBody = deliveryBody === undefined ? undefined : normalizeText(deliveryBody);
    if (deliveredText.length === 0 || (expectedBody !== undefined && expectedBody.length > 0 && deliveredText !== expectedBody)) {
      run.deliveryReceipt = { ...receipt, deliveryStatus: 'failed', deliveryReason: 'RESPONSE_CONTENT_MISMATCH', readback: false, messageRef: input.messageRef, verifiedAt: Date.now() };
      run.status = 'blocked';
      run.blockReason = 'RESPONSE_DELIVERY_FAILED:RESPONSE_CONTENT_MISMATCH';
      delete run.finalize;
      this.persist(run, { type: 'RESPONSE_DELIVERY_FAILED', runId: run.id, reason: run.blockReason, receipt: run.deliveryReceipt });
      return run;
    }
    const finalize = run.finalize;
    const completedAt = Date.now();
    if (finalize !== undefined && (run.delivery === 'document' || run.delivery === 'report') && run.target === 'response') {
      const after = this.captureRunBaseline(run);
      const changedPaths = diffWorkspaceBaseline(run.base, after).filter((entry) => !this.reportPaths(run).includes(entry));
      if (after.digest !== finalize.snapshotDigest || changedPaths.length > 0) {
        const reason = changedPaths.length > 0 ? `RESPONSE_TARGET_FILE_WRITE:${changedPaths.join(',')}` : 'FINALIZE_RECONCILE_REQUIRED:snapshot_drift';
        run.deliveryReceipt = { ...receipt, deliveryStatus: 'failed', deliveryReason: reason, readback: false, messageRef: input.messageRef, verifiedAt: completedAt };
        delete run.finalize;
        this.persist(run, { type: 'RESPONSE_DELIVERY_FAILED', runId: run.id, reason, receipt: run.deliveryReceipt });
        this.block(run, reason);
        return run;
      }
    }
    run.deliveryReceipt = {
      ...receipt,
      messageRef: input.messageRef,
      contentDigest: sha256Text(deliveredText),
      deliveryStatus: 'delivered',
      readback: true,
      verifiedAt: completedAt,
    };
    run.status = 'completed';
    delete run.blockReason;
    run.terminal = {
      snapshotDigest: finalize?.snapshotDigest ?? this.captureRunBaseline(run).digest,
      changedPaths: finalize?.changedPaths ?? run.terminal?.changedPaths ?? [],
      completedAt,
    };
    delete run.finalize;
    this.persist(run, {
      type: 'FINALIZE_RECEIPT',
      runId: run.id,
      snapshotDigest: run.terminal.snapshotDigest,
      changedPaths: run.terminal.changedPaths,
      deliveryReceipt: run.deliveryReceipt,
      ...(run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed }),
    });
    return run;
  }

  async recover(runId: string, options: { repairTail?: boolean } = {}): Promise<EngineResult> {
    const dir = this.runDir(runId);
    const journal = new Journal(dir);
    let restored: ReturnType<Journal['restore']>;
    try {
      restored = journal.restore();
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code) : '';
      if (code === 'JOURNAL_TAIL_CORRUPT' && options.repairTail === true) {
        journal.repairTail();
        restored = journal.restore();
      } else {
        throw error;
      }
    }
    const run = restored.state as ManagedRun | undefined;
    if (run === undefined) throw new Error('RUN_STATE_MISSING');
    const legacyProblem = legacyRunProblem(run);
    if (legacyProblem !== undefined) {
      if (!isRecord(run) || typeof run.id !== 'string') {
        return { run: run as ManagedRun, action: 'blocked', reason: legacyProblem };
      }
      const legacyRun = run as unknown as ManagedRun;
      if (legacyRun.status === 'completed' || legacyRun.status === 'cancelled') {
        return { run: legacyRun, action: legacyRun.status === 'completed' ? 'completed' : 'cancelled', ...(legacyRun.cancelReason === undefined ? {} : { reason: legacyRun.cancelReason }) };
      }
      return this.block(legacyRun, legacyProblem);
    }
    if (run.status === 'completed' || run.status === 'cancelled') {
      if (run.pendingLease !== undefined) {
        if (run.pendingLease.state !== 'cleanup_confirmed') return { run, action: 'blocked', reason: `RECONCILE_REQUIRED:lease_active:${run.pendingLease.leaseId}:${run.pendingLease.state ?? 'unknown'}` };
        const terminalLeaseError = await this.reconcilePendingLease(run);
        if (terminalLeaseError !== undefined) return { run, action: 'blocked', reason: terminalLeaseError };
      }
      return { run, action: run.status === 'completed' ? 'completed' : 'cancelled', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    }
    if (run.inflight !== undefined) {
      const inflight = run.inflight;
      if (this.operationLookup !== undefined) {
        try {
          let targets: Array<{ operationId: string; kind: string }>;
          if (inflight.kind === 'fanout') {
            let children = inflight.childOperations;
            if (children === undefined || children.length === 0) {
              const stage = run.stages.find((entry) => entry.id === inflight.stageId);
              if (stage?.kind === 'fanout') {
                const parent = inflight.operationId;
                children = [
                  ...stage.agents.map((_, index) => ({ operationId: `${parent}:member:${index}`, kind: 'fanout-member' as const, taskIndex: index })),
                  { operationId: `${parent}:verifier`, kind: 'fanout-verifier' as const },
                ];
              }
            }
            if (children === undefined || children.length === 0) return this.block(run, `RECONCILE_REQUIRED:fanout:${inflight.operationId}:missing_child_operations`);
            targets = children.map((entry) => ({ operationId: entry.operationId, kind: entry.kind }));
          } else {
            targets = [{ operationId: inflight.operationId, kind: inflight.kind }];
          }
          const states: Array<{ operationId: string; kind: string; state: string }> = [];
          let recoveredAgentResult: { readonly ref: { readonly runId: string; readonly attemptId: string }; readonly result: Record<string, unknown> } | undefined;
          let allConverged = true;
          for (const target of targets) {
            const status = await this.operationLookup.getByOperation(target.operationId, run.sessionId);
            const state = status.state ?? 'unknown';
            if (state === 'proven_absent') {
              states.push({ ...target, state });
              allConverged = false;
              continue;
            }
            if (state !== 'found') {
              states.push({ ...target, state });
              allConverged = false;
              continue;
            }
            const members = status.receipt?.members ?? [];
            if (members.length === 0) {
              states.push({ ...target, state: 'found' });
              allConverged = false;
              continue;
            }
            let targetConverged = true;
            for (const [memberIndex, member] of members.entries()) {
              const ref = member.ref;
              if (this.operationLookup.cancel !== undefined && run.cancelIntent !== undefined) {
                await this.operationLookup.cancel(ref, `${run.id}:cancel:${target.operationId}:${memberIndex}`);
              }
              if (this.operationLookup.wait === undefined || this.operationLookup.confirmCleanup === undefined) {
                targetConverged = false;
                continue;
              }
              const finalResult = await this.operationLookup.wait(ref);
              const finalState = typeof finalResult.state === 'string' ? finalResult.state : 'unknown';
              if (target.kind === 'agent' && finalState === 'succeeded') recoveredAgentResult = { ref, result: finalResult };
              if (!RUNTIME_TERMINAL_STATES.has(finalState)) {
                targetConverged = false;
                continue;
              }
              const cleanupResult = await this.operationLookup.confirmCleanup(ref);
              const cleanup = typeof cleanupResult.cleanup === 'string' ? cleanupResult.cleanup : 'unknown';
              if (cleanup !== 'confirmed') {
                targetConverged = false;
              }
            }
            states.push({ ...target, state: targetConverged ? 'terminal_cleaned' : 'found' });
            if (!targetConverged) allConverged = false;
          }
          for (const entry of states) {
            this.persist(run, { type: 'OPERATION_RECONCILED', runId: run.id, operationId: entry.operationId, kind: entry.kind, state: entry.state, ownerRef: run.sessionId });
          }
          if (!allConverged) {
            const active = states.find((entry) => entry.state !== 'proven_absent');
            if (active !== undefined && active.state !== 'terminal_cleaned') {
              return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${active.operationId}:${active.state}`);
            }
            // 查询不到操作只证明当前尚未登记，不能证明调用方未来不会继续提交；保持 blocked 与 inflight。
            return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${inflight.operationId}:absent_unconfirmed`);
          }
          if (run.cancelIntent === undefined && inflight.kind === 'agent' && recoveredAgentResult !== undefined) {
            const stage = run.stages.find((entry) => entry.id === inflight.stageId);
            if (stage === undefined || (stage.kind !== 'agent' && stage.kind !== 'task-loop')) return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:stage_mismatch`);
            if (stage.kind === 'agent' && stage.agent === 'main') return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:stage_mismatch`);
            const agentRole = stage.kind === 'agent' ? stage.agent : stage.agent;
            const raw = recoveredAgentResult.result;
            let content: unknown = raw.structured;
            if (content === undefined && typeof raw.output === 'string') content = parseRecoveredJson(raw.output);
            if (content === undefined) return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:terminal_result_missing`);
            if (typeof raw.agentId === 'string' && raw.agentId !== agentRole) return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:role_mismatch`);
            const expectedDigest = run.roleDigests?.[agentRole];
            if (expectedDigest !== undefined && typeof raw.agentDigest === 'string' && raw.agentDigest !== expectedDigest) return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:digest_mismatch`);
            const recoveredResult: AgentResult = {
              content,
              attempt: recoveredAgentResult.ref,
              role: agentRole,
              state: 'succeeded',
              ...(typeof raw.agentDigest === 'string' ? { agentDigest: raw.agentDigest } : {}),
            };
            try {
              delete run.inflight;
              delete run.blockReason;
              run.status = 'running';
              const recoveredAttemptKey = recoveredResult.attempt === undefined ? undefined : typeof recoveredResult.attempt === 'string' ? recoveredResult.attempt : `${recoveredResult.attempt.runId}:${recoveredResult.attempt.attemptId}`;
              const alreadyReceipted = (run.taskReceipts ?? []).some((receipt) => { const key = receipt.attempt === undefined ? undefined : typeof receipt.attempt === 'string' ? receipt.attempt : `${receipt.attempt.runId}:${receipt.attempt.attemptId}`; return key !== undefined && key === recoveredAttemptKey && receipt.stageId === stage.id; });
              if (stage.kind === 'task-loop') {
                const phase = run.taskPhase === 'green-agent' ? 'green' : run.taskPhase === 'red-agent' || run.taskPhase === undefined ? 'red' : undefined;
                if (phase === undefined) {
                  this.persist(run, { type: 'OPERATION_RECONCILED', runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: 'terminal_result_already_advanced', ownerRef: run.sessionId });
                  return this.advance(run);
                }
                const taskId = inflight.taskId;
                if (taskId === undefined) {
                  run.inflight = inflight;
                  return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:task_identity_missing`);
                }
                if (!alreadyReceipted) {
                    this.recordTaskReceipt(run, stage.id, agentRole, recoveredResult, inflight.startedAt, taskId, phase);
                }
                const nextPhase = phase === 'red' ? 'red-check' : 'green-check';
                run.taskPhase = nextPhase;
                this.persist(run, { type: 'OPERATION_RECONCILED', runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: 'terminal_result_applied', ownerRef: run.sessionId });
                this.persist(run, { type: 'TASK_PHASE', runId: run.id, phase: nextPhase, taskIndex: run.cursor.taskIndex });
                return this.advance(run);
              }
              const artifactRecorded = run.artifacts?.some((entry) => entry.stageId === stage.id && entry.id === stage.output.id) === true;
              if (run.cursor.stageId !== inflight.stageId || artifactRecorded) {
                this.persist(run, { type: 'OPERATION_RECONCILED', runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: 'terminal_result_already_advanced', ownerRef: run.sessionId });
                return this.advance(run);
              }
              if (!alreadyReceipted) {
                this.recordTaskReceipt(run, stage.id, stage.agent, recoveredResult, inflight.startedAt);
              }
              this.storeArtifact(run, stage.id, stage.output, recoveredResult.content);
              this.nextStage(run);
              this.persist(run, { type: 'OPERATION_RECONCILED', runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: 'terminal_result_applied', ownerRef: run.sessionId });
              this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
              return this.advance(run);
            } catch (error) {
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:result_invalid:${error instanceof Error ? error.message : String(error)}`);
            }
          }
          delete run.inflight;
          this.persist(run, { type: 'OPERATION_RECONCILED', runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: 'terminal_cleaned', ownerRef: run.sessionId });
          if (run.cancelIntent === undefined) {
            delete run.blockReason;
            this.persist(run, { type: 'RECOVERED', runId: run.id, cursor: run.cursor, status: run.status });
            return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${inflight.operationId}:result_not_applied`);
          }
        } catch (error) {
          return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${inflight.operationId}:lookup_failed:${error instanceof Error ? error.message : String(error)}`);
        }
      } else {
        return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
      }
    }
    if (run.pendingLease !== undefined) {
      const leaseError = await this.reconcilePendingLease(run);
      if (leaseError !== undefined) return this.block(run, leaseError);
    }
    if (run.cancelIntent !== undefined) return this.cancelWithWorkspace(run, run.cancelIntent.reason);
    if (run.status === 'blocked' && run.finalize === undefined) return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    if (run.status === 'running' || run.status === 'repairing') {
      if (run.cursor.step === 'review' || run.cursor.step === 'integration') return this.block(run, `RECONCILE_REQUIRED:phase_${run.cursor.step}`);
    }
    if (run.status === 'finalizing' || (run.status === 'blocked' && run.finalize !== undefined)) {
      if (run.finalize === undefined) return this.block(run, 'FINALIZE_RECONCILE_REQUIRED:missing_intent');
      const after = this.captureRunBaseline(run);
      if (after.digest !== run.finalize.snapshotDigest) return this.block(run, 'FINALIZE_RECONCILE_REQUIRED:snapshot_drift');
      const lockPath = path.join(dir, 'finalize.lock');
      if (existsSync(lockPath)) {
        let stale = false;
        try {
          const owner = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: number };
          if (typeof owner.pid === 'number' && owner.pid !== process.pid) {
            try { process.kill(owner.pid, 0); } catch { stale = true; }
          }
          if (owner.pid === process.pid) stale = true;
        } catch { stale = false; }
        if (!stale) return this.block(run, 'FINALIZE_LEASE_BUSY');
        try { unlinkSync(lockPath); } catch { /* best effort */ }
      }
      const workspaceResult = await this.closeWorkspace(run, 'finalize');
      if (!workspaceResult.ok) {
        this.persist(run, { type: 'WORKSPACE_CLOSE_UNKNOWN', runId: run.id, reason: workspaceResult.reason });
        return this.block(run, workspaceResult.reason);
      }
      if (this.pendingResponseDelivery(run)) {
        run.status = 'finalizing';
        delete run.blockReason;
        this.persist(run, { type: 'RESPONSE_DELIVERY_PENDING', runId: run.id, receipt: run.deliveryReceipt });
        return { run, action: 'awaiting-delivery', prompt: 'awaiting visible assistant response delivery' };
      }
      run.status = 'completed';
      delete run.blockReason;
      run.terminal = { snapshotDigest: run.finalize.snapshotDigest, changedPaths: run.finalize.changedPaths, completedAt: Date.now() };
      delete run.finalize;
      this.persist(run, { type: 'FINALIZE_RECEIPT', runId: run.id, snapshotDigest: run.terminal.snapshotDigest, changedPaths: run.terminal.changedPaths, recovered: true, ...(run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed }) });
      return { run, action: 'completed' };
    }
    this.persist(run, { type: 'RECOVERED', runId: run.id, cursor: run.cursor, status: run.status });
    return { run, action: 'awaiting-submit', prompt: `recovered run=${run.id} stage=${run.cursor.stageId} step=${run.cursor.step}` };
  }

  private pendingResponseDelivery(run: ManagedRun): boolean {
    if (run.target !== 'response') return false;
    const receipt = run.deliveryReceipt;
    if (receipt?.deliveryStatus !== 'pending') return false;
    return (run.delivery === 'document' && receipt.kind === 'response') || (run.delivery === 'report' && receipt.kind === 'report');
  }

  private codeBoundaryViolation(run: ManagedRun): string | undefined {
    if (run.delivery !== 'code') return undefined;
    const after = this.captureRunBaseline(run);
    const changedPaths = [...this.changedPathsFrom(run, after)];
    if (run.root !== run.originRoot) {
      const originBefore = run.originBase ?? run.base;
      const originAfter = captureGitBaseline(run.originRoot, {
        includeEntries: true,
        entryPaths: [...run.allowedPaths, ...(run.requestedPaths ?? [])],
        excludePaths: this.reportPaths(run),
      });
      const reportFiles = this.reportPaths(run);
      const originChanges = (originBefore.entries !== undefined && originAfter.entries !== undefined
        ? diffWorkspaceBaseline(originBefore, originAfter)
        : originAfter.changedPaths.filter((entry) => !originBefore.changedPaths.includes(entry)))
        .filter((entry) => !reportFiles.includes(entry));
      if (originChanges.length > 0) {
        const originIndex = this.stageIndex(run, run.cursor.stageId);
        const taskLoopIndex = run.stages.findIndex((entry) => entry.kind === 'task-loop');
        if (originIndex >= 0 && taskLoopIndex >= 0 && originIndex < taskLoopIndex) return `PREMATURE_CODE_CHANGE:${originChanges.join(',')}`;
        return `ORIGIN_ROOT_MODIFIED:${originChanges.join(',')}`;
      }
    }
    if (changedPaths.length === 0) return undefined;
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok) return `SCOPE_VIOLATION:${scope.outOfScope.join(',')}`;
    const implementIndex = run.stages.findIndex((entry) => entry.kind === 'task-loop');
    if (implementIndex < 0) return undefined;
    const testPaths = new Set(Object.values(run.checks).filter((check) => check.phase === 'red-green').flatMap((check) => [...check.dispatchInputs, ...(check.regression?.testInputs ?? [])]));
    const testDirs = [...new Set([...testPaths].map((entry) => entry.includes('/') ? `${entry.slice(0, entry.lastIndexOf('/'))}/` : '').filter(Boolean))];
    const nonTestChanges = changedPaths.filter((entry) => !testPaths.has(entry) && !testDirs.some((dir) => entry.startsWith(dir)));
    const currentIndex = this.stageIndex(run, run.cursor.stageId);
    if (currentIndex < implementIndex) return nonTestChanges.length > 0 ? `PREMATURE_CODE_CHANGE:${nonTestChanges.join(',')}` : undefined;
    const current = this.currentStage(run);
    if (current.kind !== 'task-loop') return undefined;
    const epoch = this.runEpoch(run);
    const redPassed = run.checkRecords.some((record) => record.phase === 'red' && record.passed && record.stageId === current.id && (record.epoch === undefined || record.epoch === epoch));
    if (redPassed) return undefined;
    if (run.cursor.step === 'green') return `TDD_RED_MISSING:${current.id}`;
    if (run.cursor.step === 'enter') return nonTestChanges.length > 0 ? `PREMATURE_CODE_CHANGE:${nonTestChanges.join(',')}` : undefined;
    if (nonTestChanges.length > 0) return `PREMATURE_CODE_CHANGE:${nonTestChanges.join(',')}`;
    return undefined;
  }

  private documentBoundaryViolation(run: ManagedRun): string | undefined {
    if (run.delivery !== 'document') return undefined;
    const after = this.captureRunBaseline(run);
    const changedPaths = diffWorkspaceBaseline(run.base, after).filter((entry) => !this.reportPaths(run).includes(entry));
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok) return `SCOPE_VIOLATION:${scope.outOfScope.join(',')}`;
    if (run.target !== 'project-file') return undefined;
    const taskLoop = run.stages.find((entry) => entry.kind === 'task-loop');
    if (taskLoop === undefined) return undefined;
    const current = this.currentStage(run);
    if (this.stageIndex(run, current.id) > this.stageIndex(run, taskLoop.id)) return undefined;
    const requested = run.requestedPaths ?? [];
    const premature = requested
      .map((candidate) => normalizeProjectPath(run.root, candidate) ?? candidate)
      .filter((candidate) => changedPaths.includes(candidate));
    if (premature.length > 0) return `PREMATURE_DELIVERY_WRITE:${premature.join(',')}`;
    return undefined;
  }

  async advance(run: ManagedRun): Promise<EngineResult> {
    if (run.status === 'completed') return { run, action: 'completed' };
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    if (run.status === 'blocked') return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    if (run.inflight !== undefined) return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
    const advanceLeaseError = await this.reconcilePendingLease(run);
    if (advanceLeaseError !== undefined) return { run, action: 'blocked', reason: advanceLeaseError };
    if (run.status === 'finalizing') return this.recover(run.id);
    if (run.cursor.step === 'await-approval') {
      const pendingStage = this.currentStage(run);
      if (pendingStage.kind === 'approval') return { run, action: 'awaiting-approval', prompt: `approval required for ${pendingStage.target}` };
    }
    run.status = 'running';
    this.persist(run, { type: 'STAGE_ENTER', runId: run.id, stageId: run.cursor.stageId, step: run.cursor.step });
    for (;;) {
      const stage = this.currentStage(run);
      if (run.cursor.step === 'enter' && run.delivery === 'document') {
        const violation = this.documentBoundaryViolation(run);
        if (violation !== undefined) return this.block(run, violation);
      }
      if (run.cursor.step === 'enter' && run.delivery === 'code') {
        const violation = this.codeBoundaryViolation(run);
        if (violation !== undefined) return this.block(run, violation);
      }
      if (stage.kind === 'task-loop' && run.delivery !== 'document' && stage.strategy === 'serial-sdd' && (run.cursor.step === 'red' || run.cursor.step === 'green')) {
        return this.serialTaskLoop(run, stage);
      }
      if (run.cursor.step === 'enter') {
        if (stage.kind === 'agent') {
          const existing = this.findArtifact(run, stage.output.id);
          if (existing !== undefined) {
            this.persist(run, { type: 'REUSED_ARTIFACT', runId: run.id, stageId: stage.id, artifactId: existing.id, epoch: this.runEpoch(run) });
            this.nextStage(run);
            this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
            continue;
          }
          if (stage.agent === 'main') {
            const inputs = (stage.inputs ?? []).map((id) => ({ id, content: this.findArtifact(run, id)?.content }));
            return { run, action: 'awaiting-submit', prompt: inputs.length === 0 ? stage.task : `${stage.task}\nINPUTS:${JSON.stringify(inputs)}` };
          }
          if (this.agentPort === undefined) return this.block(run, 'AGENT_PORT_UNAVAILABLE');
          const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)?.content).filter((value) => value !== undefined);
          let blockReason: string | undefined;
          const agentStartedAt = Date.now();
          const operationId = randomUUID();
          try {
            await this.withEffect(run, { kind: 'agent', stageId: stage.id, operationId }, (gate) => this.invokeAgent({ run, stageId: stage.id, agent: stage.agent, task: stage.task, output: stage.output, inputs, access: 'read', operationId, authorizeOperation: gate }), (result) => {
              this.recordTaskReceipt(run, stage.id, stage.agent, result, agentStartedAt);
              try {
                this.storeArtifact(run, stage.id, stage.output, result.content);
                this.nextStage(run);
                this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
              } catch (error) {
                blockReason = error instanceof Error ? error.message : String(error);
                throw error;
              }
            });
          } catch (error) {
            if (blockReason !== undefined) return this.block(run, blockReason);
            const fatal = this.fatalAgentReason(error);
            if (fatal !== undefined) return this.block(run, fatal);
            return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`);
          }
          continue;
        }
        if (stage.kind === 'approval') {
          run.cursor = { ...run.cursor, step: 'await-approval' };
          const targetArtifact = this.findArtifact(run, stage.target);
          if (targetArtifact !== undefined) run.approvalChallenge = { challengeId: randomUUID(), stageId: stage.id, target: stage.target, digest: targetArtifact.digest, epoch: this.runEpoch(run), createdAt: Date.now() };
          this.persist(run, { type: 'AWAIT_APPROVAL', runId: run.id, stageId: stage.id, target: stage.target, ...(run.approvalChallenge === undefined ? {} : { challengeDigest: run.approvalChallenge.digest, challengeId: run.approvalChallenge.challengeId }) });
          return { run, action: 'awaiting-approval', prompt: `approval required for ${stage.target}` };
        }
        if (stage.kind === 'fanout') {
          let fanoutResult: { ok: boolean; reason?: string } = { ok: false, reason: 'FANOUT_NOT_COMPLETED' };
          try {
            const fanoutOperationId = randomUUID();
            const childOperations: EffectChildOperation[] = [
              ...stage.agents.map((_, index) => ({ operationId: derivedOperationUuid(fanoutOperationId, `member:${index}`), kind: 'fanout-member' as const, taskIndex: index })),
              { operationId: derivedOperationUuid(fanoutOperationId, 'verifier'), kind: 'fanout-verifier' as const },
            ];
            const memberOperationIds = childOperations.filter((entry) => entry.kind === 'fanout-member').map((entry) => entry.operationId);
            const verifierOperationId = childOperations.find((entry) => entry.kind === 'fanout-verifier')!.operationId;
            await this.withEffect(run, { kind: 'fanout', stageId: stage.id, operationId: fanoutOperationId, childOperations }, (gate) => this.runFanout(run, stage, memberOperationIds, verifierOperationId, gate), (result) => {
              fanoutResult = { ok: result.ok, ...(result.reason === undefined ? {} : { reason: result.reason }) };
              if (result.commit !== undefined) {
                const commit = result.commit;
                for (let index = 0; index < commit.memberResults.length; index += 1) {
                  const memberResult = commit.memberResults[index];
                  if (memberResult !== undefined) this.recordTaskReceipt(run, stage.id, stage.agents[index]!, memberResult, commit.startedAt);
                }
                this.recordTaskReceipt(run, stage.id, stage.verifier, commit.verifier, commit.verifierStartedAt);
                try {
                  this.storeArtifact(run, stage.id, stage.output, commit.artifact);
                } catch (error) {
                  fanoutResult = { ok: false, reason: error instanceof Error ? error.message : String(error) };
                  return;
                }
                if (result.ok) {
                  this.nextStage(run);
                  this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
                }
              }
            });
          } catch (error) {
            return this.block(run, error instanceof Error ? error.message : String(error));
          }
          if (!fanoutResult.ok) {
            const reason = fanoutResult.reason ?? 'FANOUT_FAILED';
            return reason.startsWith('AGENT_FATAL:') || reason === 'AGENT_PORT_UNAVAILABLE' ? this.block(run, reason) : this.repairOrBlock(run, reason);
          }
          continue;
        }
        if (stage.kind === 'task-loop') {
          if (run.delivery === 'document') {
            run.cursor = { ...run.cursor, step: 'green' };
            this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'green' });
            return { run, action: 'awaiting-submit', prompt: 'write the final deliverable to the approved path and submit' };
          }
          if (stage.strategy === 'serial-sdd') return this.serialTaskLoop(run, stage);
          run.cursor = { ...run.cursor, step: 'red' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'red' });
          return { run, action: 'awaiting-submit', prompt: 'write a failing test and submit phase=red' };
        }
        if (stage.kind === 'verify') {
          if (run.delivery === 'document') {
            const validation = this.validateDocumentStage(run, false);
            if (!validation.ok) return this.block(run, validation.reason);
            run.deliveryReceipt = validation.receipt;
            this.persist(run, { type: 'DELIVERY_VERIFIED', runId: run.id, receipt: validation.receipt });
            this.nextStage(run);
            this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
            continue;
          }
          run.cursor = { ...run.cursor, step: 'integration' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'integration' });
          const result = await this.runChecks(run, 'integration', stage.id, undefined, { onPassed: () => {
            this.nextStage(run);
            this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
          } });
          if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'INTEGRATION_FAILED');
          continue;
        }
        if (stage.kind === 'review') {
          run.cursor = { ...run.cursor, step: 'review' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'review' });
          let artifactError: string | undefined;
          const result = await this.runReview(run, stage.id, stage.target, stage.agent, { ...(stage.inputs === undefined ? {} : { inputs: stage.inputs }), onAccepted: (record) => {
            if (stage.output === undefined) { this.nextStage(run); this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId }); return; }
            const targetArtifact = this.findArtifact(run, stage.target);
            const reviewKind = targetArtifact?.type === 'document' ? 'document' : 'code';
            try {
              this.storeArtifact(run, stage.id, stage.output, record.report, { reviewKind });
              this.nextStage(run);
              this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
            } catch (error) { artifactError = error instanceof Error ? error.message : String(error); throw error; }
          } });
          if (artifactError !== undefined) return this.block(run, artifactError);
          if (!result.ok) {
            const reason = result.reason ?? 'REVIEW_FAILED';
            return this.isFatalReviewReason(reason) ? this.block(run, reason) : this.handleReviewFailure(run, stage, stage.target, reason);
          }
          continue;
        }
        if (stage.kind === 'complete') {
          if (run.strategy === 'serial-sdd' && run.taskBindings.length > 0) {
            const tasks = this.taskItems(run);
            const regression = this.earliestRegression(run, tasks);
            if (regression !== undefined) {
              const taskLoop = run.stages.find((entry) => entry.kind === 'task-loop') as Extract<WorkflowStage, { kind: 'task-loop' }> | undefined;
              if (taskLoop !== undefined) {
                run.taskBindings = run.taskBindings.filter((entry) => {
                  const index = tasks.findIndex((candidate) => candidate.id === entry.taskId);
                  return index < regression.index;
                });
                this.restoreTaskCursor(run, taskLoop.id, regression.index, regression.reason);
                return this.serialTaskLoop(run, taskLoop);
              }
            }
          }
          const lockPath = path.join(this.runDir(run.id), 'finalize.lock');
          mkdirSync(this.runDir(run.id), { recursive: true, mode: 0o700 });
          let lockFd: number;
          try {
            lockFd = openSync(lockPath, 'wx', 0o600);
            writeFileSync(lockFd, JSON.stringify({ pid: process.pid, runId: run.id, startedAt: Date.now() }));
          } catch {
            return this.block(run, 'FINALIZE_LEASE_BUSY');
          }
          try {
            const isDocument = run.delivery === 'document';
            const after = this.captureRunBaseline(run);
            const changedPaths = isDocument
              ? diffWorkspaceBaseline(run.base, after).filter((entry) => !this.reportPaths(run).includes(entry))
              : this.changedPathsFrom(run, after);
            const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
            if (!scope.ok) return this.repairOrBlock(run, `SCOPE_VIOLATION:${scope.outOfScope.join(',')}`);
            if (isDocument) {
              if (run.target === 'response' && changedPaths.length > 0) return this.block(run, `RESPONSE_TARGET_FILE_WRITE:${changedPaths.join(',')}`);
              const previousReceipt = run.deliveryReceipt;
              const validation = this.validateDocumentStage(run, true);
              if (!validation.ok) return this.block(run, validation.reason);
              if (previousReceipt !== undefined) {
                const drift = verifyFileDeliveryReceipt(previousReceipt, run.root);
                if (!drift.ok) return this.block(run, drift.reason ?? 'DELIVERY_SNAPSHOT_DRIFT');
              }
              this.persist(run, {
                type: 'DELIVERY_RECHECKED',
                runId: run.id,
                previousFinalCopyDigest: previousReceipt?.finalCopyDigest ?? null,
                currentFinalCopyDigest: validation.receipt.finalCopyDigest ?? null,
                previousFiles: previousReceipt?.files ?? null,
                currentFiles: validation.receipt.files ?? null,
                formatChanged: JSON.stringify((previousReceipt?.files ?? []).map((file) => [file.path, file.format]))
                  !== JSON.stringify((validation.receipt.files ?? []).map((file) => [file.path, file.format])),
                receipt: validation.receipt,
              });
              run.deliveryReceipt = validation.receipt;
              this.persist(run, { type: 'DELIVERY_RECEIPT', runId: run.id, receipt: validation.receipt });
            } else if (run.delivery === 'report') {
              const reportArtifact = [...run.artifacts].reverse().find((entry) => entry.type === 'report' || entry.type === 'document')
                ?? [...run.artifacts].reverse().find((entry) => entry.type !== 'review' && entry.type !== 'findings');
              if (reportArtifact === undefined) return this.block(run, 'REPORT_DELIVERY_BODY_MISSING');
              if ((reportArtifact.type === 'report' || reportArtifact.type === 'document') && extractDocumentBody(reportArtifact.content) === undefined) {
                return this.block(run, 'REPORT_DELIVERY_BODY_MISSING');
              }
              const reportReceipt = buildReportDeliveryReceipt({
                runId: run.id,
                epoch: (run as unknown as { epoch?: number }).epoch ?? 1,
                contentDigest: reportArtifact.digest,
                artifactId: reportArtifact.id,
              });
              this.persist(run, {
                type: 'DELIVERY_RECHECKED',
                runId: run.id,
                previousFinalCopyDigest: null,
                currentFinalCopyDigest: reportArtifact.digest,
                previousFiles: null,
                currentFiles: null,
                formatChanged: false,
                receipt: reportReceipt,
              });
              run.deliveryReceipt = reportReceipt;
              this.persist(run, { type: 'DELIVERY_RECEIPT', runId: run.id, receipt: run.deliveryReceipt });
            }
            const hasTaskLoop = run.stages.some((entry) => entry.kind === 'task-loop');
            if (!isDocument && hasTaskLoop) {
              const epoch = this.runEpoch(run);
              const currentRecord = (record: CheckRecord): boolean => record.epoch === undefined || record.epoch === epoch;
              if (!run.checkRecords.some((record) => currentRecord(record) && record.phase === 'red' && record.passed)) return this.repairOrBlock(run, 'RED_CHECK_MISSING');
              if (!run.checkRecords.some((record) => currentRecord(record) && record.phase === 'green' && record.passed)) return this.repairOrBlock(run, 'GREEN_CHECK_MISSING');
              if (!run.checkRecords.some((record) => currentRecord(record) && record.phase === 'integration' && record.passed)) return this.repairOrBlock(run, 'INTEGRATION_CHECK_MISSING');
              if (run.strategy === 'serial-sdd') {
                const tasks = this.taskItems(run);
                for (const task of tasks) {
                  const taskLoopId = (run.stages.find((entry) => entry.kind === 'task-loop') as Extract<WorkflowStage, { kind: 'task-loop' }>).id;
                  const green = await this.runChecks(run, 'green', taskLoopId, task.checkIds);
                  if (!green.ok) return this.repairOrBlock(run, green.reason ?? 'PRIOR_EVIDENCE_INVALIDATED');
                }
              }
            }
            if (!isDocument) {
              const inputDrift = this.regressionInputDrift(run);
              if (inputDrift !== undefined) return this.repairOrBlock(run, inputDrift, 'red');
            }
            const requiredAcceptance = this.requiredAcceptance(run);
            if (requiredAcceptance.length > 0) {
              const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === 'plan');
              if (planArtifact !== undefined) {
                const tasks = parsePlanTasks(planArtifact.content, run.delivery !== 'document');
                const covered = new Set(tasks.flatMap((task) => task.acceptance));
                for (const id of requiredAcceptance) if (!covered.has(id)) return this.repairOrBlock(run, `ACCEPTANCE_UNCOVERED:${id}`);
              } else if (run.stages.some((entry) => entry.kind === 'agent' && entry.output.type === 'plan')) {
                return this.repairOrBlock(run, 'PLAN_ARTIFACT_MISSING');
              }
            }
            const staleApproval = this.revalidateApprovals(run);
            if (staleApproval !== undefined) return this.repairOrBlock(run, staleApproval);
            const acceptanceResult = this.verifyAcceptanceEvidence(run, after.digest);
            if (!acceptanceResult.ok) return this.repairOrBlock(run, acceptanceResult.reason);
            run.acceptanceEvidence = acceptanceResult.records;
            this.persist(run, { type: 'ACCEPTANCE_VERIFIED', runId: run.id, acceptanceIds: acceptanceResult.records.map((entry) => entry.acceptanceId), snapshotDigest: after.digest });
            const requirementResult = this.verifyRequirements(run);
            if (!requirementResult.ok) return this.repairOrBlock(run, requirementResult.reason);
            const reviewStages = run.stages.filter((entry): entry is Extract<WorkflowStage, { kind: 'review' }> => entry.kind === 'review');
            const snapshotReviews = reviewStages.filter((entry) => entry.target === 'changeset' || entry.target === 'review-input');
            const finalReview = snapshotReviews[snapshotReviews.length - 1]
              ?? ((run.strategy === 'readonly' && run.delivery === 'report') ? reviewStages[reviewStages.length - 1] : undefined);
            if (finalReview !== undefined) {
              const bound = run.reviews.filter((entry) => entry.stageId === finalReview.id && entry.fresh && this.reviewMatchesSnapshot(run, entry, after));
              if (run.strategy === 'readonly' && run.delivery === 'report') {
                if (bound.length === 0) {
                  const anyFreshFinal = run.reviews.some((entry) => entry.stageId === finalReview.id && entry.fresh);
                  return this.repairOrBlock(run, anyFreshFinal ? 'FINAL_REVIEW_SNAPSHOT_DRIFT' : 'REVIEW_MISSING');
                }
              } else {
                if (bound.length === 0) {
                  const anyFreshFinal = run.reviews.some((entry) => entry.stageId === finalReview.id && entry.fresh);
                  return this.repairOrBlock(run, anyFreshFinal ? 'FINAL_REVIEW_SNAPSHOT_DRIFT' : 'REVIEW_MISSING');
                }
                if (!bound.some((entry) => entry.report.verdict === 'pass')) return this.repairOrBlock(run, 'REVIEW_MISSING');
              }
            }
            run.status = 'finalizing';
            run.cursor = { ...run.cursor, step: 'complete' };
            run.finalize = { snapshotDigest: after.digest, changedPaths, beganAt: Date.now() };
            this.persist(run, { type: 'BEGIN_FINALIZE', runId: run.id, snapshotDigest: after.digest });
            const workspaceResult = await this.closeWorkspace(run, 'finalize');
            if (!workspaceResult.ok) {
              this.persist(run, { type: 'WORKSPACE_CLOSE_UNKNOWN', runId: run.id, reason: workspaceResult.reason });
              return this.block(run, workspaceResult.reason);
            }
            if (this.pendingResponseDelivery(run)) {
              this.persist(run, { type: 'RESPONSE_DELIVERY_PENDING', runId: run.id, receipt: run.deliveryReceipt });
              return { run, action: 'awaiting-delivery', prompt: 'awaiting visible assistant response delivery' };
            }
            run.status = 'completed';
            run.terminal = { snapshotDigest: after.digest, changedPaths, completedAt: Date.now() };
            delete run.finalize;
            this.persist(run, { type: 'FINALIZE_RECEIPT', runId: run.id, snapshotDigest: after.digest, changedPaths, ...(run.deliveryReceipt === undefined ? {} : { deliveryReceipt: run.deliveryReceipt }), ...(run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed }) });
            return { run, action: 'completed' };
          } finally {
            try { closeSync(lockFd); } catch { /* ignore */ }
            try { unlinkSync(lockPath); } catch { /* ignore */ }
          }
        }
        return this.block(run, 'UNKNOWN_STAGE');
      }
      return { run, action: 'awaiting-submit', prompt: `continue ${stage.id}` };
    }
  }

  private structuredRetention(content: unknown): Set<string> {
    const result = new Set<string>();
    if (!isRecord(content)) return result;
    if (Array.isArray(content.coverage)) for (const entry of content.coverage) if (typeof entry === 'string') result.add(entry);
    if (Array.isArray(content.dispositions)) {
      for (const entry of content.dispositions) if (isRecord(entry) && typeof entry.id === 'string') result.add(entry.id);
    }
    return result;
  }

  async submit(run: ManagedRun, payload: { readonly phase?: string; readonly content?: unknown }): Promise<EngineResult> {
    if (run.status === 'cancelled') return { run, action: 'cancelled', ...(run.cancelReason === undefined ? {} : { reason: run.cancelReason }) };
    if (run.inflight !== undefined) return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
    const submitLeaseError = await this.reconcilePendingLease(run);
    if (submitLeaseError !== undefined) return { run, action: 'blocked', reason: submitLeaseError };
    if (run.status === 'finalizing' && this.pendingResponseDelivery(run)) {
      return { run, action: 'awaiting-delivery', prompt: 'awaiting visible assistant response delivery' };
    }
    const stage = this.currentStage(run);
    if (run.status === 'blocked' || run.status === 'completed') return { run, action: run.status === 'completed' ? 'completed' : 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    if (stage.kind === 'agent' && stage.agent === 'main') {
      try {
        const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)).filter((entry): entry is ArtifactRecord => entry !== undefined);
        const retained = this.structuredRetention(payload.content);
        for (const input of inputs) {
          if (input.type === 'findings' && isRecord(input.content)) {
            const confirmed = Array.isArray(input.content.confirmedIds) ? input.content.confirmedIds : (Array.isArray(input.content.globalIds) ? input.content.globalIds : []);
            for (const globalId of confirmed) {
              if (typeof globalId === 'string' && !retained.has(globalId)) throw new Error(`FINDING_RETENTION_MISSING:${globalId}`);
            }
          }
          if (input.type === 'review' && isRecord(input.content) && Array.isArray(input.content.findings)) {
            for (const finding of input.content.findings) {
              if (isRecord(finding) && typeof finding.id === 'string' && !retained.has(finding.id)) throw new Error(`REVIEW_FINDING_RETENTION_MISSING:${finding.id}`);
            }
          }
        }
        const reviewInputs = inputs.filter((input) => input.type === 'review');
        if (reviewInputs.length > 1) {
          for (const input of reviewInputs) if (!retained.has(input.id)) throw new Error(`REVIEW_RECONCILIATION_MISSING:${input.id}`);
        }
        this.storeArtifact(run, stage.id, stage.output, payload.content);
      } catch (error) {
        return this.block(run, error instanceof Error ? error.message : String(error));
      }
      this.nextStage(run);
      return this.advance(run);
    }
    if (stage.kind === 'task-loop' && (stage.strategy === 'inline' || run.delivery === 'document')) {
      if (run.delivery === 'code') {
        const boundary = this.codeBoundaryViolation(run);
        if (boundary !== undefined) return this.block(run, boundary);
      }
      if (run.delivery === 'document') {
        this.nextStage(run);
        this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
        return this.advance(run);
      }
      if (run.cursor.step === 'red') {
        if (payload.phase !== 'red' && payload.phase !== undefined) return { run, action: 'awaiting-submit', reason: 'expected phase=red', prompt: 'write a failing test and submit phase=red' };
        const result = await this.runChecks(run, 'red', stage.id);
        if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'RED_FAILED', 'red');
        run.cursor = { ...run.cursor, step: 'green' };
        this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'green' });
        return { run, action: 'awaiting-submit', prompt: 'implement the fix and submit phase=green' };
      }
      if (run.cursor.step === 'green') {
        if (payload.phase !== 'green' && payload.phase !== undefined) return { run, action: 'awaiting-submit', reason: 'expected phase=green', prompt: 'implement the fix and submit phase=green' };
        const result = await this.runChecks(run, 'green', stage.id);
        if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'GREEN_FAILED', result.reason?.startsWith('REGRESSION_INPUT_CHANGED:') === true ? 'red' : 'green');
        const review = await this.runReview(run, stage.id, 'changeset', stage.reviewer ?? 'reviewer', { changeset: true });
        if (!review.ok) {
          const reason = review.reason ?? 'REVIEW_FAILED';
          return this.isFatalReviewReason(reason) ? this.block(run, reason) : this.repairOrBlock(run, reason);
        }
        this.nextStage(run);
        this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
        return this.advance(run);
      }
    }
    return this.advance(run);
  }
}
