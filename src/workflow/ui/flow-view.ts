import { TreeList, plainTheme, type TreeNode, type UiTheme } from '@jackice/pi-ui';
import { SPACING, STATUS, displayWidth, flowProfile, padTo, safeText, separator, statusGlyph, titleOf, truncateTo, type FlowNodeState, type IconProfile } from './tokens.ts';
import { currentNode, visibleRows, type DashboardOptions, type FlowNodeView, type FlowV320, type HistoryEntry } from './view-model.ts';
import { inspectorLines } from './inspector.ts';

function profileOf(options: DashboardOptions): IconProfile {
  return options.profile ?? flowProfile({ profile: options.iconProfile ?? 'unicode', ...(options.iconProfile === undefined ? {} : { iconProfile: options.iconProfile }) });
}

function stateTone(state: FlowNodeState): 'success' | 'accent' | 'warning' | 'error' | 'muted' {
  if (state === 'passed') return 'success';
  if (state === 'running' || state === 'finalizing') return 'accent';
  if (state === 'failed' || state === 'blocked') return 'error';
  if (state === 'repairing' || state === 'awaiting-approval' || state === 'awaiting-authorization') return 'warning';
  return 'muted';
}

function padRight(text: string, width: number): string {
  const clipped = truncateTo(text, width, 'unicode');
  return clipped + ' '.repeat(Math.max(0, width - displayWidth(clipped)));
}

function progressOf(flow: FlowV320): string {
  if (flow.progress === undefined || flow.progress.total <= 0) return '';
  return `${flow.progress.passed}/${flow.progress.total}`;
}

function runtimeText(state: FlowNodeState): string {
  return STATUS[state]?.inspector ?? 'Unknown';
}

function inspectorRows(flow: FlowV320, selected: FlowNodeView | undefined, options: DashboardOptions): string[] {
  const custom = options.inspector;
  if (custom !== undefined) {
    const stageTitle = titleOf(custom.stageId ?? selected?.id ?? '');
    return [
      `Stage / ${stageTitle}`,
      `Status     ${custom.status ?? ''}`,
      `Executor   ${custom.executor ?? ''}`,
      `Evidence   ${custom.evidence ?? ''}`,
      ...(custom.sources === undefined ? [] : [`Sources    ${custom.sources}`]),
      ...(custom.output === undefined ? [] : [`Output     ${custom.output}`]),
      '',
      `Selected: ${stageTitle}`,
      custom.next ?? '',
    ];
  }
  const stageId = selected?.id ?? '';
  const stageTitle = titleOf(stageId);
  const stateLabel = selected === undefined ? 'Unknown' : runtimeText(selected.state);
  const status = selected === undefined ? 'Unknown' : `${stateLabel}${selected.active ? ' (Current)' : ''}`;
  const executor = selected?.agent ?? 'Unknown';
  const evidence = selected?.evidenceRefs.join(', ') || 'Not available';
  return [
    `Stage / ${stageTitle}`,
    `ID         ${stageId}`,
    `Status     ${status}`,
    `Executor   ${executor}`,
    ...(selected?.model === undefined ? [] : [`Model      ${selected.model}`]),
    ...(selected?.taskId === undefined ? [] : [`Task       ${selected.taskId}`]),
    `Evidence   ${evidence}`,
    ...(selected?.reason === undefined ? [] : [`Reason     ${selected.reason.code}: ${selected.reason.summary}`]),
    `Next       ${selected?.reason?.summary ?? 'Wait for next step'}`,
    ...(selected?.children === undefined || selected.children.length === 0 ? [] : ['Children:', ...selected.children.map((child) => `  ${statusGlyph(child.state, 'unicode')} ${child.label}${child.taskId === undefined ? '' : ` (${child.taskId})`}`)]),
  ];
}

