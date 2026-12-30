import type { UiTheme } from '@jackice/pi-ui';
import { STATUS, displayWidth, flowSeparator, flowProfile, iconGlyph, padTo, safeText, separator, statusGlyph, titleOf, truncateTo, type FlowNodeState, type IconProfile } from './tokens.ts';
import { currentNode, type FlowV320, type HudOptions } from './view-model.ts';

function profileOf(options: HudOptions): IconProfile {
  return options.profile ?? flowProfile({ profile: options.iconProfile ?? 'unicode', ...(options.iconProfile === undefined ? {} : { iconProfile: options.iconProfile }) });
}

function progressOf(flow: FlowV320): string | undefined {
  if (flow.progress === undefined || flow.progress.total <= 0) return undefined;
  return `${flow.progress.passed}/${flow.progress.total}`;
}

function titleOfState(state: FlowNodeState): string {
  return STATUS[state]?.inspector ?? 'Unknown';
}

function timePart(options: HudOptions): string {
  if (options.time !== undefined) return options.time;
  return '';
}

function renderFlowWindow(stages: readonly { readonly state: FlowNodeState; readonly label: string }[], currentIndex: number, width: number, profile: IconProfile, flowSep: string): string {
  if (stages.length === 0) return '';
  const index = Math.max(0, Math.min(stages.length - 1, currentIndex));
  const build = (left: number, right: number): string => {
    const leftHidden = left;
    const rightHidden = stages.length - 1 - right;
    const body = stages.slice(left, right + 1).map((stage) => `${statusGlyph(stage.state, profile)} ${stage.label}`).join(flowSep);
    return `${leftHidden > 0 ? `${profile === 'ascii' ? '<' : '«'}${leftHidden} ` : ''}${body}${rightHidden > 0 ? ` +${rightHidden}` : ''}`;
  };
  let left = index;
  let right = index;
  let best = build(left, right);
  if (displayWidth(best) > width) return truncateTo(best, width, profile);
  while (true) {
    const canLeft = left > 0;
    const canRight = right < stages.length - 1;
    if (!canLeft && !canRight) break;
    const leftDistance = canLeft ? index - (left - 1) : Number.POSITIVE_INFINITY;
    const rightDistance = canRight ? (right + 1) - index : Number.POSITIVE_INFINITY;
    const candidates: Array<[number, number]> = [];
    if (leftDistance <= rightDistance && canLeft) {
      candidates.push([left - 1, right]);
      if (canRight) candidates.push([left, right + 1]);
    } else {
      if (canRight) candidates.push([left, right + 1]);
      if (canLeft) candidates.push([left - 1, right]);
    }
    let expanded = false;
    for (const [nextLeft, nextRight] of candidates) {
      const candidate = build(nextLeft, nextRight);
      if (displayWidth(candidate) <= width) {
        left = nextLeft;
        right = nextRight;
        best = candidate;
        expanded = true;
        break;
      }
    }
    if (!expanded) break;
  }
  return best;
}

