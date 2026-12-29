// V3.2.0 H1 视觉契约夹具生成器：从 fixture 数据经同一确定性参考 render path 生成 text snapshot/style metadata。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const outDir = path.join(repo, 'tests', 'fixtures', 'ui', 'v320');

const writeJson = (name, value) => writeFileSync(path.join(outDir, name), `${JSON.stringify(value, null, 2)}\n`);
const padRight = (text, width) => text + ' '.repeat(Math.max(0, width - text.length));
const center = (text, width) => {
  const room = Math.max(0, width - text.length);
  const left = Math.floor(room / 2);
  return `${' '.repeat(left)}${text}${' '.repeat(room - left)}`;
};
const iconOf = (tokens, key, profile) => tokens.icons[key][profile === 'ascii' ? 'ascii' : 'unicode'];
const stateGlyph = (tokens, state, profile) => tokens.status[state][profile === 'ascii' ? 'ascii' : 'unicode'];
const flowSep = (profile) => (profile === 'ascii' ? ' - ' : ' ─ ');

const TOKENS = {
  fixture: true,
  version: 1,
  source: 'docs/pi-workflow/pi-workflow-v3.2.0-tui-design-specification.md §4,§5,§6',
  status: {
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
  },
  icons: {
    code: { unicode: '‹', ascii: 'C', nerdCodepoint: 'U+F121' },
    bug: { unicode: '※', ascii: 'B', nerdCodepoint: 'U+F188' },
    branch: { unicode: '↳', ascii: 'R', nerdCodepoint: 'U+F126' },
    gauge: { unicode: '≈', ascii: 'P', nerdCodepoint: 'U+F0E4' },
    pen: { unicode: '✎', ascii: 'W', nerdCodepoint: 'U+F040' },
    search: { unicode: '⌕', ascii: 'I', nerdCodepoint: 'U+F002' },
    shield: { unicode: '◇', ascii: 'V', nerdCodepoint: 'U+F132' },
    workflow: { unicode: '◈', ascii: 'F', nerdCodepoint: 'U+F0E8' },
  },
  spacing: {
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
  },
  sizes: {
    widths: [30, 50, 80, 120, 160],
    heights: [5, 10, 18, 30, 45],
    hudWidthSegments: [[1, 29], [30, 69], [70, 99], [100, 160]],
    compactHeightThreshold: 12,
    minimumHeightThreshold: 5,
    activeHudRows: [[100, 160, 3], [30, 99, 2], [1, 29, 1]],
    overlayMaxWidth: 140,
    dashboardMinUsableWidth: 30,
    twoColumnMinWidth: 100,
    minLeft: 38,
    minRight: 50,
  },
  uiIconSchema: { optional: true, semanticKeys: ['code', 'bug', 'branch', 'gauge', 'pen', 'search', 'shield', 'workflow'], defaultKey: 'workflow', rejectUnknownFields: true },
};

const WRITING_STANDARD = ['research', 'outline', 'outline-approval', 'draft', 'editorial-review', 'polish', 'deliver-file', 'verify', 'complete'];
const FEATURE_COMPLEX = ['discovery', 'specification', 'spec-approval', 'implementation-plan', 'plan-approval', 'implement', 'quality-review', 'verify', 'complete'];
const base = { width: 120, height: 30, theme: 'catppuccin-mocha-transparent', profile: 'unicode', iconProfile: 'unicode', focus: 'input', selection: null, collapsed: [], scroll: 0, time: '02:16' };

