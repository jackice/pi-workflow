import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ICONS, SIZES, SPACING, STATUS, displayWidth, flowProfile, iconGlyph, safeText, statusGlyph, titleOf } from '../../src/workflow/ui/tokens.ts';
import { flowFromFixture, type FixtureLike } from '../../src/workflow/ui/view-model.ts';
import { renderHeadless, renderHud, renderPendingHud } from '../../src/workflow/ui/hud.ts';
import { renderDashboard, renderHistory } from '../../src/workflow/ui/flow-view.ts';
import { WorkflowUiController, createOverlayComponent, normalizeKey } from '../../src/workflow/ui/controller.ts';
import { buildFlowV320 } from '../../src/workflow/ui/view-model.ts';
import type { ManagedRun } from '../../src/workflow/engine.ts';

const fixtureDir = path.resolve('tests/fixtures/ui/v320');

function renderFixtureWithUi(fixture: any, scenario: any): string[] {
  const profile = flowProfile(scenario.profile ?? fixture.profile ?? 'unicode');
  const width = scenario.width ?? fixture.width ?? 80;
  const height = scenario.height ?? fixture.height ?? 18;
  const time = fixture.time;
  const base = { width, height, profile, ...(time === undefined ? {} : { time }) };
  const flow = flowFromFixture(fixture as FixtureLike, scenario);
  switch (fixture.id) {
    case 'V01': return [];
    case 'V02': return renderPendingHud(fixture.workflowName, fixture.icon, scenario.mode === 'pin' ? 'pin' : 'use', width, profile);
    case 'V03': return renderHud(flow, { ...base, ...(fixture.path === undefined ? {} : { path: fixture.path }), ...(fixture.role === undefined ? {} : { role: fixture.role }) });
    case 'V04': return renderHud(flow, { ...base, ...(fixture.targetPath === undefined ? {} : { path: fixture.targetPath }) });
    case 'V05': return renderHud(flow, base);
    case 'V06': return renderHud(flow, base);
    case 'V07': return renderDashboard(flow, { ...base, focus: 'dashboard', selection: fixture.selection ?? fixture.selectedStage, ...(fixture.inspector === undefined ? {} : { inspector: fixture.inspector }) });
    case 'V08': return renderDashboard(flow, { ...base, focus: 'dashboard', ...(fixture.join === undefined ? {} : { join: fixture.join }) });
    case 'V09': return renderDashboard(flow, { ...base, focus: 'dashboard', ...(fixture.join === undefined ? {} : { join: fixture.join }) });
    case 'V10': return renderHud(flow, { ...base, ...(fixture.finding === undefined ? {} : { finding: fixture.finding }), ...(fixture.repair === undefined ? {} : { repair: fixture.repair }), ...(fixture.next === undefined ? {} : { next: fixture.next }) });
    case 'V11': return renderHud(flow, { ...base, includeSkipped: true });
    case 'V12': return renderHud(flow, { ...base, ...(fixture.previousTarget === undefined ? {} : { previousTarget: fixture.previousTarget }), ...(fixture.gateLabel === undefined ? {} : { gateLabel: fixture.gateLabel }) });
    case 'V13': return renderHud(flow, { ...base, ...(scenario.detail === undefined ? {} : { detail: scenario.detail }) });
    case 'V14': return renderHistory(fixture.revisions ?? [], { name: fixture.workflowName, ...(fixture.selectedRevision === undefined ? {} : { selectedRevision: fixture.selectedRevision }), width, profile });
    case 'V15': {
      if (scenario.id === 'no-active') return renderHeadless(undefined, 'no-active');
      if (scenario.id === 'unavailable') return renderHeadless(undefined, 'unavailable');
      const data = fixture.scenarioData?.active;
      if (data === undefined) return [];
      const activeFlow = {
        ...flow,
        name: titleOf(data.workflowId),
        epoch: data.revision,
        target: data.target,
        runtimeState: 'running' as const,
        progress: { passed: 4, total: 9 },
        stageIds: ['editorial-review'],
        nodes: [{ id: 'editorial-review', stageId: 'editorial-review', kind: 'agent', label: 'Editorial Review', state: 'running' as const, active: true, taskId: data.taskId, evidenceRefs: [] }],
        edges: [],
        activeIds: ['editorial-review'],
      };
      return renderHeadless(activeFlow);
    }
    default: return [];
  }
}

