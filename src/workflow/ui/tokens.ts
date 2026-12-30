import { displayWidth as piDisplayWidth, pad as piPad, sanitizeLine as piSanitizeLine, truncate as piTruncate, middleTruncate as piMiddleTruncate, type Tone } from '@jackice/pi-ui';

export type FlowNodeState = 'pending' | 'running' | 'awaiting-approval' | 'awaiting-authorization' | 'waiting' | 'passed' | 'blocked' | 'failed' | 'paused' | 'repairing' | 'recovering' | 'finalizing' | 'completed' | 'cancelled' | 'skipped' | 'invalidated' | 'unknown';
export type IconProfile = 'unicode' | 'ascii' | 'nerd';
export type WorkflowIconKey = 'code' | 'bug' | 'branch' | 'gauge' | 'pen' | 'search' | 'shield' | 'workflow';

export interface StatusStyle {
  readonly unicode: string;
  readonly ascii: string;
  readonly glyphTone: Tone;
  readonly labelTone: Tone;
  readonly bold?: boolean;
  readonly inspector: string;
}

export const STATUS: Readonly<Record<FlowNodeState, StatusStyle>> = Object.freeze({
  pending: { unicode: '○', ascii: '.', glyphTone: 'muted', labelTone: 'muted', inspector: 'Pending' },
  running: { unicode: '◉', ascii: '*', glyphTone: 'accent', labelTone: 'accent', bold: true, inspector: 'Running' },
  'awaiting-approval': { unicode: '!', ascii: '!', glyphTone: 'warning', labelTone: 'warning', inspector: 'Awaiting approval' },
  'awaiting-authorization': { unicode: '!', ascii: '!', glyphTone: 'warning', labelTone: 'warning', inspector: 'Awaiting authorization' },
  waiting: { unicode: '◌', ascii: ':', glyphTone: 'accent', labelTone: 'text', inspector: 'Waiting' },
  passed: { unicode: '✓', ascii: '+', glyphTone: 'success', labelTone: 'text', inspector: 'Passed' },
  blocked: { unicode: '!', ascii: '!', glyphTone: 'warning', labelTone: 'warning', inspector: 'Blocked' },
  failed: { unicode: '×', ascii: 'x', glyphTone: 'error', labelTone: 'error', inspector: 'Failed' },
  paused: { unicode: '‖', ascii: '=', glyphTone: 'warning', labelTone: 'muted', inspector: 'Paused' },
  repairing: { unicode: '↻', ascii: '~', glyphTone: 'accent', labelTone: 'accent', inspector: 'Repairing' },
  recovering: { unicode: '↻', ascii: '~', glyphTone: 'warning', labelTone: 'warning', inspector: 'Recovering' },
  finalizing: { unicode: '◉', ascii: '*', glyphTone: 'accent', labelTone: 'accent', inspector: 'Finalizing' },
  completed: { unicode: '✓', ascii: '+', glyphTone: 'success', labelTone: 'text', inspector: 'Completed' },
  cancelled: { unicode: '×', ascii: 'x', glyphTone: 'muted', labelTone: 'muted', inspector: 'Cancelled' },
  skipped: { unicode: '–', ascii: '-', glyphTone: 'muted', labelTone: 'muted', inspector: 'Skipped' },
  invalidated: { unicode: '↻', ascii: '~', glyphTone: 'warning', labelTone: 'muted', inspector: 'Invalidated' },
  unknown: { unicode: '?', ascii: '?', glyphTone: 'warning', labelTone: 'text', inspector: 'Unknown' },
});

export const ICONS: Readonly<Record<WorkflowIconKey, { readonly unicode: string; readonly ascii: string; readonly nerdCodepoint: string }>> = Object.freeze({
  code: { unicode: '‹', ascii: 'C', nerdCodepoint: 'U+F121' },
  bug: { unicode: '※', ascii: 'B', nerdCodepoint: 'U+F188' },
  branch: { unicode: '↳', ascii: 'R', nerdCodepoint: 'U+F126' },
  gauge: { unicode: '≈', ascii: 'P', nerdCodepoint: 'U+F0E4' },
  pen: { unicode: '✎', ascii: 'W', nerdCodepoint: 'U+F040' },
  search: { unicode: '⌕', ascii: 'I', nerdCodepoint: 'U+F002' },
  shield: { unicode: '◇', ascii: 'V', nerdCodepoint: 'U+F132' },
  workflow: { unicode: '◈', ascii: 'F', nerdCodepoint: 'U+F0E8' },
});

