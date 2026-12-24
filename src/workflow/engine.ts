import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Journal } from './journal.ts';
import { readCheckDefinitions, type CheckDefinition } from './check.ts';
import { runCheck, type CheckRunEvidence } from './check-runner.ts';
import { greenPassed, redAssertionObserved } from './check-report.ts';
import { captureGitBaseline, validateScope, type GitBaseline } from './scope.ts';
import { parseReviewReport, type ReviewReport } from './review-schema.ts';
import { compileVariant, digestWorkflowDefinition, type ManagedDefinition, type Risk, type WorkflowStage } from './schema.ts';

export type RunStatus = 'ready' | 'running' | 'repairing' | 'blocked' | 'finalizing' | 'completed' | 'cancelled';
export type CursorStep = 'enter' | 'red' | 'green' | 'integration' | 'review' | 'complete';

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
}

export interface ReviewRecord {
  readonly id: string;
  readonly stageId: string;
  readonly attempt: { readonly runId: string; readonly attemptId: string };
  readonly fresh: boolean;
  readonly packageDigest: string;
  readonly report: ReviewReport;
}

export interface ManagedRun {
  readonly version: 3;
  readonly id: string;
  readonly sessionId: string;
  readonly workflowId: string;
  readonly definitionDigest: string;
  readonly variant: Risk;
  readonly risk: Risk;
  readonly goal: string;
  readonly root: string;
  readonly allowedPaths: readonly string[];
  readonly stages: readonly WorkflowStage[];
  readonly checks: Readonly<Record<string, CheckDefinition>>;
  readonly base: GitBaseline;
  status: RunStatus;
  cursor: { stageId: string; step: CursorStep; round: number };
  artifacts: ArtifactRecord[];
  checkRecords: CheckRecord[];
  reviews: ReviewRecord[];
  repairs: number;
  maxRepairs: number;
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
    readonly target: string;
    readonly packageDigest: string;
    readonly changedPaths: readonly string[];
  }): Promise<ReviewerResult>;
}

export interface EngineDeps {
  readonly agentDir: string;
  readonly reviewer?: ReviewerPort;
}

export interface EngineResult {
  readonly run: ManagedRun;
  readonly action: 'awaiting-submit' | 'awaiting-review' | 'awaiting-approval' | 'advanced' | 'completed' | 'blocked';
  readonly reason?: string;
  readonly prompt?: string;
}

export class WorkflowEngine {
  private readonly agentDir: string;
  private readonly reviewer: ReviewerPort | undefined;