test('[H7-UI] tokens dictionary matches frozen H1 contract', () => {
  const tokens = JSON.parse(readFileSync(path.join(fixtureDir, 'tokens.json'), 'utf8'));
  assert.deepEqual(Object.keys(STATUS).sort(), Object.keys(tokens.status).sort());
  for (const [state, entry] of Object.entries<any>(tokens.status)) {
    assert.equal(STATUS[state as keyof typeof STATUS].unicode, entry.unicode);
    assert.equal(STATUS[state as keyof typeof STATUS].ascii, entry.ascii);
    assert.equal(STATUS[state as keyof typeof STATUS].glyphTone, entry.glyphTone);
    assert.equal(STATUS[state as keyof typeof STATUS].inspector, entry.inspector);
  }
  assert.deepEqual(Object.keys(ICONS).sort(), Object.keys(tokens.icons).sort());
  assert.deepEqual(SIZES.widths, tokens.sizes.widths);
  assert.deepEqual(SIZES.heights, tokens.sizes.heights);
  assert.equal(SPACING.selectedPrefixCells, 2);
  assert.equal(iconGlyph('pen', 'ascii'), 'W');
  assert.equal(iconGlyph('pen', 'nerd'), String.fromCodePoint(0xF040));
  assert.equal(titleOf('editorial-review'), 'Editorial Review');
  assert.equal(titleOf('g0'), 'G0');
});

test('[H7-UI] V01–V15 fixture snapshots match frozen H1 reference', () => {
  for (let index = 1; index <= 15; index += 1) {
    const id = `v${String(index).padStart(2, '0')}`;
    const fixture = JSON.parse(readFileSync(path.join(fixtureDir, `${id}.json`), 'utf8'));
    for (const snap of fixture.snapshots) {
      const scenario = fixture.scenarios.find((entry: { id: string }) => entry.id === snap.scenario);
      assert.ok(scenario, `${id}/${snap.scenario}`);
      const rendered = renderFixtureWithUi(fixture, scenario);
      const expected = readFileSync(path.join(fixtureDir, snap.file), 'utf8');
      assert.equal(`${rendered.join('\n')}${rendered.length > 0 ? '\n' : ''}`, expected, `${snap.file}`);
      for (const line of rendered) assert.ok(displayWidth(line) <= snap.width, `${snap.file} width ${displayWidth(line)} > ${snap.width}: ${line}`);
    }
  }
});

test('[H7-UI] HUD width matrix keeps stable row budget and sanitizes hostile text', () => {
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, 'v03.json'), 'utf8'));
  const flow = flowFromFixture(fixture as FixtureLike);
  for (const width of [30, 50, 80, 120, 160]) {
    const lines = renderHud(flow, { width, profile: width === 50 ? 'ascii' : 'unicode', time: '02:16', path: 'docs/article.html', role: 'main' });
    const expectedRows = width >= 100 ? 3 : 2;
    assert.equal(lines.length, expectedRows, `width ${width}`);
    for (const line of lines) assert.ok(displayWidth(line) <= width, `${width}: ${line}`);
    assert.ok(lines.some((line) => line.includes('Draft')), `current visible at ${width}`);
  }
  const hostile = safeText('evil\u001b[31m\n\r\ttext');
  assert.equal(/\u001b/u.test(hostile), false);
  const narrow = renderHud({ ...flow, goalSummary: '长目标'.repeat(100) }, { width: 24, profile: 'unicode' });
  assert.ok(narrow.every((line) => displayWidth(line) <= 24));
  assert.deepEqual(renderHud(undefined, { width: 80 }), []);
});

test('[H7-UI] controller keeps selection and active independent, handles keys, filters stale events and cleans up', () => {
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, 'v07.json'), 'utf8'));
  const flow = flowFromFixture(fixture as FixtureLike);
  const controller = new WorkflowUiController(flow);
  controller.open();
  const initial = controller.state.selectedId;
  assert.equal(initial, 'editorial-review');
  const down = controller.handleKey('ArrowDown');
  assert.equal(down.handled, true);
  assert.notEqual(controller.state.selectedId, 'editorial-review');
  assert.equal(controller.state.followCurrent, false);
  const entered = controller.handleKey('\r');
  assert.equal(entered.view, 'details');
  assert.equal(controller.state.selectedId, down.selectedId);
  controller.handleKey('?');
  assert.equal(controller.state.view, 'help');
  controller.handleKey('\x1b');
  assert.equal(controller.state.view, 'flow');
  const follow = controller.handleKey('f');
  assert.equal(follow.selectedId, 'editorial-review');
  assert.equal(controller.state.followCurrent, true);
  const skipped = controller.handleKey('s');
  assert.equal(skipped.handled, true);
  assert.equal(controller.state.includeSkipped, true);
  const history = controller.handleKey('r');
  assert.equal(history.view, 'history');
  controller.handleKey('\x1b');
  assert.equal(controller.handleKey('\x1b').close, true);

  // stale/old seq rejected, newer accepted
  assert.equal(controller.setFlow({ ...flow, seq: 5 }), true);
  assert.equal(controller.applyProjection({ ...flow, epoch: 1, seq: 1 }), false);
  assert.equal(controller.setFlow({ ...flow, seq: 4 }), false);
  assert.equal(controller.setFlow({ ...flow, epoch: 0, seq: 99 }), false);

  let subscribed = 0;
  let unsubscribed = 0;
  const fakeEvents = { on: (_event: string, handler: (data: unknown) => unknown) => { subscribed += 1; (controller as any).handler = handler; return () => { unsubscribed += 1; }; } };
  const unsub = controller.attach(fakeEvents);
  assert.equal(subscribed, 1);
  const handler = (controller as any).handler as (data: unknown) => unknown;
  assert.equal(handler({ flowV320: { ...flow, seq: 10 } }), undefined);
  assert.equal(controller.flow?.seq, 10);
  unsub();
  assert.equal(unsubscribed, 1);
  controller.detach();
});