function renderTwoColumn(flow: FlowV320, options: DashboardOptions, profile: IconProfile): string[] {
  const width = Math.max(30, options.width ?? 120);
  const height = options.height ?? 30;
  const inner = width - 2;
  const ascii = profile === 'ascii';
  const v = ascii ? '|' : '│';
  const h = ascii ? '-' : '─';
  const tl = ascii ? '+' : '╭';
  const tr = ascii ? '+' : '╮';
  const bl = ascii ? '+' : '╰';
  const br = ascii ? '+' : '╯';
  const ml = ascii ? '+' : '├';
  const mr = ascii ? '+' : '┤';
  const tm = ascii ? '+' : '┬';
  const bm = ascii ? '+' : '┴';
  const line = (content: string): string => `${v}${padRight(` ${content}`, inner)}${v}`;
  const dividerL = Math.max(38, Math.floor(inner * 0.42));
  const safeDividerL = Math.min(dividerL, inner - 1);
  const dividerR = inner - safeDividerL - 1;
  const row = (left: string, right: string): string => `${v}${padRight(` ${left}`, safeDividerL)}${v}${padRight(` ${right}`, dividerR)}${v}`;
  const theme = options.theme ?? plainTheme();
  const selectedId = options.selection ?? currentNode(flow)?.id;
  const rows = visibleRows(flow, { ...(options.collapsed === undefined ? {} : { collapsed: options.collapsed }), ...(options.includeSkipped === undefined ? {} : { includeSkipped: options.includeSkipped }) });
  const nodes = rows.map((entry) => entry.node);
  const collapsed = options.collapsed ?? new Set<string>();
  const allLeftRows = ['Flow', ...rows.flatMap((row) => {
    const node = row.node;
    const prefix = selectedId === node.id ? (profile === 'ascii' ? '>' : '›') : ' ';
    const indent = row.depth === 0 ? '' : `${'  '.repeat(row.depth)}${profile === 'ascii' ? '|- ' : '├─ '}`;
    const role = node.agent === undefined ? '' : `  ${node.agent}`;
    const rowsOut = [`${prefix} ${indent}${theme.fg(stateTone(node.state), statusGlyph(node.state, profile))} ${node.label}${role}`];
    if (collapsed.has(node.id)) rowsOut.push(`${'  '.repeat(row.depth + 1)}… ${node.children?.length ?? 0} hidden`);
    return rowsOut;
  })];
  const selected = nodes.find((node) => node.id === selectedId) ?? nodes[0];
  const rightRows = inspectorRows(flow, selected, options);
  const maxBody = Math.max(1, height - 7);
  const bodyRows = Math.max(allLeftRows.length, rightRows.length);
  const visibleBody = bodyRows > maxBody ? Math.max(1, maxBody - 1) : bodyRows;
  const maxLeftOffset = Math.max(0, allLeftRows.length - visibleBody);
  const leftOffset = Math.max(0, Math.min(maxLeftOffset, Math.floor(options.scrollOffset ?? 0)));
  const leftWindow = allLeftRows.slice(leftOffset, leftOffset + visibleBody);
  const body = Array.from({ length: visibleBody }, (_, index) => row(leftWindow[index] ?? '', rightRows[index] ?? ''));
  if (bodyRows > visibleBody) body.push(row(`… ${bodyRows - visibleBody} more`, ''));
  const titleLine = `${h} Workflow / ${safeText(flow.name)} `;
  const top = `${tl}${titleLine}${h.repeat(Math.max(0, width - displayWidth(titleLine) - 2))}${tr}`;
  const headerRow = `Use · Managed · ${titleOf(flow.risk)} · ${flow.target ?? ''} · rev ${flow.epoch}   ${progressOf(flow)} · ${runtimeText(flow.runtimeState)}`;
  const footer = `↑↓ Navigate  Tab ${options.focusPane === 'details' ? 'Flow' : 'Details'}  f Current  r History  ? Help  Esc Close`;
  return [
    top,
    line(`Goal: ${safeText(flow.goalSummary)}`),
    line(headerRow),
    `${ml}${h.repeat(safeDividerL)}${tm}${h.repeat(dividerR)}${mr}`,
    ...body,
    `${ml}${h.repeat(safeDividerL)}${bm}${h.repeat(dividerR)}${mr}`,
    line(footer),
    `${bl}${h.repeat(Math.max(0, width - 2))}${br}`,
  ];
}