function activeLines(flow: FlowV320, options: HudOptions, profile: IconProfile): string[] {
  const width = Math.max(1, options.width ?? 80);
  const sep = separator(profile);
  const flowSep = flowSeparator(profile);
  const icon = iconGlyph(flow.icon, profile);
  const name = safeText(flow.name);
  const target = flow.target ?? '';
  const risk = titleOf(flow.risk);
  const progress = progressOf(flow);
  const time = timePart(options);
  const current = currentNode(flow);
  const currentTitle = current === undefined ? titleOf(flow.stageIds[0] ?? '') : current.label;

  if (options.previousTarget !== undefined) {
    const previous = options.previousTarget ?? 'response';
    const lines = [`${name}${sep}rev ${flow.epoch}${sep}${previous} → ${target}`];
    for (const node of flow.nodes.filter((entry) => entry.kind === 'artifact')) {
      if (node.state === 'passed') lines.push(`${statusGlyph('passed', profile)} ${node.label}            Reused`);
      else lines.push(`${statusGlyph('invalidated', profile)} ${node.label}            Invalidated (old epoch)`);
    }
    if (flow.currentGate?.kind === 'g0' || flow.runtimeState === 'awaiting-authorization') {
      lines.push(`${statusGlyph('awaiting-authorization', profile)} ${safeText(options.gateLabel ?? 'Authorize workflow')}          Awaiting authorization`);
    }
    return lines;
  }

  if (flow.runtimeState === 'awaiting-authorization' || (flow.currentGate?.kind === 'g0' && flow.currentGate.receiptStatus === 'pending')) {
    const path = options.path ?? flow.scopeSummary ?? '';
    const row1 = `${icon} ${name}${flow.epoch > 1 ? ` · rev ${flow.epoch}` : ''}${sep}! Awaiting authorization`;
    const row2 = path.length > 0 ? `${target}${sep}${safeText(path)}` : target;
    return [row1, row2].filter((line) => line.length > 0);
  }

  if (flow.runtimeState === 'finalizing' || flow.runtimeState === 'recovering' || flow.runtimeState === 'cancelled' || flow.runtimeState === 'completed') {
    const defaultDetail = flow.runtimeState === 'finalizing' ? 'awaiting delivery receipt' : flow.runtimeState === 'recovering' ? 'checking task and lease status' : flow.runtimeState === 'cancelled' ? 'requested by user' : '';
    const detail = options.detail ?? flow.currentGate?.reason ?? defaultDetail ?? flow.scopeSummary ?? '';
    return [`${titleOfState(flow.runtimeState)}${sep}${safeText(detail)}`];
  }

  if (current?.state === 'awaiting-approval' || (flow.currentGate?.kind === 'approval' && flow.currentGate.receiptStatus === 'pending')) {
    const line1 = `${icon} ${name}${flow.epoch > 1 ? ` · rev ${flow.epoch}` : ''}${sep}! ${currentTitle}${risk.length > 0 ? `   ${risk}` : ''}${progress === undefined ? '' : `${sep}${progress}`}${time.length === 0 ? '' : `${sep}${time}`}`;
    return [line1, `Awaiting approval: ${currentTitle}`];
  }

  if (current?.state === 'blocked' || flow.runtimeState === 'blocked') {
    const reason = current?.reason?.code ?? flow.currentGate?.reason ?? 'Blocked';
    const line1 = `${icon} ${name}${flow.epoch > 1 ? ` · rev ${flow.epoch}` : ''}${sep}! ${currentTitle}${target.length > 0 ? `   ${target}` : ''}${progress === undefined ? '' : `${sep}${progress}`}`;
    return [line1, `Blocked: ${safeText(reason)}`];
  }

  if (current?.state === 'failed' || current?.state === 'repairing') {
    const stageTitle = currentTitle;
    const finding = options.finding ?? current?.reason?.code ?? 'failed';
    const lines = [`${statusGlyph(current?.state === 'repairing' ? 'repairing' : 'failed', profile)} ${stageTitle}`];
    lines.push(`  Blocking finding: ${safeText(finding)}`);
    if (options.repair !== undefined) lines.push(`  Repair round: ${options.repair.round}/${options.repair.max}`);
    lines.push(`  Next: ${safeText(options.next ?? current?.reason?.summary ?? 'repair and re-review')}`);
    return lines;
  }

  const skipped = flow.nodes.find((node) => node.state === 'skipped');
  if (skipped !== undefined && options.includeSkipped === true) {
    const reason = skipped.reason?.summary ?? 'conditional';
    return [`${statusGlyph('skipped', profile)} ${skipped.label}                 Skipped (${safeText(reason)})`];
  }

  const stages = flow.nodes.filter((node) => node.state !== 'skipped');
  const currentIndex = Math.max(0, stages.findIndex((stage) => stage.id === current?.id));
  const revLabel = flow.epoch > 1 ? ` · rev ${flow.epoch}` : '';
  if (width >= 100) {
    const line1 = `${icon} ${name}${revLabel}${sep}${currentTitle}   ${risk}${sep}${target}${sep}${progress ?? ''}${time.length > 0 ? `${sep}${time}` : ''}`;
    const flowLine = renderFlowWindow(stages, currentIndex, width, profile, flowSep);
    const activeTasks = flow.taskProgress !== undefined && flow.taskProgress.total > 0 ? `${flow.taskProgress.active} active tasks` : undefined;
    const detail = options.role !== undefined && options.path !== undefined ? `${safeText(options.role)}${sep}${safeText(options.path)}` : (options.path !== undefined ? safeText(options.path) : activeTasks ?? `${flow.risk}${sep}${flow.target ?? ''}`);
    return [truncateTo(line1, width, profile), truncateTo(flowLine, width, profile), truncateTo(detail, width, profile)];
  }
  const narrowTitle = current?.state !== undefined && current?.state !== 'running' ? `${statusGlyph(current.state, profile)} ` : `${statusGlyph('running', profile)} `;
  const fitNarrow = (suffix: string): string => {
    const headerCurrent = width >= 70 ? currentTitle : `${narrowTitle}${currentTitle}`;
    const full = `${icon} ${name}${revLabel}${sep}${headerCurrent}${suffix}`;
    if (displayWidth(full) <= width) return full;
    const currentFirst = `${icon} ${narrowTitle}${currentTitle}${suffix}`;
    if (displayWidth(currentFirst) <= width) return currentFirst;
    return truncateTo(`${narrowTitle}${currentTitle}${suffix}`, width, profile);
  };
  if (width >= 70) {
    const line1 = fitNarrow(target.length > 0 ? `   ${target}${sep}${progress ?? ''}` : progress === undefined ? '' : `   ${progress}`);
    const flowLine = renderFlowWindow(stages, currentIndex, width, profile, flowSep);
    return [line1, truncateTo(flowLine, width, profile)];
  }
  if (width < 30) return [fitNarrow('')];
  return [fitNarrow(''), truncateTo(`${target}${sep}${progress ?? ''}`, width, profile)];
}

