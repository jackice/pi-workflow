import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

export interface ContextEvent {
  readonly seq: number;
  readonly kind: string;
  readonly summary: string;
  readonly detail?: string;
}

export interface ProgressiveContext {
  readonly lines: readonly string[];
  readonly digest: string;
  readonly includedSeqs: readonly number[];
  readonly expandedSeqs: readonly number[];
  readonly omitted: number;
  readonly bytes: number;
  readonly truncatedDetails: readonly number[];
}

function lineFor(event: ContextEvent, detail: string | undefined): string {
  return detail === undefined ? `#${event.seq} ${event.kind}: ${event.summary}` : `#${event.seq} ${event.kind}: ${event.summary}\n  ${detail}`;
}

/**
 * 渐进上下文：默认只给近端摘要；旧事件折叠；detail 只在显式展开时读取。
 * 预算按 UTF-8 bytes 强制执行，超出的 detail 截断并标记，不静默超预算。
 */
export function buildProgressiveContext(input: {
  events: readonly ContextEvent[];
  maxBytes: number;
  recentCount?: number;
  expandSeqs?: readonly number[];
}): ProgressiveContext {
  if (!Number.isInteger(input.maxBytes) || input.maxBytes < 1) throw new Error('CONTEXT_BUDGET_INVALID');
  const recentCount = Math.max(1, input.recentCount ?? 20);
  const expand = new Set(input.expandSeqs ?? []);
  const sorted = [...input.events].sort((a, b) => a.seq - b.seq);
  const recent = sorted.slice(-recentCount);
  const older = sorted.slice(0, Math.max(0, sorted.length - recent.length));
  const selected: string[] = [];
  const includedSeqs: number[] = [];
  const expandedSeqs: number[] = [];
  const truncatedDetails: number[] = [];
  let used = 0;
  const omittedLine = older.length === 0 ? undefined : `… ${older.length} earlier events omitted`;
  const omitBytes = omittedLine === undefined ? 0 : Buffer.byteLength(`${omittedLine}\n`);
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const event = recent[index] as ContextEvent;
    const wanted = expand.has(event.seq) ? event.detail : undefined;
    let line = lineFor(event, wanted);
    let bytes = Buffer.byteLength(`${line}\n`) + (selected.length === 0 ? omitBytes : 0);
    if (used + bytes > input.maxBytes) {
      if (wanted !== undefined) {
        let detail = wanted;
        while (detail.length > 0 && Buffer.byteLength(`${lineFor(event, detail)}\n`) + used + (selected.length === 0 ? omitBytes : 0) > input.maxBytes) detail = detail.slice(0, Math.max(0, detail.length - 16));
        line = lineFor(event, detail);
        bytes = Buffer.byteLength(`${line}\n`) + (selected.length === 0 ? omitBytes : 0);
        if (used + bytes <= input.maxBytes) {
          truncatedDetails.push(event.seq);
          if (detail.length > 0) expandedSeqs.push(event.seq);
        } else continue;
      } else {
        continue;
      }
    }
    selected.unshift(line);
    includedSeqs.unshift(event.seq);
    if (wanted !== undefined && !truncatedDetails.includes(event.seq)) expandedSeqs.push(event.seq);
    used += bytes;
  }
  const lines = [...(omittedLine === undefined || includedSeqs.length === 0 ? [] : [omittedLine]), ...selected];
  const bytes = Buffer.byteLength(`${lines.join('\n')}${lines.length === 0 ? '' : '\n'}`);
  return {
    lines, digest: createHash('sha256').update(canonicalJson({ lines })).digest('hex'),
    includedSeqs, expandedSeqs, omitted: older.length, bytes, truncatedDetails,
  };
}