const fixtures = [
  { id: 'V01', name: 'Native', description: 'Native idle zero rows', width: 80, journal: { status: 'native', activeRun: null }, compiledPlan: null, scenarios: [{ id: 'native', width: 80, height: 18, profile: 'unicode' }] },
  { id: 'V02', name: 'Pending Use/Pin', description: 'Use and Pin pending one-line HUD', width: 80, workflowName: 'Writing', icon: 'pen', journal: { status: 'pending' }, compiledPlan: null, scenarios: [{ id: 'use', width: 80, height: 18, profile: 'unicode', mode: 'use' }, { id: 'pin', width: 80, height: 18, profile: 'unicode', mode: 'pin' }] },
  { id: 'V03', name: 'Writing standard project-file HUD', description: 'Writing standard project-file at Draft; width matrix', width: 120, workflowName: 'Writing', icon: 'pen', risk: 'standard', target: 'project-file', currentStage: 'draft', time: '02:16', progress: { passed: 3, total: 9 }, path: 'docs/article.html', role: 'main', stages: WRITING_STANDARD.map((id, index) => ({ id, state: index < 3 ? 'passed' : index === 3 ? 'running' : 'pending' })), compiledPlan: { workflowId: 'writing', risk: 'standard', variant: 'standard', target: 'project-file', stages: WRITING_STANDARD }, scenarios: [{ id: 'w120', width: 120, height: 18, profile: 'unicode' }, { id: 'w80', width: 80, height: 18, profile: 'unicode' }, { id: 'w50', width: 50, height: 18, profile: 'unicode' }, { id: 'w30', width: 30, height: 18, profile: 'unicode' }, { id: 'ascii-w30', width: 30, height: 18, profile: 'ascii' }, { id: 'w160', width: 160, height: 18, profile: 'unicode' }] },
  { id: 'V04', name: 'G0 awaiting authorization', description: 'G0 not compiled/approved', width: 80, workflowName: 'Writing', icon: 'pen', target: 'project-file', targetPath: 'docs/article.html', journal: { status: 'awaiting-authorization', gate: 'g0' }, compiledPlan: null, scenarios: [{ id: 'g0', width: 80, height: 18, profile: 'unicode' }] },
  { id: 'V05', name: 'Spec approval pending', description: 'Feature complex spec approval', width: 120, workflowName: 'Feature', icon: 'code', risk: 'complex', target: 'project-file', currentStage: 'spec-approval', time: '04:21', progress: { passed: 2, total: 9 }, stages: FEATURE_COMPLEX.map((id, index) => ({ id, state: index < 2 ? 'passed' : index === 2 ? 'awaiting-approval' : 'pending' })), compiledPlan: { workflowId: 'feature', risk: 'complex', stages: FEATURE_COMPLEX }, approvals: [{ stageId: 'spec-approval', target: 'spec', receiptStatus: 'pending' }], scenarios: [{ id: 'approval', width: 120, height: 18, profile: 'unicode' }] },
  { id: 'V06', name: 'Blocked validation failure', description: 'Writing project-file blocked with validator code', width: 80, workflowName: 'Writing', icon: 'pen', target: 'project-file', currentStage: 'verify', progress: { passed: 7, total: 9 }, blockReason: 'FILE_NOT_FOUND', stages: WRITING_STANDARD.map((id, index) => ({ id, state: id === 'verify' ? 'blocked' : index < 7 ? 'passed' : 'pending' })), compiledPlan: { workflowId: 'writing', risk: 'standard', target: 'project-file', stages: WRITING_STANDARD }, scenarios: [{ id: 'blocked', width: 80, height: 18, profile: 'unicode' }] },
  { id: 'V07', name: 'Dashboard writing selection', description: 'Writing current Editorial Review, selected Research', width: 120, height: 30, focus: 'dashboard', selection: 'research', workflowName: 'Writing', icon: 'pen', goal: 'Research project and save docs/article.html', risk: 'standard', target: 'project-file', currentStage: 'editorial-review', progress: { passed: 4, total: 9 }, stages: WRITING_STANDARD.map((id, index) => ({ id, state: index < 4 ? 'passed' : index === 4 ? 'running' : 'pending', role: id === 'editorial-review' ? 'reviewer' : id === 'outline-approval' ? 'user' : 'main' })), selectedStage: 'research', inspector: { stageId: 'research', status: 'Passed', executor: 'main', evidence: 'research-report', sources: 12, output: 'evidence', next: 'Current: Editorial Review' }, compiledPlan: { workflowId: 'writing', risk: 'standard', target: 'project-file', stages: WRITING_STANDARD }, scenarios: [{ id: 'dashboard', width: 120, height: 30, profile: 'unicode' }] },
  { id: 'V08', name: 'Complex coding active tasks', description: 'Task loop with two active tasks, join 0/2', width: 100, height: 30, focus: 'dashboard', workflowName: 'Feature', icon: 'code', risk: 'complex', currentStage: 'implement', progress: { passed: 5, total: 9 }, stages: FEATURE_COMPLEX.map((id, index) => ({ id, state: index < 5 ? 'passed' : index === 5 ? 'running' : 'pending' })), tasks: [{ id: 'task-01', label: 'Backend', state: 'running', subtasks: [{ id: 'red-green', state: 'passed' }, { id: 'spec-review', state: 'running' }, { id: 'quality-review', state: 'pending' }] }, { id: 'task-02', label: 'Frontend', state: 'running', subtasks: [{ id: 'implementation', state: 'running' }, { id: 'spec-review', state: 'pending' }, { id: 'quality-review', state: 'pending' }] }], join: { waiting: 0, total: 2 }, compiledPlan: { workflowId: 'feature', risk: 'complex', stages: FEATURE_COMPLEX }, scenarios: [{ id: 'tasks', width: 100, height: 30, profile: 'unicode' }] },
  { id: 'V09', name: 'Fanout join', description: 'Fanout one passed one running, join 1/2; top-level progress 0/3', width: 80, workflowName: 'Investigation', icon: 'search', currentStage: 'research-fanout', progress: { passed: 0, total: 3 }, stages: [{ id: 'research-fanout', state: 'running' }, { id: 'reconcile-findings', state: 'pending' }, { id: 'complete', state: 'pending' }], tasks: [{ id: 'task-r1', label: 'Repository Evidence', state: 'passed' }, { id: 'task-r2', label: 'External Evidence', state: 'running' }], join: { waiting: 1, total: 2 }, compiledPlan: { workflowId: 'investigation', stages: ['research-fanout', 'reconcile-findings', 'complete'] }, scenarios: [{ id: 'fanout', width: 80, height: 18, profile: 'unicode' }] },
  { id: 'V10', name: 'Failure and repair', description: 'Quality review blocking finding, repair 1/2', width: 80, workflowName: 'Feature', icon: 'code', currentStage: 'quality-review', progress: { passed: 5, total: 9 }, blockReason: 'F-02', finding: 'F-02', repair: { round: 1, max: 2 }, next: 'repair and re-review', stages: FEATURE_COMPLEX.map((id, index) => ({ id, state: id === 'quality-review' ? 'failed' : index < 5 ? 'passed' : 'pending' })), compiledPlan: { workflowId: 'feature', risk: 'complex', stages: FEATURE_COMPLEX }, scenarios: [{ id: 'repair', width: 80, height: 18, profile: 'unicode' }] },
  { id: 'V11', name: 'Skipped conditional', description: 'Skipped deliver-file for response target', width: 80, workflowName: 'Writing', icon: 'pen', target: 'response', includeSkipped: true, stages: WRITING_STANDARD.map((id) => ({ id, state: id === 'deliver-file' ? 'skipped' : 'pending' })), compiledPlan: { workflowId: 'writing', target: 'response', stages: WRITING_STANDARD, skipped: ['deliver-file'] }, scenarios: [{ id: 'skipped', width: 80, height: 18, profile: 'unicode' }] },
  { id: 'V12', name: 'Revision response to project-file', description: 'rev2 reuses research/outline, invalidates old review, waiting G0', width: 100, workflowName: 'Writing', icon: 'pen', revision: 2, previousTarget: 'response', target: 'project-file', journal: { status: 'awaiting-authorization', gate: 'g0' }, artifacts: [{ id: 'research', state: 'reused' }, { id: 'outline', state: 'reused' }, { id: 'editorial-review', state: 'invalidated' }], gateLabel: 'Authorize workflow', gateState: 'awaiting-authorization', compiledPlan: { workflowId: 'writing', target: 'project-file', stages: WRITING_STANDARD }, scenarios: [{ id: 'revision', width: 100, height: 18, profile: 'unicode' }] },
  { id: 'V13', name: 'Lifecycle terminal states', description: 'Independent finalizing/recovering/cancelled/completed run states', width: 80, workflowName: 'Writing', icon: 'pen', scenarios: [{ id: 'finalizing', width: 80, height: 18, profile: 'unicode', state: 'finalizing', detail: 'awaiting delivery receipt' }, { id: 'recovering', width: 80, height: 18, profile: 'unicode', state: 'recovering', detail: 'checking task and lease status' }, { id: 'cancelled', width: 80, height: 18, profile: 'unicode', state: 'cancelled', detail: 'requested by user' }, { id: 'completed', width: 80, height: 18, profile: 'unicode', state: 'completed', detail: 'docs/article.html' }], compiledPlan: null },
  { id: 'V14', name: 'History read-only revisions', description: 'History current/superseded, selected revision read-only', width: 100, workflowName: 'Writing', icon: 'pen', selectedRevision: 1, revisions: [{ revision: 2, displayStatus: 'Completed', target: 'project-file' }, { revision: 1, displayStatus: 'Superseded', target: 'response' }], journal: { status: 'completed' }, compiledPlan: null, scenarios: [{ id: 'history', width: 100, height: 18, profile: 'unicode' }] },
  { id: 'V15', name: 'Headless projection and absence', description: 'Headless plain text, no active, unavailable; independent scenarios', width: 80, scenarioData: { active: { workflowId: 'writing', revision: 2, status: 'Running', stage: 'Editorial Review', target: 'project-file', progress: '4/9', taskId: 'task-review-1' }, noActive: {}, unavailable: {} }, compiledPlan: { workflowId: 'writing', stages: WRITING_STANDARD }, scenarios: [{ id: 'active', width: 80, height: 18, profile: 'unicode' }, { id: 'no-active', width: 80, height: 18, profile: 'unicode' }, { id: 'unavailable', width: 80, height: 18, profile: 'unicode' }] },
];

