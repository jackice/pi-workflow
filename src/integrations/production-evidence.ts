import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { GateCheckEvidence, GateContext } from '../core/gates.ts';
import type { WorkflowRun } from '../core/reducer.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import { redAssertionObserved, type CheckReportSummary } from '../evidence/check-report.ts';
import { captureGitBaseline } from '../evidence/scope.ts';
import { ApprovalStore } from '../evidence/approval.ts';

type PersistedCheck = {
  readonly id: string;
  readonly checkId: string;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly cleanup: 'confirmed' | 'unknown';
  readonly stderr?: string;
  readonly report?: CheckReportSummary;
  readonly endedAt?: number;
  readonly definition?: CheckDefinition;
  readonly accessBinding?: GateCheckEvidence['accessBinding'];
  readonly deliverableDigest?: string;
};

function readJson<T>(file: string): T | undefined {
  if (!existsSync(file)) return undefined;
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return undefined; }
}

function phaseOf(check: PersistedCheck): GateCheckEvidence['phase'] {
  if (check.definition?.phase === 'integration') return 'integration';
  if (check.definition?.phase === 'red-green') return 'red';
  return 'green';
}

function assertionFailureOf(check: PersistedCheck, phase: GateCheckEvidence['phase']): boolean | undefined {
  if (phase !== 'red' || check.definition === undefined) return undefined;
  return redAssertionObserved({ cleanup: check.cleanup, timedOut: check.timedOut, signal: check.signal, exitCode: check.exitCode, stderr: check.stderr ?? '', report: check.report } as never, check.definition);
}

