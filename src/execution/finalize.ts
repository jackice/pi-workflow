import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildDeliveryReport, finalizeDelivery, type DeliveryInput, type DeliveryReport } from './delivery.ts';
import { canonicalJson } from '../core/digest.ts';

export interface FinalizeManagedPorts {
  retainWorkspace(input: { workspaceId: string; generation: number }): Promise<{ state: 'closed' | 'unknown'; workspaceId?: string; generation?: number }>;
  closeOwner(): Promise<{ state: 'closed' | 'unknown'; ownerRef?: string; generation?: number }>;
}

export interface FinalizeReceipt {
  readonly version: 1;
  readonly report: DeliveryReport;
  readonly retained: boolean;
  readonly ownerClosed: boolean;
}

/** H3-04：先冻结 report，再 retain workspace，最后 close owner；成功回执持久化，重复调用不再产生 effect。 */
export async function finalizeManaged(input: {
  runDir: string;
  report: DeliveryInput;
  ports: FinalizeManagedPorts;
}): Promise<FinalizeReceipt> {
  const file = path.join(input.runDir, 'delivery-receipt.json');
  const intentFile = path.join(input.runDir, 'finalize-intent.json');
  const { atomicWriteFile } = await import('../storage/atomic.ts');
  const write = (receipt: FinalizeReceipt) => atomicWriteFile(file, `${JSON.stringify(receipt, null, 2)}\n`);
  const expectedReport = buildDeliveryReport(input.report);
  if (existsSync(intentFile)) {
    let intent: { version?: unknown; report?: unknown };
    try { intent = JSON.parse(readFileSync(intentFile, 'utf8')) as { version?: unknown; report?: unknown }; } catch { throw new Error('FINALIZE_INTENT_INVALID'); }
    if (intent.version !== 1 || intent.report === null || typeof intent.report !== 'object' || canonicalJson(intent.report) !== canonicalJson(expectedReport)) throw new Error('FINALIZE_INTENT_MISMATCH');
  } else {
    atomicWriteFile(intentFile, `${JSON.stringify({ version: 1, report: expectedReport }, null, 2)}\n`);
  }
  if (existsSync(file)) {
    let receipt: FinalizeReceipt;
    try {
      receipt = JSON.parse(readFileSync(file, 'utf8')) as FinalizeReceipt;
    } catch {
      throw new Error('FINALIZE_RECEIPT_INVALID');
    }
    if (receipt?.version !== 1 || typeof receipt.retained !== 'boolean' || typeof receipt.ownerClosed !== 'boolean' || receipt.report === null || typeof receipt.report !== 'object'
      || canonicalJson(receipt.report) !== canonicalJson(expectedReport)) {
      throw new Error('FINALIZE_RECEIPT_MISMATCH');
    }
    if (receipt.retained && !receipt.ownerClosed) {
      const owner = await input.ports.closeOwner();
      if (owner.state !== 'closed') return receipt;
      const closed = { ...receipt, ownerClosed: true };
      write(closed);
      return closed;
    }
    if (!receipt.retained) {
      const result = await finalizeDelivery({ report: input.report, retain: { retain: (ref) => input.ports.retainWorkspace(ref) } });
      if (!result.retained) return receipt;
      const pending: FinalizeReceipt = { version: 1, report: result.report, retained: true, ownerClosed: false };
      write(pending);
      const owner = await input.ports.closeOwner();
      if (owner.state !== 'closed') return pending;
      const closed: FinalizeReceipt = { ...pending, ownerClosed: true };
      write(closed);
      return closed;
    }
    return receipt;
  }
  const result = await finalizeDelivery({ report: input.report, retain: { retain: (ref) => input.ports.retainWorkspace(ref) } });
  if (!result.retained) return { version: 1, report: result.report, retained: false, ownerClosed: false };
  const pending: FinalizeReceipt = { version: 1, report: result.report, retained: true, ownerClosed: false };
  write(pending);
  const owner = await input.ports.closeOwner();
  if (owner.state !== 'closed') return pending;
  const receipt: FinalizeReceipt = { ...pending, ownerClosed: true };
  write(receipt);
  return receipt;
}
