import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { Journal } from './journal.ts';
import { readCheckDefinitions, type CheckDefinition } from './check.ts';
import { runCheck, type CheckRunEvidence } from './check-runner.ts';
import { greenPassed, redAssertionObserved } from './check-report.ts';
import { captureGitBaseline, committedChangedPaths, validateScope, type GitBaseline } from './scope.ts';
import { parseReviewReport, type ReviewReport } from './review-schema.ts';
import { canonicalJson } from './digest.ts';
import type { Delivery, Target } from './schema.ts';
import { compileVariant, digestWorkflowDefinition, type ManagedDefinition, type Risk, type WorkflowStage } from './schema.ts';

export type RunStatus = 'ready' | 'running' | 'repairing' | 'blocked' | 'finalizing' | 'completed' | 'cancelled';
export type CursorStep = 'enter' | 'red' | 'green' | 'integration' | 'review' | 'complete' | 'await-approval';

export interface ArtifactRecord {
  readonly id: string;
  readonly type: string;
  readonly digest: string;
  readonly content: unknown;
  readonly stageId: string;
}

export interface CheckRecord {
  readonly id: string;
  readonly checkId: string;
  readonly phase: 'red' | 'green' | 'integration';
  readonly stageId: string;
  readonly evidence: CheckRunEvidence;
  readonly passed: boolean;
}

export interface ReviewRecord {
  readonly id: string;
  readonly stageId: string;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly fresh: boolean;
  readonly packageDigest: string;
  readonly report: ReviewReport;
}

export interface ApprovalRecord {
  readonly stageId: string;
  readonly target: string;
  readonly digest: string;
  readonly approvedAt: number;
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

export interface ManagedRun {
  readonly version: 3;
  readonly id: string;
  readonly sessionId: string;
  readonly workflowId: string;
  readonly definitionDigest: string;
  readonly variant: Risk;
  readonly risk: Risk;
  readonly strategy: 'readonly' | 'inline' | 'serial-sdd';
  readonly delivery: Delivery;
  readonly target: Target;
  readonly goal: string;
  readonly root: string;
  readonly originRoot: string;
  readonly worktree?: { readonly path: string; readonly baseOid: string };
  readonly workspaceRef?: { readonly workspaceId: string; readonly generation: number };
  readonly allowedPaths: readonly string[];
  readonly stages: readonly WorkflowStage[];
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  readonly base: GitBaseline;
  status: RunStatus;
  cursor: { stageId: string; step: CursorStep; round: number; taskIndex: number };
  artifacts: ArtifactRecord[];
  checkRecords: CheckRecord[];
  reviews: ReviewRecord[];
  rejectedReviewAttempts: { readonly runId: string; readonly attemptId: string }[];
  approvals: ApprovalRecord[];
  repairs: number;
  maxRepairs: number;
  delegations: number;
  maxDelegations: number;
  blockReason?: string;
  createdAt: number;
  updatedAt: number;
  terminal?: { readonly snapshotDigest: string; readonly changedPaths: readonly string[]; readonly completedAt: number };
}

export interface ReviewerResult {
  readonly raw: unknown;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly fresh: boolean;
  readonly packageDigest?: string;
}

export interface ReviewerPort {
  review(input: {
    readonly run: ManagedRun;
    readonly stageId: string;
    readonly agent: string;
    readonly target: string;
    readonly packageDigest: string;
    readonly changedPaths: readonly string[];
  }): Promise<ReviewerResult>;
}

export interface AgentResult {
  readonly content: unknown;
  readonly attempt?: { readonly runId: string; readonly attemptId: string };
}

export interface AgentPort {
  run(input: {
    readonly run: ManagedRun;
    readonly stageId: string;
    readonly agent: string;
    readonly task: string;
    readonly output: { readonly id: string; readonly type: string };
    readonly inputs: readonly unknown[];
    readonly access: 'read' | 'write';
  }): Promise<AgentResult>;
}

export interface EngineDeps {
  readonly agentDir: string;
  readonly reviewer?: ReviewerPort;
  readonly agentPort?: AgentPort;
}

export interface EngineResult {
  readonly run: ManagedRun;
  readonly action: 'awaiting-submit' | 'awaiting-review' | 'awaiting-approval' | 'advanced' | 'completed' | 'blocked';
  readonly reason?: string;
  readonly prompt?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parsePlanTasks(content: unknown): TaskPlanItem[] {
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
    return {
      id, title, brief,
      dependencies: strings(item.dependencies, 'dependencies', false),
      ownedPaths: strings(item.ownedPaths, 'ownedPaths', false),
      acceptance: strings(item.acceptance, 'acceptance', false),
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
    if (task.checkIds.length === 0) throw new Error(`TASK_CHECKS_MISSING:${task.id}`);
    void index;
  });
  return tasks;
}

function contentDigest(content: unknown): string {
  return createHash('sha256').update(canonicalJson(content)).digest('hex');
}

export class WorkflowEngine {
  private readonly agentDir: string;
  private readonly reviewer: ReviewerPort | undefined;
  private readonly agentPort: AgentPort | undefined;