export const SPACING = Object.freeze({
  hudPaddingX: 0,
  groupSeparatorUnicode: ' · ',
  groupSeparatorAscii: ' | ',
  flowConnectorUnicode: ' ─ ',
  flowConnectorAscii: ' - ',
  selectedPrefixUnicode: '›',
  selectedPrefixAscii: '>',
  selectedPrefixCells: 2,
  statusGlyphCells: 1,
  treeIndent: 3,
  dashboardFrameUnicode: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' },
  dashboardFrameAscii: { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' },
  panelPaddingX: 1,
  panelPaddingXBelow50: 0,
  headerLines: 1,
  footerLines: 1,
  subtitleMaxLines: 2,
  truncationUnicode: '…',
  truncationAscii: '...',
});

export const SIZES = Object.freeze({
  widths: [30, 50, 80, 120, 160],
  heights: [5, 10, 18, 30, 45],
  hudWidthSegments: [[1, 29], [30, 69], [70, 99], [100, 160]] as readonly (readonly [number, number])[],
  compactHeightThreshold: 12,
  minimumHeightThreshold: 5,
  activeHudRows: [[100, 160, 3], [30, 99, 2], [1, 29, 1]] as readonly (readonly [number, number, number])[],
  overlayMaxWidth: 140,
  dashboardMinUsableWidth: 30,
  twoColumnMinWidth: 100,
  minLeft: 38,
  minRight: 50,
});

export const ACRONYMS = new Set(['TDD', 'SDD', 'HTML', 'G0', 'API', 'UI', 'RPC', 'ID', 'LSP', 'DAP']);

export function titleOf(id: string): string {
  return id.split('-').map((part) => {
    if (part.length === 0) return part;
    const upper = part.toUpperCase();
    if (ACRONYMS.has(upper)) return upper;
    return `${upper[0]}${part.slice(1)}`;
  }).join(' ');
}

export function statusGlyph(state: FlowNodeState, profile: IconProfile = 'unicode'): string {
  const entry = STATUS[state] ?? STATUS.unknown;
  return profile === 'ascii' ? entry.ascii : entry.unicode;
}

export function statusEntry(state: FlowNodeState): StatusStyle {
  return STATUS[state] ?? STATUS.unknown;
}

export function iconGlyph(key: string, profile: IconProfile = 'unicode'): string {
  const entry = ICONS[key as WorkflowIconKey] ?? ICONS.workflow;
  if (profile === 'ascii') return entry.ascii;
  if (profile === 'nerd') {
    const parsed = Number.parseInt(entry.nerdCodepoint.slice(2), 16);
    return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : entry.unicode;
  }
  return entry.unicode;
}

export function separator(profile: IconProfile = 'unicode'): string {
  return profile === 'ascii' ? SPACING.groupSeparatorAscii : SPACING.groupSeparatorUnicode;
}

export function flowSeparator(profile: IconProfile = 'unicode'): string {
  return profile === 'ascii' ? SPACING.flowConnectorAscii : SPACING.flowConnectorUnicode;
}

export function safeText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return piSanitizeLine(value.replace(/[\u0000-\u001f\u007f]/gu, ' '));
}

export function displayWidth(text: string): number {
  return piDisplayWidth(text);
}

export function truncateTo(text: string, width: number, profile: IconProfile = 'unicode'): string {
  if (width <= 0) return '';
  const safe = safeText(text);
  if (displayWidth(safe) <= width) return safe;
  const suffix = profile === 'ascii' ? '...' : '…';
  if (width <= suffix.length) return piTruncate(safe, width);
  return piTruncate(safe, width - displayWidth(suffix)) + suffix;
}

export function padTo(text: string, width: number): string {
  return piPad(text, width);
}

export function middleTruncateTo(text: string, width: number): string {
  return piMiddleTruncate(safeText(text), Math.max(0, width));
}

export function flowProfile(fixtureOrProfile: { readonly profile?: string | undefined; readonly iconProfile?: string | undefined } | string | undefined): IconProfile {
  const raw = typeof fixtureOrProfile === 'string' ? fixtureOrProfile : fixtureOrProfile?.iconProfile ?? fixtureOrProfile?.profile;
  return raw === 'ascii' || raw === 'nerd' ? raw : 'unicode';
}