function renderTaskGraph(flow: FlowV320, options: DashboardOptions, profile: IconProfile): string[] {
  const width = Math.max(1, options.width ?? 80);
  const height = options.height ?? 18;
  const theme = options.theme ?? plainTheme();
  const current = currentNode(flow);
  if (current === undefined) return [];
  const stages = flow.nodes.filter((node) => options.includeSkipped === true || node.state !== 'skipped');
  const activeIndex = Math.max(0, stages.findIndex((node) => node.id === current.id));
  const collapsed = options.collapsed ?? new Set<string>();
  const lines: string[] = [];
  for (const stage of stages.slice(0, activeIndex)) lines.push(`${theme.fg(stateTone(stage.state), statusGlyph(stage.state, profile))} ${stage.label}`);
  const activeStage = stages[activeIndex] ?? current;
  const tasks = activeStage.children ?? [];
  const hasSubtasks = tasks.some((task) => (task.children?.length ?? 0) > 0);
  if (hasSubtasks) {
    const activeCount = tasks.filter((task) => task.active).length;
    const activeText = `${activeCount} active task${activeCount === 1 ? '' : 's'}`;
    lines.push(`${theme.fg(stateTone(activeStage.state), statusGlyph(activeStage.state, profile))} ${activeStage.label}`.padEnd(31) + activeText);
  } else {
    lines.push(`${theme.fg(stateTone(activeStage.state), statusGlyph(activeStage.state, profile))} ${activeStage.label}`);
  }
  if (!collapsed.has(activeStage.id)) {
    tasks.forEach((task, index) => {
      const last = index === tasks.length - 1;
      const prefix = profile === 'ascii' ? (last ? '`- ' : '|- ') : (last ? '└─ ' : '├─ ');
      const label = hasSubtasks ? `Task ${String(index + 1).padStart(2, '0')} · ${task.label}` : task.label;
      const selectedMark = options.selection === task.id || options.selection === task.id.split('/').at(-1) ? (profile === 'ascii' ? '> ' : '› ') : '  ';
      const taskCollapsed = collapsed.has(task.id) && (task.children?.length ?? 0) > 0;
      const collapseMark = taskCollapsed ? (profile === 'ascii' ? 'v ' : '▸ ') : '';
      lines.push(`${selectedMark}${collapseMark}${prefix}${theme.fg(stateTone(task.state), statusGlyph(task.state, profile))} ${label}${hasSubtasks ? '        ' : '     '}${task.taskId ?? task.id}`);
      if (taskCollapsed) {
        lines.push(`    … ${task.children?.length ?? 0} checks hidden`);
        return;
      }
      for (const [subIndex, subtask] of (task.children ?? []).entries()) {
        const subLast = subIndex === (task.children?.length ?? 0) - 1;
        const indent = profile === 'ascii' ? (last ? '   ' : '  |') : (last ? '   ' : '  │');
        const connector = profile === 'ascii' ? (subLast ? '`- ' : '|- ') : (subLast ? '└─ ' : '├─ ');
        const subSelected = options.selection === subtask.id || options.selection === subtask.id.split('/').at(-1) ? (profile === 'ascii' ? '> ' : '› ') : '';
        lines.push(`${subSelected}${indent}  ${connector}${theme.fg(stateTone(subtask.state), statusGlyph(subtask.state, profile))} ${subtask.label}`);
      }
    });
    const passed = tasks.filter((task) => task.state === 'passed').length;
    const join = options.join ?? { waiting: passed, total: tasks.length };
    lines.push(`  Join waiting ${join.waiting}/${join.total}`);
  } else {
    lines.push(`  … ${tasks.length} tasks hidden`);
  }
  for (const stage of stages.slice(activeIndex + 1)) lines.push(`${theme.fg(stateTone(stage.state), statusGlyph(stage.state, profile))} ${stage.label}`);
  const capped = Math.max(1, height);
  if (lines.length <= capped) return lines.map((line) => truncateTo(line, width, profile));
  const maxStart = Math.max(0, lines.length - capped);
  const requestedOffset = Math.max(0, Math.floor(options.scrollOffset ?? 0));
  const activeLine = Math.max(0, lines.findIndex((line) => line.includes(activeStage.label)));
  const start = requestedOffset > 0
    ? Math.min(maxStart, requestedOffset)
    : Math.max(0, Math.min(maxStart, activeLine - Math.floor(capped / 2)));
  return lines.slice(start, start + capped).map((line) => truncateTo(line, width, profile));
}