  constructor(deps: EngineDeps) {
    this.agentDir = deps.agentDir;
    this.reviewer = deps.reviewer;
    this.agentPort = deps.agentPort;
  }

  private runDir(runId: string): string { return path.join(this.agentDir, 'workflows', 'v3', 'runs', runId); }

  private persist(run: ManagedRun, event: unknown): void {
    const dir = this.runDir(run.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const journal = new Journal(dir);
    journal.append(event);
    run.updatedAt = Date.now();
    journal.checkpoint(run);
  }

  load(runId: string): ManagedRun | undefined {
    const dir = this.runDir(runId);
    if (!existsSync(path.join(dir, 'state.json'))) return undefined;
    const restored = new Journal(dir).restore();
    return restored.state as ManagedRun | undefined;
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
  }): ManagedRun {
    if (input.goal.trim().length === 0) throw new Error('GOAL_REQUIRED');
    if (input.loaded.definition.execution !== 'managed') throw new Error('NOT_MANAGED_WORKFLOW');
    if (input.loaded.definition.delivery === 'code' && !input.allowedPaths.length) throw new Error('G0_SCOPE_REQUIRED');
    const compiled = compileVariant(input.loaded.definition, input.risk, input.target ?? 'response');
    const checks = readCheckDefinitions(this.agentDir);
    const redGreen = Object.values(checks).filter((check) => check.phase === 'red-green');
    if (compiled.stages.some((stage) => stage.kind === 'task-loop') && redGreen.length === 0) throw new Error('CHECK_MANIFEST_REQUIRED');
    const base = captureGitBaseline(input.root);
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
    }
    const now = Date.now();
    const run: ManagedRun = {
      version: 3,
      id: runId,
      sessionId: input.sessionId,
      workflowId: input.loaded.id,
      definitionDigest: digestWorkflowDefinition(input.loaded.definition),
      variant: input.risk,
      risk: input.risk,
      strategy: compiled.effectiveStrategy,
      delivery: input.loaded.definition.delivery,
      target: input.target ?? 'response',
      goal: input.goal,
      root,
      originRoot: input.root,
      ...(worktree === undefined ? {} : { worktree }),
      ...(input.workspaceRef === undefined ? {} : { workspaceRef: input.workspaceRef }),
      allowedPaths: [...input.allowedPaths],
      stages: compiled.stages,
      checks,
      base,
      status: 'ready',
      cursor: { stageId: first.id, step: 'enter', round: 0, taskIndex: 0 },
      artifacts: [],
      checkRecords: [],
      reviews: [],
      rejectedReviewAttempts: [],
      approvals: [],
      repairs: 0,
      maxRepairs: Math.min(input.maxRepairs ?? compiled.variant.budget?.maxRepairRounds ?? 3, 10),
      delegations: 0,
      maxDelegations: Math.min(compiled.variant.budget?.maxDelegations ?? 16, 64),
      createdAt: now,
      updatedAt: now,
    };
    this.persist(run, { type: 'RUN_CREATED', runId: run.id, goal: run.goal, workflowId: run.workflowId, variant: run.variant, baseDigest: base.digest, strategy: run.strategy, ...(worktree === undefined ? {} : { worktree: worktree.path }) });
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
    return Object.values(run.checks).flatMap((check) => check.report === undefined ? [] : [check.report.path]);
  }