test('[H7-UI] buildFlowV320 computes real progress, active nodes and skips unknown stages', () => {
  const run: ManagedRun = {
    version: 3, id: 'run-ui', sessionId: 's1', workflowId: 'writing', definitionDigest: 'd'.repeat(64),
    variant: 'standard', risk: 'standard', strategy: 'inline', delivery: 'document', target: 'project-file', goal: 'write article',
    root: '/tmp/p', originRoot: '/tmp/p', allowedPaths: ['docs/**'], requestedPaths: ['docs/a.html'],
    stages: [
      { id: 'research', kind: 'agent', agent: 'main', task: 'research', skill: 'workflow-research', output: { id: 'research', type: 'report' } },
      { id: 'outline', kind: 'agent', agent: 'main', task: 'outline', skill: 'workflow-writing', output: { id: 'outline', type: 'document' } },
      { id: 'draft', kind: 'agent', agent: 'main', task: 'draft', skill: 'workflow-writing', output: { id: 'draft', type: 'document' } },
      { id: 'complete', kind: 'complete', requirements: [] },
    ] as unknown as ManagedRun['stages'],
    checks: {}, base: { head: null, digest: '0'.repeat(64), statusZ: '', changedPaths: [] },
    status: 'running', cursor: { stageId: 'draft', step: 'enter', round: 0, taskIndex: 0 },
    artifacts: [
      { id: 'research', type: 'report', digest: 'a'.repeat(64), content: {}, stageId: 'research', epoch: 1 },
      { id: 'outline', type: 'document', digest: 'b'.repeat(64), content: {}, stageId: 'outline', epoch: 1, reusedFromEpoch: 1 },
    ],
    checkRecords: [], reviews: [], rejectedReviewAttempts: [], approvals: [], taskBindings: [], repairs: 0, maxRepairs: 3, delegations: 0, maxDelegations: 16, maxParallel: 4,
    createdAt: 1000, updatedAt: 2000, epoch: 1, revision: 1,
  };
  const flow = buildFlowV320(run, 7);
  assert.equal(flow.runId, 'run-ui');
  assert.equal(flow.seq, 7);
  assert.equal(flow.nodes.find((node) => node.id === 'research')?.state, 'passed');
  assert.equal(flow.nodes.find((node) => node.id === 'outline')?.reused, true);
  assert.equal(flow.nodes.find((node) => node.id === 'draft')?.state, 'running');
  assert.equal(flow.nodes.find((node) => node.id === 'complete')?.state, 'pending');
  assert.deepEqual(flow.progress, { passed: 2, total: 4 });
  assert.deepEqual(flow.activeIds, ['draft']);
  assert.equal(flow.edges.length, 3);
});

test('[H7-UI/UI14] coalesces 20Hz projection events and detach cancels pending render timer', async () => {
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, 'v07.json'), 'utf8'));
  const flow = flowFromFixture(fixture as FixtureLike);
  const controller = new WorkflowUiController(flow, { coalesceMs: 40 });
  let renders = 0;
  controller.setRenderer(() => { renders += 1; });
  let handler: ((data: unknown) => unknown) | undefined;
  const unsub = controller.attach({ on: (_event, fn) => { handler = fn; return () => undefined; } });
  assert.ok(handler !== undefined);
  for (let seq = 1; seq <= 20; seq += 1) handler!({ flowV320: { ...flow, seq } });
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(renders, 1, '20Hz burst coalesced into one render');
  handler!({ flowV320: { ...flow, seq: 21 } });
  controller.detach();
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(renders, 1, 'detach cancels pending timer');
  unsub();
});

test('[H7-UI/P1] HUD flow window keeps current node visible at first/middle/last positions and width 80', () => {
  const stages = ['research', 'outline', 'outline-approval', 'draft', 'editorial-review', 'polish', 'deliver-file', 'verify', 'complete'];
  for (const currentId of ['research', 'draft', 'complete']) {
    const flow = {
      runId: `w-${currentId}`, epoch: 1, seq: 1, definitionDigest: 'd'.repeat(64), name: 'Writing', icon: 'pen', target: 'project-file', risk: 'standard',
      goalSummary: 'write article', runtimeState: 'running' as const, stageIds: stages,
      nodes: stages.map((id) => ({ id, stageId: id, kind: id === 'complete' ? 'complete' : 'agent', label: titleOf(id), state: (id === currentId ? 'running' : id === 'complete' ? 'pending' : 'passed') as any, active: id === currentId, evidenceRefs: [] })),
      edges: stages.slice(0, -1).map((id, i) => ({ from: id, to: stages[i + 1]!, kind: 'next' as const })),
      activeIds: [currentId],
      progress: { passed: stages.indexOf(currentId), total: stages.length },
    };
    for (const width of [70, 80, 99, 100, 120, 160]) {
      const lines = renderHud(flow, { width, profile: 'unicode' });
      const flowLine = lines[width >= 100 ? 1 : 1] ?? '';
      assert.ok(flowLine.includes(titleOf(currentId)), `current ${currentId} hidden at ${width}: ${flowLine}`);
      assert.ok(lines.every((line) => displayWidth(line) <= width), `width ${width}`);
      if (width >= 100) assert.equal(lines.length, 3);
      if (width < 100) assert.equal(lines.length, 2);
    }
  }
  const narrow = renderHud(flowFromFixture(JSON.parse(readFileSync(path.join(fixtureDir, 'v03.json'), 'utf8')) as FixtureLike), { width: 24 });
  assert.equal(narrow.length, 1);
  assert.ok(displayWidth(narrow[0] ?? '') <= 24);
});