export function renderHud(flow: FlowV320 | undefined, options: HudOptions = {}): string[] {
  const profile = profileOf(options);
  const width = Math.max(1, options.width ?? 80);
  if (options.pending !== undefined) {
    const sep = separator(profile);
    const icon = iconGlyph(options.pending.icon ?? 'workflow', profile);
    return [notExceeded(`${icon} ${safeText(options.pending.workflowName)}${sep}${options.pending.mode === 'pin' ? 'Pinned' : 'Next request'}`, width, profile)];
  }
  if (flow === undefined || flow.runtimeState === 'pending') return [];
  if (options.headless === true) return renderHeadless(flow);
  const lines = activeLines(flow, { ...options, width, profile }, profile);
  return lines.map((line) => notExceeded(line, width, profile));
}

function notExceeded(line: string, width: number, profile: IconProfile): string {
  if (displayWidth(line) <= width) return line;
  return truncateTo(line, width, profile);
}

export function renderHeadless(flow: FlowV320 | undefined, state: 'active' | 'no-active' | 'unavailable' = 'active'): string[] {
  if (state === 'unavailable') return ['Workflow status unavailable'];
  if (flow === undefined || state === 'no-active') return ['No active workflow.'];
  const current = currentNode(flow);
  const lines = [
    `Workflow ${safeText(flow.name)} · rev ${flow.epoch} · ${titleOfState(flow.runtimeState)}`,
    `Stage: ${current?.label ?? titleOf(flow.stageIds[0] ?? '')}`,
    ...(flow.target === undefined ? [] : [`Target: ${safeText(flow.target)}`]),
    ...(flow.progress === undefined ? [] : [`Progress: ${flow.progress.passed}/${flow.progress.total}`]),
    ...(current?.taskId === undefined ? [] : [`Task: ${safeText(current.taskId)}`]),
  ];
  return lines;
}

export function renderPendingHud(workflowName: string, icon: string, mode: 'use' | 'pin', width = 80, profile: IconProfile = 'unicode'): string[] {
  return renderHud(undefined, { width, profile, pending: { workflowName, icon, mode } });
}

export function styleHudLines(lines: readonly string[], theme: UiTheme, profile: IconProfile = 'unicode'): string[] {
  return lines.map((line, row) => {
    if (row === 0) {
      // 仅给可识别状态 glyph 和首图标上色，不改动宽度/文本语义。
      let out = '';
      let index = 0;
      while (index < line.length) {
        const char = line[index]!;
        const entry = Object.values(STATUS).find((candidate) => candidate.unicode === char || candidate.ascii === char);
        if (entry !== undefined && (index === 0 || /[\s·|]/u.test(line[index - 1] ?? '')) && (index + 1 >= line.length || /\s/u.test(line[index + 1] ?? ''))) {
          const styled = entry.bold === true ? theme.bold(theme.fg(entry.glyphTone, char)) : theme.fg(entry.glyphTone, char);
          out += styled;
        } else if (index === 0) {
          out += theme.fg('accent', char);
        } else {
          out += char;
        }
        index += 1;
      }
      return out;
    }
    return line;
  });
}

export function hudHeight(width: number, rows = 3): number {
  const budget = width >= 100 ? 3 : width >= 30 ? 2 : 1;
  return Math.min(rows, budget);
}

export function padHudLine(line: string, width: number): string {
  return padTo(line, width);
}
