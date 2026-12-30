import { STATUS, displayWidth, padTo, safeText, statusGlyph, titleOf, truncateTo, type IconProfile } from './tokens.ts';
import { currentNode, nodeById, type FlowNodeView, type FlowV320 } from './view-model.ts';

export interface InspectorOptions {
  readonly width?: number;
  readonly height?: number;
  readonly profile?: IconProfile;
  readonly scrollOffset?: number;
  readonly now?: number;
  readonly model?: string;
  readonly inputs?: readonly string[];
  readonly gateSummary?: string;
  readonly next?: string;
}

export function inspectorLines(flow: FlowV320, selectedId: string | undefined, options: InspectorOptions = {}): string[] {
  const width = Math.max(1, options.width ?? 56);
  const selected = nodeById(flow, selectedId) ?? currentNode(flow) ?? flow.nodes[0];
  const lines: string[] = [];
  if (selected === undefined) {
    lines.push('Stage / Unknown', 'Status       Unknown', 'Evidence     Not available');
  } else {
    const stateText = STATUS[selected.state]?.inspector ?? 'Unknown';
    const statusLabel = `${stateText}${selected.active ? ' (Current)' : ''}`;
    lines.push(`Stage / ${safeText(selected.label)}`);
    lines.push(`ID         ${safeText(selected.id)}`);
    lines.push(`Status     ${statusLabel}`);
    lines.push(`Executor   ${safeText(selected.agent ?? 'Unknown')}`);
    lines.push(`Model      ${safeText(options.model ?? selected.model ?? 'Unknown')}`);
    if (selected.taskId !== undefined) lines.push(`Task       ${safeText(selected.taskId)}`);
    lines.push(`Inputs     ${safeText((options.inputs ?? []).join(', ') || 'Not available')}`);
    if (flow.currentGate !== undefined) lines.push(`Gate       ${safeText(options.gateSummary ?? flow.currentGate.kind)}`);
    lines.push(`Evidence   ${safeText(selected.evidenceRefs.join(', ') || 'Not available')}`);
    if (selected.reason !== undefined) lines.push(`Reason     ${safeText(selected.reason.code)}: ${safeText(selected.reason.summary)}`);
    lines.push(`Next       ${safeText(options.next ?? selected.reason?.summary ?? 'Wait for next step')}`);
    if (selected.children !== undefined && selected.children.length > 0) {
      lines.push('Children:');
      for (const child of selected.children) {
        lines.push(`  ${statusGlyph(child.state, options.profile ?? 'unicode')} ${safeText(child.label)}${child.taskId === undefined ? '' : ` (${safeText(child.taskId)})`}`);
      }
    }
  }
  const wrapped = lines.flatMap((line) => wrapText(line, width));
  const height = options.height === undefined ? wrapped.length : Math.max(1, Math.floor(options.height));
  const maxOffset = Math.max(0, wrapped.length - height);
  const offset = Math.min(maxOffset, Math.max(0, Math.floor(options.scrollOffset ?? 0)));
  return wrapped.slice(offset, offset + height).map((line) => padTo(truncateTo(line, width), width));
}

function wrapText(text: string, width: number): string[] {
  const rows: string[] = [];
  let current = '';
  for (const char of safeText(text)) {
    if (current.length > 0 && displayWidth(current + char) > width) {
      rows.push(current);
      current = '';
    }
    current += char;
  }
  if (current.length > 0 || rows.length === 0) rows.push(current);
  return rows;
}

export function summaryLine(node: FlowNodeView | undefined, profile: IconProfile = 'unicode'): string {
  if (node === undefined) return 'Unknown';
  return `${statusGlyph(node.state, profile)} ${titleOf(node.id)}`;
}