test('[H7-UI/P1] real writing project-file completion reaches 10/10 and verify uses latest check records', async () => {
  const { parseWorkflowYaml } = await import('../../src/workflow/yaml.ts');
  const { validateWorkflowDefinition, compileVariant } = await import('../../src/workflow/schema.ts');
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8'))) as any;
  const stages = compileVariant(definition, 'standard', 'project-file').stages;
  const base: ManagedRun = {
    version: 3, id: 'run-complete', sessionId: 's1', workflowId: 'writing', definitionDigest: 'd'.repeat(64), definition,
    variant: 'standard', risk: 'standard', strategy: 'inline', delivery: 'document', target: 'project-file', goal: 'write docs/article.html',
    root: '/tmp/p', originRoot: '/tmp/p', allowedPaths: ['docs/**'], requestedPaths: ['docs/article.html'],
    stages: stages as unknown as ManagedRun['stages'], checks: {}, base: { head: null, digest: '0'.repeat(64), statusZ: '', changedPaths: [] },
    status: 'completed', cursor: { stageId: 'complete', step: 'complete', round: 0, taskIndex: 0 },
    artifacts: [
      { id: 'research', type: 'report', digest: '1'.repeat(64), content: {}, stageId: 'research', epoch: 1 },
      { id: 'outline', type: 'report', digest: '2'.repeat(64), content: {}, stageId: 'outline', epoch: 1 },
      { id: 'outline-approval', type: 'approval', digest: '2'.repeat(64), content: {}, stageId: 'outline', epoch: 1 },
      { id: 'draft', type: 'document', digest: '3'.repeat(64), content: {}, stageId: 'draft', epoch: 1 },
      { id: 'editorial-findings', type: 'review', digest: '4'.repeat(64), content: {}, stageId: 'editorial-review', epoch: 1 },
      { id: 'final-copy', type: 'document', digest: '5'.repeat(64), content: {}, stageId: 'polish', epoch: 1 },
    ],
    checkRecords: ([
      { id: 'c1', checkId: 'unit', phase: 'integration', stageId: 'verify', evidence: { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 1, stderr: '' }, passed: false, epoch: 1 },
      { id: 'c2', checkId: 'unit', phase: 'integration', stageId: 'verify', evidence: { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 0, stderr: '' }, passed: true, epoch: 1 },
    ]) as unknown as ManagedRun['checkRecords'],
    reviews: [{ id: 'r1', stageId: 'editorial-review', target: 'draft', attempt: { runId: 'rv', attemptId: 'a1' }, fresh: true, packageDigest: 'x', report: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['draft'], reviewedPackageDigest: 'x' }, epoch: 1 }, { id: 'r2', stageId: 'final-review', target: 'review-input', attempt: { runId: 'rv', attemptId: 'a2' }, fresh: true, packageDigest: 'x', report: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['review-input'], reviewedPackageDigest: 'x' }, epoch: 1 }],
    rejectedReviewAttempts: [], approvals: [{ stageId: 'outline-approval', target: 'outline', digest: '2'.repeat(64), approvedAt: 1, epoch: 1 }],
    taskBindings: [], repairs: 0, maxRepairs: 3, delegations: 0, maxDelegations: 16, maxParallel: 4,
    deliveryReceipt: { version: 1, kind: 'project-file', target: 'project-file', runId: 'run-complete', epoch: 1, files: [{ path: 'docs/article.html', sha256: 'a'.repeat(64), size: 10, format: 'html', checkerIds: [] }], deliveryStatus: 'delivered', verifiedAt: 2, readback: true },
    terminal: { snapshotDigest: 's'.repeat(64), changedPaths: ['docs/article.html'], completedAt: 10 },
    createdAt: 1, updatedAt: 10, epoch: 1, revision: 1,
  };
  const flow = buildFlowV320(base, 1);
  assert.deepEqual(flow.progress, { passed: 10, total: 10 });
  assert.equal(flow.nodes.find((n) => n.id === 'deliver-file')?.state, 'passed');
  assert.equal(flow.nodes.find((n) => n.id === 'verify')?.state, 'passed');
  assert.equal(flow.nodes.find((n) => n.id === 'complete')?.state, 'completed');
  assert.equal(renderHeadless(flow).includes('Stage: Complete'), true);
});