export function renderHistory(entries: readonly HistoryEntry[], options: { readonly name: string; readonly selectedRevision?: number; readonly width?: number; readonly height?: number; readonly profile?: IconProfile }): string[] {
  const width = Math.max(1, options.width ?? 100);
  const lines = [`History / ${safeText(options.name)}`];
  for (const entry of entries) {
    lines.push(`rev ${entry.revision}   ${entry.displayStatus.padEnd(12)} ${safeText(entry.target)}`);
  }
  if (options.selectedRevision !== undefined) lines.push(`Selected revision: ${options.selectedRevision} · Read-only`);
  const maxLines = options.height === undefined ? lines.length : Math.max(0, Math.floor(options.height));
  return lines.slice(0, maxLines).map((line) => truncateTo(line, width, options.profile ?? 'unicode'));
}

export function renderHelp(width: number, profile: IconProfile = 'unicode'): string[] {
  const lines = [
    '↑↓/j k  Navigate      ←/h Collapse/Flow    →/l Expand/Details',
    'Enter   Select/Details (never approves)    Tab Flow ↔ Details',
    'f       Follow current    r Revision/History    s Show/hide skipped',
    '?       Help             Esc Close/Return       PgUp/PgDn Page',
  ];
  return lines.map((line) => truncateTo(line, width, profile));
}

export function renderDashboard(flow: FlowV320, options: DashboardOptions = {}): string[] {
  const profile = profileOf(options);
  const width = Math.max(1, options.width ?? 120);
  const height = Math.max(1, options.height ?? 30);
  if (options.focus === 'history') {
    return renderHistory(options.history ?? [], { name: flow.name, ...(options.selectedRevision === undefined ? {} : { selectedRevision: options.selectedRevision }), width, height, profile });
  }
  if (options.focus === 'help') return renderHelp(width, profile).slice(0, height);
  const selectedId = options.selection ?? currentNode(flow)?.id;
  const current = currentNode(flow);
  const selected = flow.nodes.find((entry) => entry.id === selectedId) ?? current;
  if (options.focus === 'details') {
    const lines = inspectorLines(flow, selectedId, {
      width: Math.max(1, width),
      height: Math.max(1, height - 1),
      profile,
      ...(options.scrollOffset === undefined ? {} : { scrollOffset: options.scrollOffset }),
      ...(options.inspector?.next === undefined ? {} : { next: options.inspector.next }),
    });
    return [truncateTo(`Workflow / ${safeText(flow.name)} · Details`, width, profile), ...lines].slice(0, height);
  }
  if (height < 12 || width < 30) {
    const header = truncateTo(`Workflow / ${safeText(flow.name)}   ${progressOf(flow)} · ${runtimeText(flow.runtimeState)}`, width, profile);
    if (height < 5) return [header, truncateTo(current ? `${statusGlyph(current.state, profile)} ${current.label}` : 'No active stage', width, profile)].slice(0, height);
    const goal = truncateTo(`Goal: ${safeText(flow.goalSummary)}`, width, profile);
    const treeRows = visibleRows(flow, { ...(options.collapsed === undefined ? {} : { collapsed: options.collapsed }), ...(options.includeSkipped === undefined ? {} : { includeSkipped: options.includeSkipped }) });
    const rows = treeRows.map((row) => {
      const entry = row.node;
      const indent = row.depth === 0 ? '' : `${'  '.repeat(row.depth)}${profile === 'ascii' ? '|- ' : '├─ '}`;
      return `${selectedId === entry.id ? (profile === 'ascii' ? '> ' : '› ') : '  '}${indent}${statusGlyph(entry.state, profile)} ${truncateTo(entry.label, Math.max(1, width - 4 - indent.length), profile)}`;
    });
    const footer = truncateTo('↑↓ Navigate  Tab Details  f Current  r History  ? Help  Esc Close', width, profile);
    const maxRows = Math.max(1, height - 3);
    const selectedIndex = Math.max(0, treeRows.findIndex((row) => row.node.id === selectedId));
    const maxOffset = Math.max(0, rows.length - maxRows);
    let offset = Math.max(0, Math.min(maxOffset, Math.floor(options.scrollOffset ?? 0)));
    if (offset === 0 && (selectedIndex < offset || selectedIndex >= offset + maxRows)) offset = Math.max(0, Math.min(maxOffset, selectedIndex - maxRows + 1));
    return [header, goal, ...rows.slice(offset, offset + maxRows), footer].slice(0, height);
  }
  if (flow.nodes.some((node) => node.children !== undefined && node.children.length > 0)) {
    return renderTaskGraph(flow, options, profile);
  }
  if (width < 100) {
    const nodes = flow.nodes.filter((entry) => options.includeSkipped === true || entry.state !== 'skipped');
    const lines = [
      truncateTo(`Workflow / ${safeText(flow.name)}   ${progressOf(flow)} · ${runtimeText(flow.runtimeState)}`, width, profile),
      truncateTo(`Goal: ${safeText(flow.goalSummary)}`, width, profile),
    ];
    const tree = new TreeList(options.theme ?? plainTheme(), {
      nodes: nodes.map((entry): TreeNode => ({
        id: entry.id,
        label: `${statusGlyph(entry.state, profile)} ${entry.label}`,
        ...(entry.agent === undefined ? {} : { meta: entry.agent }),
        selectable: entry.state !== 'skipped',
        ...(entry.children === undefined ? {} : { children: entry.children.map((child) => ({ id: child.id, label: `${statusGlyph(child.state, profile)} ${child.label}` })) }),
      })),
      collapsed: options.collapsed ?? new Set<string>(),
      ...(selectedId === undefined ? {} : { selectedId }),
      ascii: profile === 'ascii',
      maxLines: Math.max(1, height - 3),
    });
    return [...lines, ...tree.render(Math.max(1, width))].slice(0, height);
  }
  return renderTwoColumn(flow, options, profile);
}