export function renderFixture(fixture, scenario, tokens = TOKENS) {
  const profile = scenario.profile ?? fixture.profile ?? 'unicode';
  const width = scenario.width ?? fixture.width ?? 80;
  const title = (id) => id.split('-').map((part) => part.toUpperCase() === part ? part : part[0].toUpperCase() + part.slice(1)).join(' ');
  const sep = profile === 'ascii' ? ' | ' : ' · ';
  const icon = iconOf(tokens, fixture.icon ?? 'workflow', profile);
  switch (fixture.id) {
    case 'V01': return [];
    case 'V02': return [`${icon} ${fixture.workflowName}${sep}${scenario.mode === 'pin' ? 'Pinned' : 'Next request'}`];
    case 'V03': {
      const stages = fixture.stages;
      const current = title(fixture.currentStage);
      const iconG = stateGlyph(tokens, 'running', profile);
      if (width >= 100) {
        let shown = [...stages];
        let hidden = 0;
        const buildFlow = () => `${shown.map((stage) => `${stateGlyph(tokens, stage.state, profile)} ${title(stage.id)}`).join(flowSep(profile))}${hidden > 0 ? ` +${hidden}` : ''}`;
        while (shown.length > 1 && buildFlow().length > width) {
          shown = shown.slice(0, -1);
          hidden += 1;
        }
        return [
          `${icon} ${fixture.workflowName}${sep}${current}   ${title(fixture.risk)}${sep}${fixture.target}${sep}${fixture.progress.passed}/${fixture.progress.total}${sep}${fixture.time}`,
          buildFlow(),
          `${fixture.role}${sep}${fixture.path}`,
        ];
      }
      if (width >= 70) {
        let shown = stages.slice(1, 6);
        let hidden = stages.length - 1 - shown.length;
        const buildFlow = () => `«1 ${shown.map((stage) => `${stateGlyph(tokens, stage.state, profile)} ${title(stage.id)}`).join(flowSep(profile))}${hidden > 0 ? ` +${hidden}` : ''}`;
        while (shown.length > 1 && buildFlow().length > width) {
          shown = shown.slice(0, -1);
          hidden += 1;
        }
        return [
          `${icon} ${fixture.workflowName}${sep}${current}   ${fixture.target}${sep}${fixture.progress.passed}/${fixture.progress.total}`,
          buildFlow(),
        ];
      }
      return [
        `${icon} ${fixture.workflowName}${sep}${profile === 'ascii' ? '*' : iconG} ${current}`,
        `${fixture.target}${sep}${fixture.progress.passed}/${fixture.progress.total}`,
      ];
    }
    case 'V04': return [`${icon} ${fixture.workflowName}${sep}! Awaiting authorization`, `${fixture.target}${sep}${fixture.targetPath}`];
    case 'V05': return [`${icon} ${fixture.workflowName}${sep}! ${title(fixture.currentStage)}   ${title(fixture.risk)}${sep}${fixture.progress.passed}/${fixture.progress.total}${sep}${fixture.time}`, `Awaiting approval: ${title(fixture.currentStage)}`];
    case 'V06': return [`${icon} ${fixture.workflowName}${sep}! ${title(fixture.currentStage)}   ${fixture.target}${sep}${fixture.progress.passed}/${fixture.progress.total}`, `Blocked: ${fixture.blockReason}`];
    case 'V07': {
      const inner = width - 2;
      const line = (content) => `│${padRight(` ${content}`, inner)}│`;
      const dividerL = Math.floor(inner * 0.42);
      const dividerR = inner - dividerL - 1;
      const row = (left, right) => `│${padRight(` ${left}`, dividerL)}│${padRight(` ${right}`, dividerR)}│`;
      const rightRows = [`Stage / ${title(fixture.selectedStage)}`, `Status     ${fixture.inspector.status}`, `Executor   ${fixture.inspector.executor}`, `Evidence   ${fixture.inspector.evidence}`, `Sources    ${fixture.inspector.sources}`, `Output     ${fixture.inspector.output}`, '', `Selected: ${title(fixture.selectedStage)}`, fixture.inspector.next];
      const leftRows = ['Flow', ...fixture.stages.map((stage) => `${fixture.selection === stage.id ? '›' : ' '} ${stateGlyph(tokens, stage.state, profile)} ${title(stage.id)}${stage.role ? `  ${stage.role}` : ''}`)];
      const rows = Math.max(leftRows.length, rightRows.length);
      const body = Array.from({ length: rows }, (_, i) => row(leftRows[i] ?? '', rightRows[i] ?? ''));
      const titleLine = `─ Workflow / ${fixture.workflowName} `;
      return [
        `╭${titleLine}${'─'.repeat(Math.max(0, width - titleLine.length - 2))}╮`,
        line(`Goal: ${fixture.goal}`),
        line(`Use · Managed · ${title(fixture.risk)} · ${fixture.target} · rev 1   ${fixture.progress.passed}/${fixture.progress.total} · Running`),
        `├${'─'.repeat(dividerL)}┬${'─'.repeat(dividerR)}┤`,
        ...body,
        `├${'─'.repeat(dividerL)}┴${'─'.repeat(dividerR)}┤`,
        line('↑↓ Navigate  Tab Details  f Current  r History  ? Help  Esc Close'),
        `╰${'─'.repeat(width - 2)}╯`,
      ];
    }
    case 'V08': {
      const lines = fixture.stages.filter((stage) => ['discovery', 'specification', 'spec-approval', 'implementation-plan', 'plan-approval'].includes(stage.id)).map((stage) => `${stateGlyph(tokens, stage.state, profile)} ${title(stage.id)}`);
      lines.push(`${stateGlyph(tokens, 'running', profile)} Implement                    2 active tasks`);
      fixture.tasks.forEach((task, index) => {
        const last = index === fixture.tasks.length - 1;
        lines.push(`  ${last ? '└─' : '├─'} ${stateGlyph(tokens, task.state, profile)} Task ${String(index + 1).padStart(2, '0')} · ${task.label}        ${task.id}`);
        task.subtasks.forEach((subtask, subIndex) => {
          const prefix = `${last ? '   ' : '  │'}  ${subIndex === task.subtasks.length - 1 ? '└─' : '├─'}`;
          lines.push(`${prefix} ${stateGlyph(tokens, subtask.state, profile)} ${title(subtask.id)}`);
        });
      });
      lines.push(`  Join waiting ${fixture.join.waiting}/${fixture.join.total}`);
      for (const stage of fixture.stages.filter((entry) => ['verify', 'complete'].includes(entry.id))) lines.push(`${stateGlyph(tokens, stage.state, profile)} ${title(stage.id)}`);
      return lines;
    }
    case 'V09': return [
      `${stateGlyph(tokens, 'running', profile)} ${title(fixture.currentStage)}`,
      ...fixture.tasks.map((task, i) => `  ${i === fixture.tasks.length - 1 ? '└─' : '├─'} ${stateGlyph(tokens, task.state, profile)} ${task.label}     ${task.id}`),
      `  Join waiting ${fixture.join.waiting}/${fixture.join.total}`,
      ...fixture.stages.slice(1).map((stage) => `${stateGlyph(tokens, stage.state, profile)} ${title(stage.id)}`),
    ];
    case 'V10': return [`${stateGlyph(tokens, 'failed', profile)} ${title(fixture.currentStage)}`, `  Blocking finding: ${fixture.finding}`, `  Repair round: ${fixture.repair.round}/${fixture.repair.max}`, `  Next: ${fixture.next}`];
    case 'V11': return [`${stateGlyph(tokens, 'skipped', profile)} ${title('deliver-file')}                 Skipped (response target)`];
    case 'V12': return [
      `${fixture.workflowName}${sep}rev ${fixture.revision}${sep}${fixture.previousTarget} → ${fixture.target}`,
      ...fixture.artifacts.map((artifact) => `${artifact.state === 'reused' ? stateGlyph(tokens, 'passed', profile) : stateGlyph(tokens, 'invalidated', profile)} ${title(artifact.id)}            ${artifact.state === 'reused' ? 'Reused' : 'Invalidated (old epoch)'}`),
      `${stateGlyph(tokens, 'awaiting-authorization', profile)} ${fixture.gateLabel}          Awaiting authorization`,
    ];
    case 'V13': {
      const state = scenario.state;
      const glyph = stateGlyph(tokens, state, profile);
      return [`${title(state)}${sep}${scenario.detail}`];
    }
    case 'V14': return [
      `History / ${fixture.workflowName}`,
      ...fixture.revisions.map((entry) => `rev ${entry.revision}   ${entry.displayStatus.padEnd(12)} ${entry.target}`),
      `Selected revision: ${fixture.selectedRevision} · Read-only`,
    ];
    case 'V15': {
      if (scenario.id === 'no-active') return ['No active workflow.'];
      if (scenario.id === 'unavailable') return ['Workflow status unavailable'];
      const data = fixture.scenarioData.active;
      return [
        `Workflow ${title(data.workflowId)}${sep}rev ${data.revision}${sep}${data.status}`,
        `Stage: ${data.stage}`,
        `Target: ${data.target}`,
        `Progress: ${data.progress}`,
        `Task: ${data.taskId}`,
      ];
    }
    default: return [];
  }
}