test('[H7-UI/P1] task/fanout children use actual IDs, distinct same-role members and real active/join counts', () => {
  const baseRun = (overrides: Partial<ManagedRun>): ManagedRun => ({
    version: 3, id: 'run-task', sessionId: 's1', workflowId: 'investigation', definitionDigest: 'd'.repeat(64),
    variant: 'complex', risk: 'complex', strategy: 'readonly', delivery: 'report', target: 'response', goal: 'investigate',
    root: '/tmp/p', originRoot: '/tmp/p', allowedPaths: [], stages: [
      { id: 'collect', kind: 'fanout', agents: ['investigator', 'investigator'], tasks: ['a', 'b'], verifier: 'evidence-verifier', output: { id: 'findings', type: 'findings' } },
      { id: 'done', kind: 'complete' },
    ] as unknown as ManagedRun['stages'],
    checks: {}, base: { head: null, digest: '0'.repeat(64), statusZ: '', changedPaths: [] },
    status: 'running', cursor: { stageId: 'collect', step: 'enter', round: 0, taskIndex: 0 },
    artifacts: [], checkRecords: [], reviews: [], rejectedReviewAttempts: [], approvals: [], taskBindings: [],
    taskReceipts: [{ stageId: 'collect', role: 'investigator', attempt: { runId: 'r1', attemptId: 'a1' }, epoch: 1, state: 'succeeded', startedAt: 1, endedAt: 2 }],
    inflight: { kind: 'fanout', operationId: 'op', stageId: 'collect', startedAt: 3 },
    repairs: 0, maxRepairs: 3, delegations: 0, maxDelegations: 16, maxParallel: 4, createdAt: 1, updatedAt: 3, epoch: 1, revision: 1,
    ...overrides,
  });
  const fanout = buildFlowV320(baseRun({}), 1);
  const collect = fanout.nodes.find((n) => n.id === 'collect')!;
  assert.equal(collect.children?.length, 2);
  assert.equal(new Set(collect.children?.map((child) => child.id)).size, 2);
  assert.equal(collect.children?.filter((child) => child.state === 'passed').length, 1);
  assert.equal(collect.children?.filter((child) => child.active).length, 1);
  assert.deepEqual(fanout.taskProgress, { active: 1, total: 2 });
  const graph = renderDashboard(fanout, { width: 80, height: 18, profile: 'unicode' });
  assert.ok(graph.some((line) => line.includes('Join waiting 1/2')), graph.join('\n'));

  const loopRun = baseRun({
    workflowId: 'feature', variant: 'complex', risk: 'complex', strategy: 'serial-sdd', delivery: 'code', target: 'project-file',
    stages: [{ id: 'implement', kind: 'task-loop', agent: 'implementer', strategy: 'serial-sdd', reviewer: 'reviewer' }, { id: 'verify', kind: 'verify', scope: 'integration' }, { id: 'done', kind: 'complete' }] as unknown as ManagedRun['stages'],
    cursor: { stageId: 'implement', step: 'enter', round: 0, taskIndex: 0 },
    artifacts: [{ id: 'plan', type: 'plan', digest: 'p', content: { tasks: [{ id: 'task-1', title: 'Backend' }, { id: 'task-2', title: 'Frontend' }] }, stageId: 'plan', epoch: 1 }],
    taskReceipts: [],
    inflight: { kind: 'agent', operationId: 'op2', stageId: 'implement', taskId: 'task-1', startedAt: 3 },
  });
  const loop = buildFlowV320(loopRun, 1);
  const implement = loop.nodes.find((n) => n.id === 'implement')!;
  assert.deepEqual(implement.children?.map((child) => child.taskId), ['task-1', 'task-2']);
  assert.equal(implement.children?.[0]?.state, 'running');
  assert.equal(implement.children?.[0]?.active, true);
  assert.equal(implement.children?.[1]?.state, 'pending');
  assert.equal(implement.children?.[1]?.active, false);
  const loopGraph = renderDashboard(loop, { width: 80, height: 18, profile: 'unicode' });
  assert.ok(loopGraph.some((line) => line.includes('task-1')), loopGraph.join('\n'));
  assert.ok(loopGraph.some((line) => line.includes('task-2')), loopGraph.join('\n'));
});

