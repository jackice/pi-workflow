import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Target } from './schema.ts';
import { captureFileState, resolveProjectPathStrict } from './workspace-baseline.ts';

export interface FileDeliveryEntry {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly format: string;
  readonly checkerIds: readonly string[];
}

export interface DeliveryReceipt {
  readonly version: 1;
  readonly kind: 'project-file' | 'response' | 'report';
  readonly target: Target;
  readonly runId: string;
  readonly epoch: number;
  readonly finalCopyDigest?: string;
  readonly contentDigest?: string;
  readonly files?: readonly FileDeliveryEntry[];
  readonly messageRef?: string;
  readonly artifactId?: string;
  readonly deliveryStatus?: 'pending' | 'delivered' | 'failed';
  readonly deliveryReason?: string;
  readonly verifiedAt: number;
  readonly readback: boolean;
}

export function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function formatForPath(relativePath: string): string {
  const extension = path.extname(relativePath).toLowerCase();
  if (extension === '.html' || extension === '.htm') return 'html';
  if (extension === '.md' || extension === '.markdown') return 'markdown';
  if (extension === '.rst') return 'rst';
  if (extension === '.tex') return 'tex';
  if (extension === '.txt') return 'text';
  if (extension === '.json') return 'json';
  if (extension === '.yaml' || extension === '.yml') return 'yaml';
  return extension.length > 1 ? extension.slice(1) : 'text';
}

export function buildFileDeliveryReceipt(input: {
  readonly root: string;
  readonly paths: readonly string[];
  readonly target: Target;
  readonly runId: string;
  readonly epoch: number;
  readonly finalCopyDigest?: string;
  readonly checkerIds: readonly string[];
  readonly verifiedAt?: number;
}): { readonly ok: true; readonly receipt: DeliveryReceipt } | { readonly ok: false; readonly reason: string } {
  const files: FileDeliveryEntry[] = [];
  for (const relative of input.paths) {
    const resolved = resolveProjectPathStrict(input.root, relative);
    if (!resolved.ok) return { ok: false, reason: resolved.reason };
    const state = captureFileState(input.root, resolved.value.relative);
    if (!state.exists || !state.regular || state.symlink) return { ok: false, reason: `DELIVERY_FILE_INVALID:${resolved.value.relative}` };
    files.push({
      path: resolved.value.relative,
      sha256: state.sha256,
      size: state.size,
      format: formatForPath(resolved.value.relative),
      checkerIds: [...input.checkerIds],
    });
  }
  return {
    ok: true,
    receipt: {
      version: 1,
      kind: 'project-file',
      target: input.target,
      runId: input.runId,
      epoch: input.epoch,
      ...(input.finalCopyDigest === undefined ? {} : { finalCopyDigest: input.finalCopyDigest }),
      files,
      deliveryStatus: 'delivered',
      verifiedAt: input.verifiedAt ?? Date.now(),
      readback: true,
    },
  };
}

export function buildResponseDeliveryReceipt(input: {
  readonly target: Target;
  readonly runId: string;
  readonly epoch: number;
  readonly contentDigest: string;
  readonly finalCopyDigest?: string;
  readonly messageRef?: string;
  readonly verifiedAt?: number;
}): DeliveryReceipt {
  return {
    version: 1,
    kind: input.target === 'project-file' ? 'project-file' : 'response',
    target: input.target,
    runId: input.runId,
    epoch: input.epoch,
    contentDigest: input.contentDigest,
    ...(input.finalCopyDigest === undefined ? {} : { finalCopyDigest: input.finalCopyDigest }),
    ...(input.messageRef === undefined ? {} : { messageRef: input.messageRef }),
    deliveryStatus: 'pending',
    verifiedAt: input.verifiedAt ?? Date.now(),
    readback: true,
  };
}

export function buildReportDeliveryReceipt(input: {
  readonly runId: string;
  readonly epoch: number;
  readonly contentDigest: string;
  readonly artifactId?: string;
  readonly verifiedAt?: number;
}): DeliveryReceipt {
  return {
    version: 1,
    kind: 'report',
    target: 'response',
    runId: input.runId,
    epoch: input.epoch,
    contentDigest: input.contentDigest,
    ...(input.artifactId === undefined ? {} : { artifactId: input.artifactId }),
    deliveryStatus: 'pending',
    verifiedAt: input.verifiedAt ?? Date.now(),
    readback: false,
  };
}

export function verifyFileDeliveryReceipt(receipt: DeliveryReceipt, root: string): { readonly ok: boolean; readonly reason?: string } {
  if (receipt.kind !== 'project-file') return { ok: true };
  if (receipt.files === undefined || receipt.files.length === 0) return { ok: false, reason: 'DELIVERY_RECEIPT_EMPTY' };
  for (const file of receipt.files) {
    const resolved = resolveProjectPathStrict(root, file.path);
    if (!resolved.ok) return { ok: false, reason: resolved.reason };
    try {
      const content = readFileSync(path.resolve(root, file.path));
      if (content.length !== file.size) return { ok: false, reason: `DELIVERY_SIZE_DRIFT:${file.path}` };
      const digest = createHash('sha256').update(content).digest('hex');
      if (digest !== file.sha256) return { ok: false, reason: `DELIVERY_HASH_DRIFT:${file.path}` };
    } catch {
      return { ok: false, reason: `DELIVERY_FILE_MISSING:${file.path}` };
    }
  }
  return { ok: true };
}