export function styleRows(lines, fixture, scenario = {}, tokens = TOKENS) {
  const profile = scenario.profile ?? fixture.profile ?? 'unicode';
  const boxChars = new Set(['╭', '╮', '╰', '╯', '│', '─', '├', '┤', '┬', '┴']);
  const selectedPrefix = profile === 'ascii' ? '>' : '›';
  const stateEntries = Object.entries(tokens.status);
  const iconEntries = Object.entries(tokens.icons);
  return lines.map((text, row) => {
    const cells = Array.from({ length: text.length }, () => ({ tone: 'text', bold: false, role: 'body', prio: 0 }));
    const mark = (start, end, tone, bold, role, prio) => {
      for (let index = start; index < end && index < cells.length; index += 1) {
        if (cells[index].prio <= prio) cells[index] = { tone, bold, role, prio };
      }
    };
    const isUnicodeBoxLine = /^[╭╰├│]/u.test(text) && [...text].some((char) => boxChars.has(char));
    const isAsciiBoxLine = /^[+|][\-+|]*$/u.test(text) && text.length > 2;
    const isFrameLine = isUnicodeBoxLine || isAsciiBoxLine;
    if (row === 0 && !isFrameLine) mark(0, text.length, 'accent', false, 'header', 1);
    if (isFrameLine) {
      for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if ((isUnicodeBoxLine && boxChars.has(char)) || (isAsciiBoxLine && '+-|'.includes(char))) {
          mark(index, index + 1, 'border', false, 'frame', 2);
        }
      }
    }
    for (let index = 0; index < text.length; index += 1) {
      if (text[index] === selectedPrefix && (index === 0 || /[\s│]/u.test(text[index - 1]))) {
        mark(index, index + 1, 'accent', true, 'selected', 5);
      }
    }
    for (const [key, def] of iconEntries) {
      const glyph = profile === 'ascii' ? def.ascii : def.unicode;
      for (let index = text.indexOf(glyph); index >= 0; index = text.indexOf(glyph, index + 1)) {
        mark(index, index + glyph.length, 'accent', false, `icon:${key}`, 4);
      }
    }
    for (const [state, def] of stateEntries) {
      if (typeof def.inspector !== 'string' || def.inspector.length === 0) continue;
      for (let index = text.indexOf(def.inspector); index >= 0; index = text.indexOf(def.inspector, index + 1)) {
        mark(index, index + def.inspector.length, def.labelTone, def.bold === true, `label:${state}`, 3);
      }
    }
    const titleOf = (id) => id.split('-').map((part) => part.toUpperCase() === part ? part : part[0].toUpperCase() + part.slice(1)).join(' ');
    const stateHint = (fixture.stages ?? []).find((stage) => text.includes(titleOf(stage.id)))?.state
      ?? (fixture.journal?.status === 'awaiting-authorization' ? 'awaiting-authorization' : undefined);
    const glyphStates = new Map();
    for (const [state, def] of stateEntries) {
      for (const glyph of [def.unicode, def.ascii]) {
        if (typeof glyph !== 'string' || glyph.length === 0) continue;
        if (!glyphStates.has(glyph)) glyphStates.set(glyph, []);
        if (!glyphStates.get(glyph).includes(state)) glyphStates.get(glyph).push(state);
      }
    }
    for (let index = 0; index < text.length; index += 1) {
      const candidates = glyphStates.get(text[index]);
      if (candidates === undefined) continue;
      const before = index === 0 ? '' : text[index - 1];
      const after = index + 1 >= text.length ? '' : text[index + 1];
      if (!(before === '' || /[\s│›>─]/u.test(before))) continue;
      if (!(after === '' || /\s/u.test(after))) continue;
      if (text[index] === '?' && !(stateHint === 'unknown' || /^\s*[│\s]*\?/u.test(text) || text.includes('Unknown'))) continue;
      const states = candidates.map((state) => [state, tokens.status[state]]);
      const chosen = states.find(([state]) => state === stateHint)
        ?? states.find(([, entry]) => text.includes(entry.inspector))
        ?? states[0];
      mark(index, index + 1, chosen[1].glyphTone, chosen[1].bold === true, `glyph:${chosen[0]}`, 6);
    }
    const spans = [];
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index];
      const previous = spans.at(-1);
      if (previous !== undefined && previous.tone === cell.tone && previous.bold === cell.bold && previous.role === cell.role && previous.end === index) {
        previous.end = index + 1;
      } else {
        spans.push({ start: index, end: index + 1, tone: cell.tone, bold: cell.bold, role: cell.role });
      }
    }
    return { row, text, spans };
  });
}

