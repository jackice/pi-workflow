import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

export interface DeliveryInput {
  readonly runId: string;
  readonly workspace?: { readonly workspaceId: string; readonly generation: number; readonly root: string; readonly baseOid: string; readonly headOid: string };
  readonly tasks: readonly string[];
  readonly checksDigest: string;
  readonly reviewDigest: string;
  readonly snapshot: { readonly ref: string; readonly digest: string };
  readonly changedPaths: readonly string[];
  readonly retained: boolean;
}

export interface DeliveryReport extends DeliveryInput {
  readonly version: 1;
  readonly schema: 'delivery-report@1';
  readonly digest: string;
}

export function buildDeliveryReport(input: DeliveryInput): DeliveryReport {
  const reasons: string[] = [];
  if (input.tasks.length === 0) reasons.push('TASKS_MISSING');
  if (input.snapshot.ref.length === 0 || !/^[0-9a-f]{64}$/u.test(input.snapshot.digest)) reasons.push('SNAPSHOT_INVALID');
  if (!/^[0-9a-f]{64}$/u.test(input.checksDigest)) reasons.push('CHECKS_INVALID');
  if (!/^[0-9a-f]{64}$/u.test(input.reviewDigest)) reasons.push('REVIEW_INVALID');
  if (reasons.length > 0) throw new Error(`INVALID_DELIVERY: ${reasons.join(', ')}`);
  const body = { version: 1 as const, schema: 'delivery-report@1' as const, ...input };
  const digest = createHash('sha256').update(canonicalJson(body)).digest('hex');
  return { ...body, digest };
}

export interface RetainPort {
  retain(input: { workspaceId: string; generation: number }): Promise<{ state: 'closed' | 'unknown' }>;
}

/** 最终收尾：先固化报告，再 retain workspace；未知/失败不得声称完成。 */
export async function finalizeDelivery(input: { report: DeliveryInput; retain?: RetainPort }): Promise<{ report: DeliveryReport; retained: boolean }> {
  const report = buildDeliveryReport(input.report);
  if (input.retain !== undefined && input.report.workspace !== undefined) {
    const result = await input.retain.retain({ workspaceId: input.report.workspace.workspaceId, generation: input.report.workspace.generation });
    if (result.state !== 'closed') return { report, retained: false };
  }
  return { report, retained: input.report.retained };
}