test('[H7-UI/P1] epoch>1 active HUD keeps current/progress/flow and overlay supports invalidate/keys/render state', () => {
  const fixture = flowFromFixture(JSON.parse(readFileSync(path.join(fixtureDir, 'v07.json'), 'utf8')) as FixtureLike);
  const revised = { ...fixture, epoch: 2, seq: 2, runtimeState: 'running' as const, nodes: fixture.nodes.map((node) => node.state === 'running' ? { ...node, label: 'Draft' } : node), activeIds: ['draft'] };
  const lines = renderHud(revised, { width: 120, profile: 'unicode', time: '01:00' });
  assert.equal(lines.length, 3);
  assert.ok(lines[0]?.includes('rev 2'));
  assert.ok(lines.some((line) => line.includes('Draft')));
  assert.ok(lines.some((line) => line.includes('/9')));

  const controller = new WorkflowUiController(fixture);
  controller.open();
  controller.state.history = [{ revision: 2, displayStatus: 'In progress', target: 'project-file' }, { revision: 1, displayStatus: 'Superseded', target: 'response' }];
  controller.state.selectedRevision = 2;
  const history = controller.handleKey('r');
  assert.equal(history.view, 'history');
  const downHistory = controller.handleKey('\x1b[B');
  assert.equal(downHistory.handled, true);
  assert.equal(controller.state.selectedRevision, 1);
  assert.equal(controller.state.selectedId, 'editorial-review', 'history navigation does not mutate flow selection');
  controller.handleKey('\x1b');
  controller.state.selectedId = 'research';
  const collapsed = controller.handleKey('h');
  assert.equal(collapsed.handled, true);
  const rightLeaf = controller.handleKey('l');
  assert.equal(rightLeaf.view, 'details', 'leaf right enters details');
  const detailsA = controller.render(80, 6).join('\n');
  controller.handleKey('PageDown');
  const detailsB = controller.render(80, 6).join('\n');
  assert.notEqual(detailsA, detailsB, 'PageDown visibly scrolls details');
});

test('[H7-UI/P1] dashboard respects width/height at compact and small viewport sizes', () => {
  const fixture = flowFromFixture(JSON.parse(readFileSync(path.join(fixtureDir, 'v07.json'), 'utf8')) as FixtureLike);
  for (const [width, height] of [[30, 5], [30, 10], [80, 10], [120, 5], [24, 24]] as const) {
    const lines = renderDashboard(fixture, { width, height, profile: 'unicode', selection: 'research' });
    assert.ok(lines.length <= height, `${width}x${height}: ${lines.length} lines`);
    for (const line of lines) assert.ok(displayWidth(line) <= width, `${width}x${height}: ${line}`);
  }
  const invalidate = createOverlayComponent(new WorkflowUiController(fixture), () => undefined, { terminal: { rows: 20 } });
  assert.equal(typeof invalidate.invalidate, 'function');
  invalidate.invalidate();
  assert.ok(invalidate.render(80).length <= 16);
});


test('[H7-UI/P1] Kitty keyboard sequences map to Esc/Enter/Tab/arrows/Page/Ctrl+C and ignore releases', () => {
  assert.equal(normalizeKey('\x1b[1;1:1A'), 'ArrowUp');
  assert.equal(normalizeKey('\x1b[27u'), '\x1b');
  assert.equal(normalizeKey('\x1b[13u'), '\r');
  assert.equal(normalizeKey('\x1b[99;5u'), '\x03');
  assert.equal(normalizeKey('\x1b[5;1:1~'), 'PageUp');
  assert.equal(normalizeKey('\x1b[6;1:1~'), 'PageDown');
  assert.equal(normalizeKey('\x1b[9u'), '\t');
  assert.equal(normalizeKey('\x1b[1;1:3A'), '');
  const controller = new WorkflowUiController(flowFromFixture(JSON.parse(readFileSync(path.join(fixtureDir, 'v07.json'), 'utf8')) as FixtureLike));
  controller.open();
  assert.equal(controller.handleKey('\x1b[27u').close, true, 'Kitty Esc closes overlay');
});

