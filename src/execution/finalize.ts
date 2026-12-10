import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { finalizeDelivery, type DeliveryInput, type DeliveryReport } from './delivery.ts';

export interface FinalizeManagedPorts {
  retainWorkspace(input: { workspaceId: string; generation: number }): Promise<{ state: 'closed' | 'unknown' }>;
  closeOwner(): Promise<void>;
}

export interface FinalizeReceipt {
  readonly version: 1;
  readonly report: DeliveryReport;
  readonly retained: boolean;
}

/** H3-04：先冻结 report，再 retain workspace，最后 close owner；成功回执持久化，重复调用不再产生 effect。 */
export async function finalizeManaged(input: {
  runDir: string;
  report: DeliveryInput;
  ports: FinalizeManagedPorts;
}): Promise<FinalizeReceipt> {
  const file = path.join(input.runDir, 'delivery-receipt.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as FinalizeReceipt;
  const result = await finalizeDelivery({
    report: input.report,
    retain: { retain: (ref) => input.ports.retainWorkspace(ref) },
  });
  if (!result.retained) return { version: 1, report: result.report, retained: false };
  await input.ports.closeOwner();
  const receipt: FinalizeReceipt = { version: 1, report: result.report, retained: true };
  const { atomicWriteFile } = await import('../storage/atomic.ts');
  atomicWriteFile(file, `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}
