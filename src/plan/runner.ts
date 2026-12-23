import { randomUUID } from 'node:crypto';
import { comparePlanSnapshots, evaluateCoverage, snapshotForSpec, type PlanCoverageSpec } from './coverage.ts';

export interface PlanArtifactInput {
  readonly path: string;
  readonly sha256: string;
}

export interface PlanDelegateResult {
  readonly status: 'succeeded' | 'failed' | 'unknown';
  readonly cleanup: 'confirmed' | 'unknown';
  readonly answers?: Readonly<Record<string, readonly string[]>>;
  readonly summary?: string;
}

export interface PlanDelegationPort {
  delegate(input: {
    operationId: string;
    goal: string;
    root: string;
    inputs: readonly PlanArtifactInput[];
    questions: readonly string[];
  }): Promise<PlanDelegateResult>;
}

export interface PlanLeasePort {
  tryAcquire(input: { ownerRef: string; requestId: string }): Promise<
    | { granted: true; leaseId: string; token?: string; recovered?: boolean; record?: { readonly generation?: number } }
    | { granted: false; reason: 'busy' | 'lease_active' | 'corrupt' }
  >;
  /** token 缺省时只允许在收尾证明安全后调用 recoverRelease；由 runner 强制。 */
  release(input: { leaseId: string; token?: string }): Promise<boolean>;
  recoverRelease?(input: { leaseId: string; requestId: string }): Promise<unknown>;
}

export interface CommandPlanResult {
  readonly status: 'completed' | 'partial' | 'blocked';
  readonly reasons: readonly string[];
  readonly snapshotDigest?: string;
  readonly answers?: Readonly<Record<string, readonly string[]>>;
  readonly summary?: string;
}

/**
 * 命令驱动 Plan：持 Gate lease 冻结输入 → 独立只读委派 → 复比快照与覆盖。
 * 任何漂移、清理不明、lease 释放失败或必需覆盖缺失都不得返回 completed。
 */
export async function runCommandPlan(input: {
  root: string;
  goal: string;
  spec: PlanCoverageSpec;
  delegation: PlanDelegationPort;
  gate: PlanLeasePort;
  ownerRef: string;
  requestId: string;
  operationId?: string;
}): Promise<CommandPlanResult> {
  const operationId = input.operationId ?? randomUUID();
  const granted = await input.gate.tryAcquire({ ownerRef: input.ownerRef, requestId: input.requestId });
  if (!granted.granted) return { status: 'blocked', reasons: [`GATE_${granted.reason.toUpperCase()}`] };

  const settleLease = async (result: CommandPlanResult): Promise<CommandPlanResult> => {
    // 丢失 token 的租约只允许在“已完成 + 清理已确认”的收尾路径用 recoverRelease。
    const safeToRecover = result.status === 'completed';
    if (granted.token === undefined) {
      if (!safeToRecover) return { status: 'blocked', reasons: [...result.reasons, 'LEASE_RECOVERY_UNPROVEN'], ...(result.snapshotDigest === undefined ? {} : { snapshotDigest: result.snapshotDigest }) };
      if (input.gate.recoverRelease === undefined) return { status: 'blocked', reasons: [...result.reasons, 'LEASE_RECOVERY_UNAVAILABLE'], ...(result.snapshotDigest === undefined ? {} : { snapshotDigest: result.snapshotDigest }) };
      try {
        await input.gate.recoverRelease({ leaseId: granted.leaseId, requestId: input.requestId });
        return result;
      } catch {
        return { status: 'blocked', reasons: [...result.reasons, 'LEASE_CLEANUP_UNKNOWN'], ...(result.snapshotDigest === undefined ? {} : { snapshotDigest: result.snapshotDigest }) };
      }
    }
    try {
      if (await input.gate.release({ leaseId: granted.leaseId, token: granted.token })) return result;
    } catch { /* fall through to blocked */ }
    return { status: 'blocked', reasons: [...result.reasons, 'LEASE_RELEASE_FAILED'], ...(result.snapshotDigest === undefined ? {} : { snapshotDigest: result.snapshotDigest }) };
  };

  try {
    const frozen = snapshotForSpec(input.root, input.spec);
    const result = await input.delegation.delegate({
      operationId,
      goal: input.goal,
      root: input.root,
      inputs: frozen.snapshot.entries.map((entry) => ({ path: entry.path, sha256: entry.sha256 })),
      questions: input.spec.questions.map((question) => question.id),
    });
    if (result.status !== 'succeeded') return await settleLease({ status: 'blocked', reasons: [`DELEGATION_${result.status.toUpperCase()}`], snapshotDigest: frozen.snapshot.digest });
    if (result.cleanup !== 'confirmed') return await settleLease({ status: 'blocked', reasons: ['CLEANUP_UNKNOWN'], snapshotDigest: frozen.snapshot.digest });
    const after = snapshotForSpec(input.root, input.spec);
    const drift = comparePlanSnapshots(frozen.snapshot, after.snapshot);
    if (drift.drift) {
      return await settleLease({
        status: 'partial',
        reasons: ['INPUT_DRIFT', ...drift.added.map((file) => `added:${file}`), ...drift.changed.map((file) => `changed:${file}`), ...drift.removed.map((file) => `removed:${file}`)],
        snapshotDigest: frozen.snapshot.digest,
      });
    }
    const answers = result.answers ?? {};
    const coverage = evaluateCoverage({ spec: input.spec, snapshot: frozen.snapshot, bySource: frozen.bySource, answers });
    if (!coverage.ok) return await settleLease({ status: 'partial', reasons: coverage.reasons, snapshotDigest: frozen.snapshot.digest, answers });
    return await settleLease({
      status: 'completed',
      reasons: [],
      snapshotDigest: frozen.snapshot.digest,
      answers,
      ...(result.summary === undefined ? {} : { summary: result.summary }),
    });
  } catch (error) {
    return await settleLease({ status: 'blocked', reasons: [`PLAN_FAILED:${error instanceof Error ? error.message : String(error)}`] });
  }
}