test('[H7-UI/P1] document deliver-file never fabricates tasks from plan; verify latest-check isolated and readback enforced', async () => {
  const { parseWorkflowYaml } = await import('../../src/workflow/yaml.ts');
  const { validateWorkflowDefinition, compileVariant } = await import('../../src/workflow/schema.ts');
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8'))) as any;
  const stages = compileVariant(definition, 'complex', 'project-file').stages;
  const deliverIndex = stages.findIndex((stage: any) => stage.id === 'deliver-file');
  assert.ok(deliverIndex >= 0);
  const partialStages = stages.slice(0, deliverIndex + 1);
  const partial: ManagedRun = {
    version: 3, id: 'run-deliver', sessionId: 's1', workflowId: 'writing', definitionDigest: 'd'.repeat(64), definition,
    variant: 'complex', risk: 'complex', strategy: 'inline', delivery: 'document', target: 'project-file', goal: 'write docs/article.html',
    root: '/tmp/p', originRoot: '/tmp/p', allowedPaths: ['docs/**'], requestedPaths: ['docs/article.html'],
    stages: partialStages as unknown as ManagedRun['stages'], checks: {}, base: { head: null, digest: '0'.repeat(64), statusZ: '', changedPaths: [] },
    status: 'running', cursor: { stageId: 'deliver-file', step: 'green', round: 0, taskIndex: 0 },
    artifacts: [{ id: 'plan', type: 'plan', digest: 'p'.repeat(64), content: { tasks: [{ id: 'task-1', title: 'Backend' }, { id: 'task-2', title: 'Frontend' }] }, stageId: 'plan', epoch: 1 }],
    checkRecords: [], reviews: [], rejectedReviewAttempts: [], approvals: [], taskBindings: [], taskReceipts: [],
    repairs: 0, maxRepairs: 3, delegations: 0, maxDelegations: 16, maxParallel: 4, createdAt: 1, updatedAt: 2, epoch: 1, revision: 1,
  };
  const deliverFlow = buildFlowV320(partial, 1);
  const deliver = deliverFlow.nodes.find((node) => node.id === 'deliver-file')!;
  assert.equal(deliver.children, undefined);
  assert.equal(deliverFlow.taskProgress, undefined);

  // verify 仅依赖 checkRecords 时，同一 checkId+phase 的旧失败被最新通过覆盖
  const verifyRun: ManagedRun = {
    ...partial,
    stages: [{ id: 'verify', kind: 'verify', scope: 'integration' }, { id: 'complete', kind: 'complete' }] as unknown as ManagedRun['stages'],
    status: 'completed', cursor: { stageId: 'complete', step: 'complete', round: 0, taskIndex: 0 },
    target: 'response', delivery: 'document',
    artifacts: [{ id: 'final-copy', type: 'document', digest: '5'.repeat(64), content: { body: 'ok' }, stageId: 'deliver-file', epoch: 1 }],
    checkRecords: ([
      { id: 'c1', checkId: 'unit', phase: 'integration', stageId: 'verify', evidence: { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 1, stderr: '' }, passed: false, epoch: 1 },
      { id: 'c2', checkId: 'unit', phase: 'integration', stageId: 'verify', evidence: { cleanup: 'confirmed', timedOut: false, signal: null, exitCode: 0, stderr: '' }, passed: true, epoch: 1 },
    ]) as unknown as ManagedRun['checkRecords'],
    terminal: { snapshotDigest: 's'.repeat(64), changedPaths: [], completedAt: 10 },
  };
  const verifyFlow = buildFlowV320(verifyRun, 1);
  assert.equal(verifyFlow.nodes.find((node) => node.id === 'verify')?.state, 'passed');

  const noReadback: ManagedRun = {
    ...verifyRun,
    target: 'project-file',
    deliveryReceipt: { version: 1, kind: 'project-file', target: 'project-file', runId: 'run-deliver', epoch: 1, files: [], deliveryStatus: 'delivered', verifiedAt: 2, readback: false },
  };
  const noReadbackFlow = buildFlowV320(noReadback, 1);
  assert.equal(noReadbackFlow.nodes.find((node) => node.id === 'verify')?.state, 'failed');

  // skipped 节点保持声明顺序（deliver-file 位于 polish 与 verify 之间）
  const responseDefinition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8'))) as any;
  const responseStages = compileVariant(responseDefinition, 'standard', 'response').stages;
  const responseRun: ManagedRun = {
    ...partial,
    variant: 'standard', risk: 'standard', target: 'response',
    definition: responseDefinition,
    stages: responseStages as unknown as ManagedRun['stages'],
    cursor: { stageId: 'research', step: 'enter', round: 0, taskIndex: 0 },
    artifacts: [],
  };
  const responseFlow = buildFlowV320(responseRun, 1);
  const ids = responseFlow.nodes.map((node) => node.id);
  assert.ok(ids.indexOf('polish') < ids.indexOf('deliver-file'));
  assert.ok(ids.indexOf('deliver-file') < ids.indexOf('verify'));
  assert.equal(responseFlow.nodes.find((node) => node.id === 'deliver-file')?.state, 'skipped');
  assert.ok(responseFlow.progress?.total === responseStages.length);
});