  private changedPathsFrom(run: ManagedRun, after: GitBaseline): string[] {
    const reportFiles = this.reportPaths(run);
    const committed = run.base.head === null ? [] : committedChangedPaths(run.root, run.base.head);
    return [...new Set([...run.base.changedPaths, ...after.changedPaths, ...committed])].filter((entry) => !reportFiles.includes(entry)).sort();
  }

  private currentChangedPaths(run: ManagedRun): string[] {
    return this.changedPathsFrom(run, captureGitBaseline(run.root));
  }

  private async runChecks(run: ManagedRun, phase: 'red' | 'green' | 'integration', stageId: string, checkIds?: readonly string[]): Promise<{ ok: boolean; reason?: string }> {
    const checks = phase === 'red'
      ? this.checkOf(run, 'red-green', checkIds)
      : phase === 'green'
        ? this.checkOf(run, 'green', checkIds)
        : this.checkOf(run, 'integration');
    if (checks.length === 0) return { ok: false, reason: `CHECK_MISSING:${phase}` };
    for (const check of checks) {
      let evidence: CheckRunEvidence;
      try {
        evidence = await runCheck({ definition: check, root: run.root });
      } catch (error) {
        return { ok: false, reason: `CHECK_EXECUTION_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
      const passed = phase === 'red' ? redAssertionObserved(evidence, check) : greenPassed(evidence, check);
      const record: CheckRecord = { id: randomUUID(), checkId: check.id, phase, stageId, evidence, passed };
      run.checkRecords.push(record);
      run.updatedAt = Date.now();
      this.persist(run, { type: 'CHECK_RECORDED', runId: run.id, checkId: check.id, phase, evidenceId: record.id, exitCode: evidence.exitCode, cleanup: evidence.cleanup, timedOut: evidence.timedOut, passed });
      if (!passed) return { ok: false, reason: phase === 'red' ? 'RED_ASSERTION_NOT_OBSERVED' : `GREEN_NOT_PASSED:${check.id}` };
    }
    return { ok: true };
  }

  private async runReview(run: ManagedRun, stageId: string, target: string, agent: string, options: { changeset?: boolean; taskId?: string } = {}): Promise<{ ok: boolean; reason?: string; failed?: boolean }> {
    if (this.reviewer === undefined) return { ok: false, reason: 'REVIEWER_UNAVAILABLE' };
    if (run.delegations >= run.maxDelegations) return { ok: false, reason: 'DELEGATION_BUDGET_EXHAUSTED' };
    run.delegations += 1;
    const after = captureGitBaseline(run.root);
    const changedPaths = this.changedPathsFrom(run, after);
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok) return { ok: false, reason: `SCOPE_VIOLATION:${scope.outOfScope.join(',')}` };
    const targetArtifact = this.findArtifact(run, target);
    const packageDigest = targetArtifact === undefined ? after.digest : contentDigest({ snapshot: after.digest, target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } });
    const reviewTargetKind = options.changeset === true ? 'changeset' : (targetArtifact === undefined ? 'external' : targetArtifact.type);
    let result: ReviewerResult;
    try {
      result = await this.reviewer.review({ run, stageId, agent, target: options.taskId === undefined ? target : `${target}@${options.taskId}`, packageDigest, changedPaths });
    } catch (error) {
      return { ok: false, reason: `REVIEWER_ERROR:${error instanceof Error ? error.message : String(error)}` };
    }
    const reviewKind = reviewTargetKind === 'document' ? 'document' : 'code';
    let report: ReviewReport;
    try {
      report = parseReviewReport(result.raw, { kind: reviewKind === 'document' ? 'document' : 'code' });
    } catch (error) {
      return this.recordRejectedReview(run, stageId, result.attempt, `REVIEW_SCHEMA_INVALID:${error instanceof Error ? error.message : String(error)}`);
    }
    const attemptUsed = run.reviews.some((entry) => entry.attempt.runId === result.attempt.runId && entry.attempt.attemptId === result.attempt.attemptId)
      || run.rejectedReviewAttempts.some((entry) => entry.runId === result.attempt.runId && entry.attemptId === result.attempt.attemptId);
    if (attemptUsed) return this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_ATTEMPT_REUSED');
    if (report.reviewedPackageDigest !== packageDigest) return this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_PACKAGE_DIGEST_MISMATCH');
    const afterReview = captureGitBaseline(run.root);
    if (afterReview.digest !== after.digest) return this.recordRejectedReview(run, stageId, result.attempt, 'REVIEW_SNAPSHOT_DRIFT');
    const record: ReviewRecord = { id: randomUUID(), stageId, attempt: result.attempt, fresh: result.fresh, packageDigest, report };
    run.reviews.push(record);
    run.updatedAt = Date.now();
    this.persist(run, { type: 'REVIEW_RECORDED', runId: run.id, stageId, reviewId: record.id, verdict: report.verdict, attempt: result.attempt, fresh: result.fresh, packageDigest });
    if (!result.fresh) return { ok: false, reason: 'REVIEW_NOT_FRESH' };
    const allowFailedReport = run.strategy === 'readonly' && (run.delivery === 'report' || run.delivery === 'document');
    if (report.verdict !== 'pass') {
      if (allowFailedReport) return { ok: true, failed: true };
      return { ok: false, reason: `REVIEW_${report.verdict.toUpperCase()}` };
    }
    if (report.dimensions.spec !== 'pass' || (reviewKind === 'code' && report.dimensions.quality !== 'pass') || (reviewKind === 'document' && report.dimensions.quality === 'fail')) return { ok: false, reason: 'REVIEW_DIMENSIONS_FAILED' };
    if (report.findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high')) return { ok: false, reason: 'REVIEW_HIGH_FINDING' };
    return { ok: true };
  }

  private recordRejectedReview(run: ManagedRun, stageId: string, attempt: { runId: string; attemptId: string }, reason: string): { ok: boolean; reason: string } {
    run.rejectedReviewAttempts.push({ ...attempt });
    this.persist(run, { type: 'REVIEW_REJECTED', runId: run.id, stageId, attempt, reason });
    return { ok: false, reason };
  }

  private repairOrBlock(run: ManagedRun, reason: string, step: 'red' | 'green' = 'green'): EngineResult {
    run.repairs += 1;
    if (run.repairs > run.maxRepairs) {
      run.status = 'blocked';
      run.blockReason = `REPAIR_LIMIT:${reason}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    }
    const taskLoop = run.stages.find((stage) => stage.kind === 'task-loop');
    if (taskLoop === undefined) {
      run.status = 'blocked';
      run.blockReason = `BLOCKED:${reason}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return { run, action: 'blocked', reason: run.blockReason };
    }
    run.status = 'repairing';
    run.cursor = { ...run.cursor, stageId: taskLoop.id, step, round: run.cursor.round + 1 };
    this.persist(run, { type: 'REPAIRING', runId: run.id, reason, step: run.cursor.step, round: run.cursor.round });
    return { run, action: 'awaiting-submit', ...(reason === undefined ? {} : { reason }), prompt: `repair required: ${reason}` };
  }

  private findArtifact(run: ManagedRun, id: string): ArtifactRecord | undefined {
    return [...run.artifacts].reverse().find((entry) => entry.id === id);
  }

  private validateArtifact(output: { readonly id: string; readonly type: string }, content: unknown): unknown {
    if (!isRecord(content)) throw new Error('INVALID_ARTIFACT:object required');
    if (output.type === 'requirements') {
      if (!Array.isArray(content.acceptance) || content.acceptance.length === 0 || content.acceptance.some((entry) => typeof entry !== 'string')) throw new Error('INVALID_ARTIFACT:acceptance required');
      if (typeof content.goal !== 'string' || content.goal.length === 0) throw new Error('INVALID_ARTIFACT:goal required');
    } else if (output.type === 'spec') {
      if (typeof content.summary !== 'string' || typeof content.design !== 'string' || !Array.isArray(content.acceptance) || !Array.isArray(content.risks)) throw new Error('INVALID_ARTIFACT:spec shape');
    } else if (output.type === 'plan') {
      parsePlanTasks(content);
    } else if (output.type === 'report' || output.type === 'document') {
      if (typeof content.body !== 'string' || content.body.trim().length === 0 || !Array.isArray(content.coverage) || !Array.isArray(content.evidenceRefs)) throw new Error(`INVALID_ARTIFACT:${output.type} shape`);
    } else if (output.type === 'review') {
      parseReviewReport(content, { kind: 'code' });
    } else if (output.type === 'findings') {
      if (!Array.isArray(content.findings) && !(Array.isArray(content.globalIds) && Array.isArray(content.members) && isRecord(content.verifier))) throw new Error('INVALID_ARTIFACT:findings shape');
    }
    return content;
  }

  private storeArtifact(run: ManagedRun, stageId: string, output: { readonly id: string; readonly type: string }, content: unknown): void {
    const validated = this.validateArtifact(output, content);
    const digest = contentDigest(validated);
    run.artifacts.push({ id: output.id, type: output.type, digest, content: validated, stageId });
    this.persist(run, { type: 'ARTIFACT', runId: run.id, stageId, artifactId: output.id, artifactType: output.type, digest });
  }

  private async runFanout(run: ManagedRun, stage: Extract<WorkflowStage, { kind: 'fanout' }>): Promise<{ ok: boolean; reason?: string }> {
    if (this.agentPort === undefined) return { ok: false, reason: 'AGENT_PORT_UNAVAILABLE' };
    if (run.delegations + stage.agents.length + 1 > run.maxDelegations) return { ok: false, reason: 'DELEGATION_BUDGET_EXHAUSTED' };
    run.delegations += stage.agents.length + 1;
    const members: Array<{ content: unknown; attempt?: { runId: string; attemptId: string } }> = [];
    const findingIds: string[] = [];
    for (let index = 0; index < stage.agents.length; index += 1) {
      const agent = stage.agents[index]!;
      const task = stage.tasks[index]!;
      let result: AgentResult;
      try {
        result = await this.agentPort.run({ run, stageId: stage.id, agent, task, output: { id: `member-${index}`, type: 'findings' }, inputs: [], access: 'read' });
      } catch (error) {
        return { ok: false, reason: `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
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
    try {
      verifier = await this.agentPort.run({ run, stageId: stage.id, agent: stage.verifier, task: `verify findings ${findingIds.join(', ')}`, output: { id: stage.output.id, type: 'findings' }, inputs: members.map((member) => member.content), access: 'read' });
    } catch (error) {
      return { ok: false, reason: `VERIFIER_ERROR:${error instanceof Error ? error.message : String(error)}` };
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
    this.storeArtifact(run, stage.id, stage.output, { members, verifier: { results }, globalIds: findingIds });
    return { ok: true };
  }

  private taskItems(run: ManagedRun): TaskPlanItem[] {
    const plan = [...run.artifacts].reverse().find((entry) => entry.type === 'plan');
    if (plan === undefined) throw new Error('TASKS_MISSING');
    return parsePlanTasks(plan.content);
  }

  async approve(run: ManagedRun, stageId: string): Promise<EngineResult> {
    const stage = this.currentStage(run);
    if (run.cursor.stageId !== stageId || stage.kind !== 'approval') return { run, action: 'blocked', reason: `NOT_APPROVAL_STAGE:${stageId}` };
    const artifact = this.findArtifact(run, stage.target);
    if (artifact === undefined) return { run, action: 'blocked', reason: `APPROVAL_TARGET_MISSING:${stage.target}` };
    const digest = contentDigest(artifact.content);
    if (digest !== artifact.digest) return this.block(run, `APPROVAL_ARTIFACT_DRIFT:${stage.target}`);
    run.approvals.push({ stageId, target: stage.target, digest, approvedAt: Date.now() });
    this.persist(run, { type: 'APPROVED', runId: run.id, stageId, target: stage.target, digest });
    this.nextStage(run);
    return this.advance(run);
  }

  async reject(run: ManagedRun, stageId: string): Promise<EngineResult> {
    const stage = this.currentStage(run);
    if (run.cursor.stageId !== stageId || stage.kind !== 'approval') return { run, action: 'blocked', reason: `NOT_APPROVAL_STAGE:${stageId}` };
    this.persist(run, { type: 'REJECTED', runId: run.id, stageId, target: stage.target });
    const producerIndex = run.stages.findIndex((entry) => entry.id === stage.id) - 2;
    const producer = producerIndex >= 0 ? run.stages[producerIndex] : undefined;
    if (producer !== undefined) {
      run.cursor = { ...run.cursor, stageId: producer.id, step: 'enter', taskIndex: 0 };
      run.status = 'running';
      this.persist(run, { type: 'STEP', runId: run.id, stageId: producer.id, step: 'enter' });
      return { run, action: 'awaiting-submit', prompt: `approval rejected; return to ${producer.id}` };
    }
    return this.block(run, 'APPROVAL_REJECTED');
  }

  private async serialTaskLoop(run: ManagedRun, stage: Extract<WorkflowStage, { kind: 'task-loop' }>): Promise<EngineResult> {
    if (this.agentPort === undefined) return { run, action: 'blocked', reason: 'AGENT_PORT_UNAVAILABLE' };
    const stale = this.revalidateApprovals(run);
    if (stale !== undefined) return this.block(run, stale);
    let tasks: TaskPlanItem[];
    try { tasks = this.taskItems(run); } catch (error) { return this.block(run, error instanceof Error ? error.message : String(error)); }
    const startIndex = run.cursor.taskIndex;
    const resumeStep = run.cursor.step === 'green' ? 'green' : 'red';
    let step: 'red' | 'green' = resumeStep;
    for (let taskIndex = startIndex; taskIndex < tasks.length; taskIndex += 1) {
      const task = tasks[taskIndex]!;
      if (taskIndex > startIndex) step = 'red';
      if (step === 'red') {
        run.cursor = { ...run.cursor, stageId: stage.id, step: 'red', taskIndex };
        this.persist(run, { type: 'TASK_ENTER', runId: run.id, stageId: stage.id, taskId: task.id, round: run.cursor.round });
        try {
          await this.agentPort.run({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] write failing test and report red: ${task.brief}`, output: { id: `task-${task.id}`, type: 'report' }, inputs: [], access: 'write' });
        } catch (error) { return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`, 'red'); }
        const red = await this.runChecks(run, 'red', stage.id, task.checkIds);
        if (!red.ok) return this.repairOrBlock(run, red.reason ?? 'RED_FAILED', 'red');
        step = 'green';
        run.cursor = { ...run.cursor, step: 'green' };
        this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'green', taskIndex });
      }
      try {
        await this.agentPort.run({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] implement green: ${task.brief}`, output: { id: `task-${task.id}`, type: 'report' }, inputs: [], access: 'write' });
      } catch (error) { return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`, 'green'); }
      const green = await this.runChecks(run, 'green', stage.id, task.checkIds);
      if (!green.ok) return this.repairOrBlock(run, green.reason ?? 'GREEN_FAILED', 'green');
      const review = await this.runReview(run, stage.id, 'changeset', stage.reviewer ?? 'reviewer', { changeset: true, taskId: task.id });
      if (!review.ok) return this.repairOrBlock(run, review.reason ?? 'REVIEW_FAILED', 'green');
    }
    this.nextStage(run);
    this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
    return this.advance(run);
  }

  private revalidateApprovals(run: ManagedRun): string | undefined {
    for (const approval of run.approvals) {
      const artifact = this.findArtifact(run, approval.target);
      if (artifact === undefined) return `APPROVAL_TARGET_MISSING:${approval.target}`;
      if (artifact.digest !== approval.digest) return `APPROVAL_STALE:${approval.target}`;
    }
    return undefined;
  }

  private block(run: ManagedRun, reason: string): EngineResult {
    run.status = 'blocked';
    run.blockReason = reason;
    this.persist(run, { type: 'BLOCKED', runId: run.id, reason });
    return { run, action: 'blocked', reason };
  }

  async advance(run: ManagedRun): Promise<EngineResult> {
    if (run.status === 'completed' || run.status === 'cancelled') return { run, action: 'completed' };
    if (run.status === 'blocked') return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    run.status = 'running';
    this.persist(run, { type: 'STAGE_ENTER', runId: run.id, stageId: run.cursor.stageId, step: run.cursor.step });
    for (;;) {
      const stage = this.currentStage(run);
      if (stage.kind === 'task-loop' && stage.strategy === 'serial-sdd' && (run.cursor.step === 'red' || run.cursor.step === 'green')) {
        return this.serialTaskLoop(run, stage);
      }
      if (run.cursor.step === 'enter') {
        if (stage.kind === 'agent') {
          if (stage.agent === 'main') {
            const inputs = (stage.inputs ?? []).map((id) => ({ id, content: this.findArtifact(run, id)?.content }));
            return { run, action: 'awaiting-submit', prompt: inputs.length === 0 ? stage.task : `${stage.task}\nINPUTS:${JSON.stringify(inputs)}` };
          }
          if (this.agentPort === undefined) return this.block(run, 'AGENT_PORT_UNAVAILABLE');
          const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)?.content).filter((value) => value !== undefined);
          let result: AgentResult;
          try {
            result = await this.agentPort.run({ run, stageId: stage.id, agent: stage.agent, task: stage.task, output: stage.output, inputs, access: 'read' });
          } catch (error) {
            return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`);
          }
          try { this.storeArtifact(run, stage.id, stage.output, result.content); } catch (error) { return this.block(run, error instanceof Error ? error.message : String(error)); }
          this.nextStage(run);
          this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
          continue;
        }
        if (stage.kind === 'approval') {
          run.cursor = { ...run.cursor, step: 'await-approval' };
          this.persist(run, { type: 'AWAIT_APPROVAL', runId: run.id, stageId: stage.id, target: stage.target });
          return { run, action: 'awaiting-approval', prompt: `approval required for ${stage.target}` };
        }
        if (stage.kind === 'fanout') {
          const result = await this.runFanout(run, stage);
          if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'FANOUT_FAILED');
          this.nextStage(run);
          this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
          continue;
        }
        if (stage.kind === 'task-loop') {
          if (stage.strategy === 'serial-sdd') return this.serialTaskLoop(run, stage);
          run.cursor = { ...run.cursor, step: 'red' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'red' });
          return { run, action: 'awaiting-submit', prompt: 'write a failing test and submit phase=red' };
        }
        if (stage.kind === 'verify') {
          run.cursor = { ...run.cursor, step: 'integration' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'integration' });
          const result = await this.runChecks(run, 'integration', stage.id);
          if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'INTEGRATION_FAILED');
          this.nextStage(run);
          this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
          continue;
        }
        if (stage.kind === 'review') {
          run.cursor = { ...run.cursor, step: 'review' };
          this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'review' });
          const result = await this.runReview(run, stage.id, stage.target, stage.agent);
          if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'REVIEW_FAILED');
          if (stage.output !== undefined && run.reviews.length > 0) {
            const last = run.reviews.at(-1)!;
            try { this.storeArtifact(run, stage.id, stage.output, last.report); } catch (error) { return this.block(run, error instanceof Error ? error.message : String(error)); }
          }
          this.nextStage(run);
          this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
          continue;
        }
        if (stage.kind === 'complete') {
          const lockPath = path.join(this.runDir(run.id), 'finalize.lock');
          mkdirSync(this.runDir(run.id), { recursive: true, mode: 0o700 });
          let lockFd: number;
          try {
            lockFd = openSync(lockPath, 'wx', 0o600);
          } catch {
            return this.block(run, 'FINALIZE_LEASE_BUSY');
          }
          try {
            const after = captureGitBaseline(run.root);
            const changedPaths = this.changedPathsFrom(run, after);
            const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
            if (!scope.ok) return this.repairOrBlock(run, `SCOPE_VIOLATION:${scope.outOfScope.join(',')}`);
            const hasTaskLoop = run.stages.some((entry) => entry.kind === 'task-loop');
            if (hasTaskLoop) {
              if (!run.checkRecords.some((record) => record.phase === 'red' && record.passed)) return this.repairOrBlock(run, 'RED_CHECK_MISSING');
              if (!run.checkRecords.some((record) => record.phase === 'green' && record.passed)) return this.repairOrBlock(run, 'GREEN_CHECK_MISSING');
              if (!run.checkRecords.some((record) => record.phase === 'integration' && record.passed)) return this.repairOrBlock(run, 'INTEGRATION_CHECK_MISSING');
              if (run.strategy === 'serial-sdd') {
                const tasks = this.taskItems(run);
                for (const task of tasks) {
                  const taskLoopId = (run.stages.find((entry) => entry.kind === 'task-loop') as Extract<WorkflowStage, { kind: 'task-loop' }>).id;
                  const green = await this.runChecks(run, 'green', taskLoopId, task.checkIds);
                  if (!green.ok) return this.repairOrBlock(run, green.reason ?? 'PRIOR_EVIDENCE_INVALIDATED');
                }
              }
            }
            const staleApproval = this.revalidateApprovals(run);
            if (staleApproval !== undefined) return this.repairOrBlock(run, staleApproval);
            const hasReview = run.stages.some((entry) => entry.kind === 'review');
            if (hasReview) {
              if (run.strategy === 'readonly' && (run.delivery === 'report' || run.delivery === 'document')) {
                if (!run.reviews.some((entry) => entry.fresh)) return this.repairOrBlock(run, 'REVIEW_MISSING');
              } else {
                if (!run.reviews.some((entry) => entry.report.verdict === 'pass' && entry.fresh)) return this.repairOrBlock(run, 'REVIEW_MISSING');
                if (!run.reviews.some((entry) => entry.report.verdict === 'pass' && entry.fresh && entry.packageDigest === after.digest)) return this.repairOrBlock(run, 'FINAL_REVIEW_SNAPSHOT_DRIFT');
              }
            }
            run.status = 'finalizing';
            run.cursor = { ...run.cursor, step: 'complete' };
            this.persist(run, { type: 'BEGIN_FINALIZE', runId: run.id, snapshotDigest: after.digest });
            run.status = 'completed';
            run.terminal = { snapshotDigest: after.digest, changedPaths, completedAt: Date.now() };
            this.persist(run, { type: 'FINALIZE_RECEIPT', runId: run.id, snapshotDigest: after.digest, changedPaths });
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

  async submit(run: ManagedRun, payload: { readonly phase?: string; readonly content?: unknown }): Promise<EngineResult> {
    const stage = this.currentStage(run);
    if (run.status === 'blocked' || run.status === 'completed') return { run, action: run.status === 'completed' ? 'completed' : 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    if (stage.kind === 'agent' && stage.agent === 'main') {
      try {
        const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)).filter((entry): entry is ArtifactRecord => entry !== undefined);
        for (const input of inputs) {
          if (input.type !== 'findings' || !isRecord(input.content) || !Array.isArray(input.content.globalIds)) continue;
          const serialized = JSON.stringify(payload.content ?? {});
          for (const globalId of input.content.globalIds) {
            if (typeof globalId === 'string' && !serialized.includes(globalId)) throw new Error(`FINDING_RETENTION_MISSING:${globalId}`);
          }
        }
        this.storeArtifact(run, stage.id, stage.output, payload.content);
      } catch (error) {
        return this.block(run, error instanceof Error ? error.message : String(error));
      }
      this.nextStage(run);
      return this.advance(run);
    }
    if (stage.kind === 'task-loop' && stage.strategy === 'inline') {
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
        if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'GREEN_FAILED');
        const review = await this.runReview(run, stage.id, 'changeset', stage.reviewer ?? 'reviewer', { changeset: true });
        if (!review.ok) return this.repairOrBlock(run, review.reason ?? 'REVIEW_FAILED');
        this.nextStage(run);
        this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
        return this.advance(run);
      }
    }
    return this.advance(run);
  }
}