export function renderFlowTree(flow: FlowV320, width: number, theme: UiTheme = plainTheme(), selectedId?: string, profile: IconProfile = 'unicode'): string[] {
  const tree = new TreeList(theme, {
    nodes: flow.nodes.map((entry): TreeNode => ({
      id: entry.id,
      label: `${statusGlyph(entry.state, profile)} ${entry.label}`,
      meta: entry.agent ?? '',
      
      selectable: entry.state !== 'skipped',
      ...(entry.children === undefined ? {} : { children: entry.children.map((child): TreeNode => ({
        id: child.id,
        label: `${statusGlyph(child.state, profile)} ${child.label}`,
        ...(child.taskId === undefined ? {} : { meta: child.taskId }),
        ...(child.children === undefined ? {} : { children: child.children.map((grand) => ({ id: grand.id, label: `${statusGlyph(grand.state, profile)} ${grand.label}` })) }),
      })) }),
    })),
    ...(selectedId === undefined ? {} : { selectedId }),
    selectedActive: true,
    preserveLabelTone: true,
    labelFirst: true,
    ascii: profile === 'ascii',
  });
  return [...tree.renderRows(width).lines];
}

export function sideBySide(left: readonly string[], right: readonly string[], width: number, height: number): string[] {
  const room = Math.max(0, width - 1);
  const leftWidth = Math.max(0, Math.min(room, Math.floor(room * 0.42)));
  const rightWidth = Math.max(0, room - leftWidth);
  const rows: string[] = [];
  for (let index = 0; index < height; index += 1) {
    const l = padTo(truncateTo(left[index] ?? '', leftWidth), leftWidth);
    const r = padTo(truncateTo(right[index] ?? '', rightWidth), rightWidth);
    rows.push(`${l}│${r}`);
  }
  return rows;
}

export function frameBorder(width: number, profile: IconProfile = 'unicode'): { top: string; bottom: string } {
  const chars = profile === 'ascii' ? SPACING.dashboardFrameAscii : SPACING.dashboardFrameUnicode;
  const inner = Math.max(0, width - 2);
  return {
    top: `${chars.tl}${chars.h.repeat(inner)}${chars.tr}`,
    bottom: `${chars.bl}${chars.h.repeat(inner)}${chars.br}`,
  };
}