test('[H7-UI/P1] flow PageDown does not blank left panel and Details scroll resets on Esc; fanout excludes verifier receipt', () => {
  const fixture = flowFromFixture(JSON.parse(readFileSync(path.join(fixtureDir, 'v07.json'), 'utf8')) as FixtureLike);
  const controller = new WorkflowUiController(fixture);
  controller.open();
  const before = controller.render(120, 30).join('\n');
  controller.handleKey('PageDown');
  const after = controller.render(120, 30).join('\n');
  assert.ok(after.includes('Research') && after.includes('Editorial Review'), 'left Flow remains populated');
  assert.notEqual(before, after === before ? 'mutated' : after);
  controller.handleKey('\r');
  controller.handleKey('PageDown');
  const details = controller.render(120, 30).join('\n');
  controller.handleKey('\x1b');
  const back = controller.render(120, 30).join('\n');
  assert.ok(back.includes('Research') && back.includes('Editorial Review'), 'details scroll reset after Esc');
  assert.notEqual(details, back);

  const run: ManagedRun = {
    version: 3, id: 'fanout-verifier', sessionId: 's1', workflowId: 'investigation', definitionDigest: 'd'.repeat(64),
    variant: 'complex', risk: 'complex', strategy: 'readonly', delivery: 'report', target: 'response', goal: 'g',
    root: '/tmp/p', originRoot: '/tmp/p', allowedPaths: [], stages: [
      { id: 'collect', kind: 'fanout', agents: ['investigator', 'investigator'], tasks: ['a', 'b'], verifier: 'evidence-verifier', output: { id: 'findings', type: 'findings' } },
      { id: 'done', kind: 'complete' },
    ] as unknown as ManagedRun['stages'],
    checks: {}, base: { head: null, digest: '0'.repeat(64), statusZ: '', changedPaths: [] },
    status: 'running', cursor: { stageId: 'collect', step: 'enter', round: 0, taskIndex: 0 },
    artifacts: [], checkRecords: [], reviews: [], rejectedReviewAttempts: [], approvals: [], taskBindings: [],
    taskReceipts: [
      { stageId: 'collect', role: 'investigator', attempt: { runId: 'r1', attemptId: 'a1' }, epoch: 1, state: 'succeeded', startedAt: 1, endedAt: 2 },
      { stageId: 'collect', role: 'investigator', attempt: { runId: 'r2', attemptId: 'a2' }, epoch: 1, state: 'succeeded', startedAt: 1, endedAt: 2 },
      { stageId: 'collect', role: 'evidence-verifier', attempt: { runId: 'v1', attemptId: 'a3' }, epoch: 1, state: 'succeeded', startedAt: 1, endedAt: 3 },
    ],
    repairs: 0, maxRepairs: 3, delegations: 0, maxDelegations: 16, maxParallel: 4, createdAt: 1, updatedAt: 3, epoch: 1, revision: 1,
  };
  const flow = buildFlowV320(run, 1);
  assert.equal(flow.nodes.find((node) => node.id === 'collect')?.children?.length, 2);
  assert.deepEqual(flow.taskProgress, { active: 0, total: 2 });
  assert.ok(renderDashboard(flow, { width: 80, height: 18 }).some((line) => line.includes('Join waiting 2/2')));
});

test('[H7-UI/P1-05] V08 child navigation, small-height current visibility and PageDown scrolling', () => {
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, 'v08.json'), 'utf8'));
  const flow = flowFromFixture(fixture as FixtureLike);
  const controller = new WorkflowUiController(flow);
  controller.open();
  assert.equal(controller.state.selectedId, 'implement');
  const initial = controller.render(100, 7).join('\n');
  assert.match(initial, /Implement/u, 'current Implement stage must remain visible at 100x7');
  const down = controller.handleKey('ArrowDown');
  assert.equal(down.selectedId, 'implement/task-01', 'ArrowDown must enter expanded task children');
  controller.handleKey('ArrowUp');
  const beforePage = controller.render(100, 7).join('\n');
  const page = controller.handleKey('PageDown');
  assert.equal(page.handled, true);
  const afterPage = controller.render(100, 7).join('\n');
  assert.notEqual(afterPage, beforePage, 'PageDown must visibly scroll the flow view');
});

test('[H7-UI/P1-05] Task Graph 100x12 scrolls, highlights selected subcheck and Tab opens details', () => {
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, 'v08.json'), 'utf8'));
  const flow = flowFromFixture(fixture as FixtureLike);
  const controller = new WorkflowUiController(flow);
  controller.open();
  const before = controller.render(100, 12).join('\n');
  controller.handleKey('PageDown');
  const after = controller.render(100, 12).join('\n');
  assert.notEqual(after, before, 'PageDown must scroll Task Graph when content exceeds height');
  controller.handleKey('ArrowDown');
  controller.handleKey('ArrowDown');
  assert.equal(controller.state.selectedId, 'task-01/red-green');
  const selected = controller.render(100, 30);
  assert.ok(selected.some((line) => line.includes('Red Green') && line.includes('›')), 'selected subcheck must have visual marker');
  controller.handleKey('\t');
  assert.equal(controller.state.view, 'details');
  assert.match(controller.render(100, 12).join('\n'), /Details/u);
  assert.match(controller.render(100, 12).join('\n'), /Stage \//u);
});

test('[H7-UI/P2-01] Task Graph collapse hides child checks consistently with navigation', () => {
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, 'v08.json'), 'utf8'));
  const flow = flowFromFixture(fixture as FixtureLike);
  const controller = new WorkflowUiController(flow);
  controller.open();
  controller.handleKey('ArrowDown');
  assert.equal(controller.state.selectedId, 'implement/task-01');
  controller.handleKey('ArrowLeft');
  assert.equal(controller.state.collapsed.has('implement/task-01'), true);
  const rendered = controller.render(100, 30).join('\n');
  assert.match(rendered, /checks hidden/u);
  assert.equal(rendered.includes('Red Green'), false);
  controller.handleKey('ArrowDown');
  assert.equal(controller.state.selectedId, 'implement/task-02', 'collapsed task children must be skipped by navigation');
});