export function readPersistedChecks(runDir: string): GateCheckEvidence[] {
  const dir = path.join(runDir, 'check-evidence');
  if (!existsSync(dir)) return [];
  const checks: PersistedCheck[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json') || name.startsWith('pending-')) continue;
    const parsed = readJson<PersistedCheck>(path.join(dir, name));
    if (parsed !== undefined && typeof parsed.id === 'string' && typeof parsed.checkId === 'string') checks.push(parsed);
  }
  return checks.sort((left, right) => String((left as { endedAt?: unknown }).endedAt ?? '').localeCompare(String((right as { endedAt?: unknown }).endedAt ?? ''))).map((raw) => ({
    id: raw.id,
    checkId: raw.checkId,
    phase: phaseOf(raw),
    ...(assertionFailureOf(raw, phaseOf(raw)) === undefined ? {} : { assertionFailure: assertionFailureOf(raw, phaseOf(raw)) }),
    ...(raw.definition?.expectedExitCodes === undefined ? {} : { expectedExitCodes: raw.definition.expectedExitCodes }),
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

export function pendingEvidenceFiles(runDir: string): string[] {
  const dir = path.join(runDir, 'check-evidence');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json')).filter((name) => {
    const raw = readJson<{ id?: unknown; checkId?: unknown; pending?: unknown; accessBinding?: { releaseConfirmed?: unknown; reconciled?: unknown } }>(path.join(dir, name));
    if (raw === undefined) return false;
    if (raw.pending === true) return true;
    if (raw.accessBinding === undefined) return raw.checkId !== undefined || raw.id !== undefined;
    return raw.accessBinding.releaseConfirmed === false && raw.accessBinding.reconciled !== true;
  });
}

function readPlanDigest(runDir: string): string | undefined {
  const shortPlan = readJson<{ digest?: unknown }>(path.join(runDir, 'short-plan.json'));
  if (typeof shortPlan?.digest === 'string') return shortPlan.digest;
  const drafts = readJson<{ artifacts?: Array<{ kind?: unknown; digest?: unknown }> }>(path.join(runDir, 'drafts.json'));
  const plan = drafts?.artifacts?.filter((artifact) => artifact.kind === 'plan' && typeof artifact.digest === 'string').at(-1);
  return typeof plan?.digest === 'string' ? plan.digest : undefined;
}

function scopeOf(_ctx: { cwd: string }, runDir: string): NonNullable<GateContext['scope']> | undefined {
  const persisted = readJson<{ digest?: unknown; baseClean?: unknown; revision?: unknown }>(path.join(runDir, 'scope-baseline.json'));
  if (typeof persisted?.digest !== 'string') return undefined;
  const authorization = readJson<{ digest?: unknown; baselineDigest?: unknown; allowedPaths?: unknown; canonicalRoot?: unknown }>(path.join(runDir, 'scope-authorization.json'));
  if (authorization !== undefined) {
    if (typeof authorization.digest !== 'string' || authorization.baselineDigest !== persisted.digest || !Array.isArray(authorization.allowedPaths) || typeof authorization.canonicalRoot !== 'string') return undefined;
    return { revision: typeof persisted.revision === 'number' ? persisted.revision : 1, digest: authorization.digest, baseClean: persisted.baseClean === true };
  }
  return { revision: typeof persisted.revision === 'number' ? persisted.revision : 1, digest: persisted.digest, baseClean: persisted.baseClean === true };
}

/** 生产 evidence：全部从 run 目录的真实持久文件/审批回执读取，不合成占位 PASS。 */
export function createProductionEvidence(agentDir: string): (ctx: { cwd: string }, run: WorkflowRun) => Omit<GateContext, 'run'> {
  return (ctx, run) => {
    const runDir = path.join(agentDir, 'workflows', 'v2', 'runs', run.id);
    const checks = readPersistedChecks(runDir);
    const scope = scopeOf(ctx, runDir);
    const planDigest = readPlanDigest(runDir);
    const regression = readJson<GateContext['regression']>(path.join(runDir, 'regression.json'));
    const taskEvidence = readJson<{ tasks?: GateContext['taskEvidence'] }>(path.join(runDir, 'task-evidence.json'))?.tasks;
    const review = readJson<GateContext['review']>(path.join(runDir, 'final-review.json'));
    const snapshot = readJson<{ ref?: unknown; digest?: unknown }>(path.join(runDir, 'snapshot.json'));
    const reportManifest = readJson<{ snapshot?: { ref?: unknown; digest?: unknown }; snapshotRef?: unknown; snapshotDigest?: unknown }>(path.join(runDir, 'report.json'));
    const report = reportManifest?.snapshotRef !== undefined && reportManifest?.snapshotDigest !== undefined
      ? { snapshotRef: String(reportManifest.snapshotRef), snapshotDigest: String(reportManifest.snapshotDigest) }
      : reportManifest?.snapshot?.ref !== undefined && reportManifest?.snapshot?.digest !== undefined
        ? { snapshotRef: String(reportManifest.snapshot.ref), snapshotDigest: String(reportManifest.snapshot.digest) }
        : undefined;
    const pending = pendingEvidenceFiles(runDir);
    const approvals = (() => {
      try {
        return new ApprovalStore(runDir).list(run.id).filter((record) => record.status === 'approved').map((record) => ({ kind: record.kind as GateContext['approvals'] extends readonly (infer T)[] | undefined ? T extends { kind: infer K } ? K : never : never, targetDigest: record.targetDigest }));
      } catch { return []; }
    })();
    const handoff = pending.length === 0 ? { permitted: true, reasons: [] } : { permitted: false, reasons: ['PENDING_CHECK_RECONCILE'] };
    return {
      ...(scope === undefined ? {} : { scope }),
      ...(planDigest === undefined ? {} : { plan: { standardPlanDigest: planDigest } }),
      checks,
      ...(regression === undefined ? {} : { regression }),
      ...(taskEvidence === undefined ? {} : { taskEvidence }),
      ...(review === undefined ? {} : { review, finalReview: review }),
      ...(snapshot?.ref !== undefined && snapshot?.digest !== undefined ? { snapshot: { ref: String(snapshot.ref), digest: String(snapshot.digest) } } : {}),
      ...(report === undefined ? {} : { report }),
      handoff,
      ...(approvals.length === 0 ? {} : { approvals }),
    };
  };
}