  constructor(deps: EngineDeps) {
    this.agentDir = deps.agentDir;
    this.reviewer = deps.reviewer;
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
  }): ManagedRun {
    if (input.goal.trim().length === 0) throw new Error('GOAL_REQUIRED');
    if (input.loaded.definition.execution !== 'managed') throw new Error('NOT_MANAGED_WORKFLOW');
    if (input.loaded.definition.delivery === 'code' && !input.allowedPaths.length) throw new Error('G0_SCOPE_REQUIRED');
    const compiled = compileVariant(input.loaded.definition, input.risk, input.target);
    const checks = readCheckDefinitions(this.agentDir);
    const redGreen = Object.values(checks).filter((check) => check.phase === 'red-green');
    if (compiled.stages.some((stage) => stage.kind === 'task-loop') && redGreen.length === 0) throw new Error('CHECK_MANIFEST_REQUIRED');
    const base = captureGitBaseline(input.root);
    const first = compiled.stages[0];
    if (first === undefined) throw new Error('EMPTY_WORKFLOW');
    const now = Date.now();
    const run: ManagedRun = {
      version: 3,
      id: randomUUID(),
      sessionId: input.sessionId,
      workflowId: input.loaded.id,
      definitionDigest: digestWorkflowDefinition(input.loaded.definition),
      variant: input.risk,
      risk: input.risk,
      goal: input.goal,
      root: input.root,
      allowedPaths: [...input.allowedPaths],
      stages: compiled.stages,
      checks,
      base,
      status: 'ready',
      cursor: { stageId: first.id, step: 'enter', round: 0 },
      artifacts: [],
      checkRecords: [],
      reviews: [],
      repairs: 0,
      maxRepairs: input.maxRepairs ?? 3,
      createdAt: now,
      updatedAt: now,
    };
    this.persist(run, { type: 'RUN_CREATED', runId: run.id, goal: run.goal, workflowId: run.workflowId, variant: run.variant, baseDigest: base.digest });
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
      run.cursor = { stageId: run.cursor.stageId, step: 'complete', round: 0 };
      return;
    }
    run.cursor = { stageId: next.id, step: 'enter', round: run.cursor.round };
  }

  private checkOf(run: ManagedRun, phase: 'red-green' | 'green' | 'integration'): CheckDefinition[] {
    const all = Object.values(run.checks);
    if (phase === 'red-green') return all.filter((check) => check.phase === 'red-green');
    if (phase === 'green') return all.filter((check) => check.phase === 'green' || check.phase === 'red-green');
    return all.filter((check) => check.phase === 'integration');
  }

  private reportPaths(run: ManagedRun): string[] {
    return Object.values(run.checks).flatMap((check) => check.report === undefined ? [] : [check.report.path]);
  }

  private async runChecks(run: ManagedRun, phase: 'red' | 'green' | 'integration', stageId: string): Promise<{ ok: boolean; reason?: string }> {
    const checks = phase === 'red'
      ? this.checkOf(run, 'red-green')
      : phase === 'green'
        ? this.checkOf(run, 'green')
        : this.checkOf(run, 'integration');
    if (checks.length === 0) return { ok: false, reason: `CHECK_MISSING:${phase}` };
    for (const check of checks) {
      const evidence = await runCheck({ definition: check, root: run.root });
      const record: CheckRecord = { id: randomUUID(), checkId: check.id, phase, stageId, evidence };
      run.checkRecords.push(record);
      run.updatedAt = Date.now();
      this.persist(run, { type: 'CHECK_RECORDED', runId: run.id, checkId: check.id, phase, evidenceId: record.id, exitCode: evidence.exitCode, cleanup: evidence.cleanup, timedOut: evidence.timedOut });
      if (phase === 'red') {
        if (!redAssertionObserved(evidence, check)) return { ok: false, reason: 'RED_ASSERTION_NOT_OBSERVED' };
      } else if (!greenPassed(evidence, check)) {
        return { ok: false, reason: `GREEN_NOT_PASSED:${check.id}` };
      }
    }
    return { ok: true };
  }

  private async runReview(run: ManagedRun, stageId: string, target: string): Promise<{ ok: boolean; reason?: string }> {
    if (this.reviewer === undefined) return { ok: false, reason: 'REVIEWER_UNAVAILABLE' };
    const after = captureGitBaseline(run.root);
    const reportFiles = this.reportPaths(run);
    const changedPaths = [...new Set([...run.base.changedPaths, ...after.changedPaths])].filter((entry) => !reportFiles.includes(entry)).sort();
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok) return { ok: false, reason: `SCOPE_VIOLATION:${scope.outOfScope.join(',')}` };
    const packageDigest = after.digest;
    const result = await this.reviewer.review({ run, stageId, target, packageDigest, changedPaths });
    let report: ReviewReport;
    try {
      report = parseReviewReport(result.raw, { kind: 'code' });
    } catch (error) {
      return { ok: false, reason: `REVIEW_SCHEMA_INVALID:${error instanceof Error ? error.message : String(error)}` };
    }
    const record: ReviewRecord = {
      id: randomUUID(), stageId,
      attempt: result.attempt,
      fresh: result.fresh,
      packageDigest: result.packageDigest ?? packageDigest,
      report,
    };
    run.reviews.push(record);
    run.updatedAt = Date.now();
    this.persist(run, { type: 'REVIEW_RECORDED', runId: run.id, stageId, reviewId: record.id, verdict: report.verdict, attempt: result.attempt, fresh: result.fresh, packageDigest: record.packageDigest });
    if (!result.fresh) return { ok: false, reason: 'REVIEW_NOT_FRESH' };
    if (result.packageDigest !== undefined && result.packageDigest !== packageDigest) return { ok: false, reason: 'REVIEW_PACKAGE_DRIFT' };
    if (report.verdict !== 'pass') return { ok: false, reason: `REVIEW_${report.verdict.toUpperCase()}` };
    if (report.dimensions.spec !== 'pass' || report.dimensions.quality !== 'pass') return { ok: false, reason: 'REVIEW_DIMENSIONS_FAILED' };
    if (report.findings.some((finding) => finding.severity === 'critical' || finding.severity === 'high')) return { ok: false, reason: 'REVIEW_HIGH_FINDING' };
    return { ok: true };
  }

  private repairOrBlock(run: ManagedRun, reason: string): EngineResult {
    run.repairs += 1;
    if (run.repairs > run.maxRepairs) {
      run.status = 'blocked';
      run.blockReason = `REPAIR_LIMIT:${reason}`;
      this.persist(run, { type: 'BLOCKED', runId: run.id, reason: run.blockReason });
      return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    }
    run.status = 'repairing';
    const taskLoop = run.stages.find((stage) => stage.kind === 'task-loop');
    if (taskLoop !== undefined) run.cursor = { stageId: taskLoop.id, step: 'green', round: run.cursor.round + 1 };
    this.persist(run, { type: 'REPAIRING', runId: run.id, reason, step: run.cursor.step, round: run.cursor.round });
    return { run, action: 'awaiting-submit', reason, prompt: `repair required: ${reason}` };
  }

  async advance(run: ManagedRun): Promise<EngineResult> {
    if (run.status === 'completed' || run.status === 'cancelled') return { run, action: 'completed' };
    if (run.status === 'blocked') return { run, action: 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    run.status = 'running';
    this.persist(run, { type: 'STAGE_ENTER', runId: run.id, stageId: run.cursor.stageId, step: run.cursor.step });
    for (;;) {
      const stage = this.currentStage(run);
      if (run.cursor.step === 'enter') {
        if (stage.kind === 'agent') {
          if (stage.agent === 'main') return { run, action: 'awaiting-submit', prompt: stage.task };
          return { run, action: 'awaiting-submit', prompt: `delegate ${stage.agent}: ${stage.task}` };
        }
        if (stage.kind === 'task-loop') {
          if (stage.strategy !== 'inline') return { run, action: 'blocked', reason: 'R3_SERIAL_SDD_NOT_IMPLEMENTED' };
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
          const result = await this.runReview(run, stage.id, stage.target);
          if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'REVIEW_FAILED');
          this.nextStage(run);
          this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
          continue;
        }
        if (stage.kind === 'complete') {
          const after = captureGitBaseline(run.root);
          const reportFiles = this.reportPaths(run);
          const changedPaths = [...new Set([...run.base.changedPaths, ...after.changedPaths])].filter((entry) => !reportFiles.includes(entry)).sort();
          const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
          if (!scope.ok) return this.repairOrBlock(run, `SCOPE_VIOLATION:${scope.outOfScope.join(',')}`);
          if (run.checkRecords.filter((record) => record.phase === 'green').length === 0) return this.repairOrBlock(run, 'GREEN_CHECK_MISSING');
          if (run.checkRecords.filter((record) => record.phase === 'integration').length === 0) return this.repairOrBlock(run, 'INTEGRATION_CHECK_MISSING');
          if (run.reviews.length === 0) return this.repairOrBlock(run, 'REVIEW_MISSING');
          run.status = 'finalizing';
          run.cursor = { ...run.cursor, step: 'complete' };
          this.persist(run, { type: 'BEGIN_FINALIZE', runId: run.id, snapshotDigest: after.digest });
          run.status = 'completed';
          run.terminal = { snapshotDigest: after.digest, changedPaths, completedAt: Date.now() };
          this.persist(run, { type: 'FINALIZE_RECEIPT', runId: run.id, snapshotDigest: after.digest, changedPaths });
          return { run, action: 'completed' };
        }
        return { run, action: 'blocked', reason: `UNKNOWN_STAGE:${stage.kind}` };
      }
      return { run, action: 'awaiting-submit', prompt: `continue ${stage.id}` };
    }
  }

  async submit(run: ManagedRun, payload: { readonly phase?: string; readonly content?: unknown }): Promise<EngineResult> {
    const stage = this.currentStage(run);
    if (run.status === 'blocked' || run.status === 'completed') return { run, action: run.status === 'completed' ? 'completed' : 'blocked', ...(run.blockReason === undefined ? {} : { reason: run.blockReason }) };
    if (stage.kind === 'agent' && stage.agent === 'main') {
      const content = payload.content;
      if (content === null || typeof content !== 'object' || Array.isArray(content)) return { run, action: 'blocked', reason: 'INVALID_ARTIFACT:object required' };
      const value = content as Record<string, unknown>;
      if (stage.output.type === 'requirements' && (!Array.isArray(value.acceptance) || value.acceptance.length === 0)) return { run, action: 'blocked', reason: 'INVALID_ARTIFACT:acceptance required' };
      const digest = captureGitBaseline(run.root).digest;
      run.artifacts.push({ id: stage.output.id, type: stage.output.type, digest, content, stageId: stage.id });
      this.persist(run, { type: 'ARTIFACT', runId: run.id, stageId: stage.id, artifactId: stage.output.id, artifactType: stage.output.type, digest });
      this.nextStage(run);
      return this.advance(run);
    }
    if (stage.kind === 'task-loop') {
      if (stage.strategy !== 'inline') return { run, action: 'blocked', reason: 'R3_SERIAL_SDD_NOT_IMPLEMENTED' };
      if (run.cursor.step === 'red') {
        if (payload.phase !== 'red' && payload.phase !== undefined) return { run, action: 'awaiting-submit', reason: 'expected phase=red', prompt: 'write a failing test and submit phase=red' };
        const result = await this.runChecks(run, 'red', stage.id);
        if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'RED_FAILED');
        run.cursor = { ...run.cursor, step: 'green' };
        this.persist(run, { type: 'STEP', runId: run.id, stageId: stage.id, step: 'green' });
        return { run, action: 'awaiting-submit', prompt: 'implement the fix and submit phase=green' };
      }
      if (run.cursor.step === 'green') {
        if (payload.phase !== 'green' && payload.phase !== undefined) return { run, action: 'awaiting-submit', reason: 'expected phase=green', prompt: 'implement the fix and submit phase=green' };
        const result = await this.runChecks(run, 'green', stage.id);
        if (!result.ok) return this.repairOrBlock(run, result.reason ?? 'GREEN_FAILED');
        const review = await this.runReview(run, stage.id, 'changeset');
        if (!review.ok) return this.repairOrBlock(run, review.reason ?? 'REVIEW_FAILED');
        this.nextStage(run);
        this.persist(run, { type: 'ADVANCE', runId: run.id, stageId: run.cursor.stageId });
        return this.advance(run);
      }
    }
    return this.advance(run);
  }
}