function generate() {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const item of fixtures) {
    const fixture = {
      fixture: true,
      ...base,
      ...item,
      note: 'H1 frozen synthetic fixture. Snapshots are generated by scripts/v320-h1-fixtures.mjs reference render path; H7 implementation must match them.',
    };
    fixture.snapshots = fixture.scenarios.map((scenario) => ({
      scenario: scenario.id,
      file: `${fixture.id.toLowerCase()}-${scenario.id}.snap`,
      styleFile: `${fixture.id.toLowerCase()}-${scenario.id}.style.json`,
      width: scenario.width,
      height: scenario.height,
      profile: scenario.profile ?? fixture.profile,
      theme: fixture.theme,
      focus: fixture.focus,
      selection: fixture.selection,
      collapsed: fixture.collapsed,
      scroll: fixture.scroll,
      time: fixture.time,
    }));
    writeJson(`${fixture.id.toLowerCase()}.json`, fixture);
    for (const scenario of fixture.scenarios) {
      const snap = fixture.snapshots.find((entry) => entry.scenario === scenario.id);
      const lines = renderFixture(fixture, scenario, TOKENS);
      const text = `${lines.join('\n')}${lines.length > 0 ? '\n' : ''}`;
      writeFileSync(path.join(outDir, snap.file), text);
      writeJson(snap.styleFile, {
        fixture: true,
        fixtureId: fixture.id,
        scenario: scenario.id,
        width: snap.width,
        height: snap.height,
        profile: snap.profile,
        theme: snap.theme,
        focus: snap.focus,
        selection: snap.selection,
        collapsed: snap.collapsed,
        scroll: snap.scroll,
        time: snap.time,
        plainTextFile: snap.file,
        rows: styleRows(lines, fixture, scenario, TOKENS),
      });
    }
  }
  writeJson('tokens.json', TOKENS);
  console.log(`generated ${fixtures.length} fixtures in ${outDir}`);
}

export { TOKENS, fixtures, base };

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) generate();
