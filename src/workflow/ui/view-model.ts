import type { ManagedRun } from '../engine.ts';
import { ICONS, STATUS, displayWidth, flowProfile, safeText, statusGlyph, titleOf, truncateTo, type FlowNodeState, type IconProfile, type WorkflowIconKey } from './tokens.ts';

export type { FlowNodeState } from './tokens.ts';

export interface FlowNodeReason {
  readonly code: string;
  readonly summary: string;
  readonly source?: string;
}

export interface FlowNodeView {
  readonly id: string;
  readonly stageId: string;
  readonly kind: string;
  readonly label: string;
  readonly state: FlowNodeState;
  readonly active: boolean;
  readonly agent?: string;
  readonly model?: string;
  readonly taskId?: string;
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly evidenceRefs: readonly string[];
  readonly reason?: FlowNodeReason;
  readonly reused?: boolean;
  readonly children?: readonly FlowNodeView[];
}

export interface FlowEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: 'next' | 'branch' | 'join';
}

export interface FlowGate {
  readonly kind: 'g0' | 'approval' | 'review' | 'verify' | 'delivery';
  readonly stageId?: string;
  readonly receiptStatus: 'pending' | 'valid' | 'invalid' | 'unknown';
  readonly artifactDigest?: string;
  readonly reason?: string;
}

export interface FlowV320 {
  readonly runId: string;
  readonly epoch: number;
  readonly seq: number;
  readonly definitionDigest: string;
  readonly name: string;
  readonly icon: string;
  readonly target?: string;
  readonly risk: string;
  readonly goalSummary: string;
  readonly scopeSummary?: string | undefined;
  readonly runtimeState: FlowNodeState;
  readonly stageIds: readonly string[];
  readonly nodes: readonly FlowNodeView[];
  readonly edges: readonly FlowEdge[];
  readonly activeIds: readonly string[];
  readonly progress?: { readonly passed: number; readonly total: number };
  readonly taskProgress?: { readonly active: number; readonly total: number };
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly currentGate?: FlowGate;
}

export interface HudOptions {
  readonly width?: number;
  readonly height?: number;
  readonly profile?: IconProfile;
  readonly iconProfile?: string;
  readonly time?: string;
  readonly now?: number;
  readonly role?: string;
  readonly path?: string;
  readonly pending?: { readonly mode: 'use' | 'pin'; readonly workflowName: string; readonly icon?: string };
  readonly headless?: boolean;
  readonly includeSkipped?: boolean;
  readonly previousTarget?: string;
  readonly gateLabel?: string;
  readonly detail?: string;
  readonly repair?: { readonly round: number; readonly max: number };
  readonly finding?: string;
  readonly next?: string;
  readonly join?: { readonly waiting: number; readonly total: number };
}

export interface HistoryEntry {
  readonly revision: number;
  readonly displayStatus: string;
  readonly target: string;
}

export interface DashboardOptions extends HudOptions {
  readonly theme?: import('@jackice/pi-ui').UiTheme;
  readonly selection?: string;
  readonly focus?: 'flow' | 'details' | 'history' | 'help' | 'dashboard';
  readonly focusPane?: 'flow' | 'details';
  readonly scrollOffset?: number;
  readonly collapsed?: ReadonlySet<string>;
  readonly includeSkipped?: boolean;
  readonly inspector?: {
    readonly stageId?: string;
    readonly status?: string;
    readonly executor?: string;
    readonly model?: string;
    readonly taskId?: string;
    readonly inputs?: string;
    readonly gate?: string;
    readonly evidence?: string;
    readonly sources?: number | string;
    readonly output?: string;
    readonly next?: string;
  };
  readonly history?: readonly HistoryEntry[];
  readonly selectedRevision?: number;
}

export function formatElapsed(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (value: number): string => String(value).padStart(2, '0');
  return hours > 0 ? `${two(hours)}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
}

export function runtimeStateOf(status: string, hasG0: boolean): FlowNodeState {
  switch (status) {
    case 'ready': return hasG0 ? 'waiting' : 'awaiting-authorization';
    case 'running': return 'running';
    case 'repairing': return 'repairing';
    case 'blocked': return 'blocked';
    case 'finalizing': return 'finalizing';
    case 'completed': return 'completed';
    case 'cancelled': return 'cancelled';
    default: return 'unknown';
  }
}

function currentEpoch(run: ManagedRun): number {
  return run.epoch ?? 1;
}

function currentArtifacts(run: ManagedRun, epoch: number): Map<string, { digest: string; stageId: string; reused: boolean }> {
  const map = new Map<string, { digest: string; stageId: string; reused: boolean }>();
  for (const artifact of run.artifacts) {
    if ((artifact.epoch ?? 1) !== epoch) continue;
    map.set(artifact.id, { digest: artifact.digest, stageId: artifact.stageId, reused: artifact.reusedFromEpoch !== undefined });
  }
  return map;
}

function stageOutputId(stage: { readonly kind: string; readonly output?: { readonly id: string } }): string | undefined {
  return stage.kind === 'agent' || stage.kind === 'review' || stage.kind === 'fanout' ? stage.output?.id : undefined;
}

function nodeStateForStage(run: ManagedRun, stage: ManagedRun['stages'][number], index: number, cursorIndex: number, epoch: number, artifacts: Map<string, { digest: string; stageId: string; reused: boolean }>): { state: FlowNodeState; reused: boolean; evidenceRefs: string[]; reason?: FlowNodeReason } {
  const approvals = run.approvals.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? 1) === epoch);
  const reviews = run.reviews.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? 1) === epoch);
  const checks = run.checkRecords.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? 1) === epoch);
  const outputId = stageOutputId(stage);
  const artifact = outputId === undefined ? undefined : artifacts.get(outputId);
  const evidenceRefs: string[] = [];
  if (artifact !== undefined) evidenceRefs.push(outputId as string);
  for (const review of reviews) evidenceRefs.push(`review:${review.id}`);
  for (const check of checks) evidenceRefs.push(`check:${check.checkId}:${check.phase}`);
  if (approvals.length > 0) evidenceRefs.push(`approval:${stage.id}`);

  if (stage.id === run.cursor.stageId) {
    if (run.status === 'blocked') {
      return { state: 'blocked', reused: false, evidenceRefs, ...(run.blockReason === undefined ? {} : { reason: { code: run.blockReason, summary: safeText(run.blockReason) } }) };
    }
    if (run.status === 'repairing') return { state: 'repairing', reused: false, evidenceRefs };
    if (run.status === 'finalizing') return { state: stage.kind === 'complete' ? 'finalizing' : 'finalizing', reused: false, evidenceRefs };
    if (run.status === 'cancelled') return { state: 'cancelled', reused: false, evidenceRefs };
    if (run.status === 'completed') return { state: stage.kind === 'complete' ? (run.terminal !== undefined ? 'completed' : 'finalizing') : (artifact !== undefined ? 'passed' : 'unknown'), reused: artifact?.reused === true, evidenceRefs };
    if (stage.kind === 'approval') {
      if (approvals.some((entry) => entry.stageId === stage.id)) return { state: 'passed', reused: false, evidenceRefs };
      return { state: 'awaiting-approval', reused: false, evidenceRefs, reason: { code: 'APPROVAL_REQUIRED', summary: `Awaiting approval: ${titleOf(stage.id)}` } };
    }
    if (artifact !== undefined && run.cursor.step === 'enter' && stage.kind === 'agent') {
      // 已提交产物但 cursor 尚未推进：不按位置推断 passed。
      return { state: 'waiting', reused: artifact.reused, evidenceRefs };
    }
    if (stage.kind === 'verify') {
      if (run.delivery === 'document' && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch) {
        if (run.deliveryReceipt.deliveryStatus === 'failed') return { state: 'failed', reused: false, evidenceRefs, reason: { code: run.deliveryReceipt.deliveryReason ?? 'DELIVERY_FAILED', summary: run.deliveryReceipt.deliveryReason ?? 'delivery failed' } };
        if (run.deliveryReceipt.kind === 'project-file') return run.deliveryReceipt.readback ? { state: 'passed', reused: false, evidenceRefs } : { state: 'failed', reused: false, evidenceRefs, reason: { code: 'DELIVERY_READBACK_REQUIRED', summary: 'delivery readback required' } };
        if (run.deliveryReceipt.deliveryStatus === 'delivered') return { state: 'passed', reused: false, evidenceRefs };
      }
      const latest = latestCheckStates(checks);
      if (latest.latest.length > 0) return { state: latest.allPassed ? 'passed' : 'failed', reused: false, evidenceRefs, ...(latest.allPassed ? {} : { reason: { code: 'CHECK_FAILED', summary: 'verification failed' } }) };
    }
    return { state: 'running', reused: artifact?.reused === true, evidenceRefs };
  }

  if (index > cursorIndex) {
    if (run.status === 'cancelled') return { state: 'pending', reused: false, evidenceRefs };
    return { state: 'pending', reused: false, evidenceRefs };
  }

  if (index < cursorIndex) {
    if (stage.kind === 'approval') {
      return approvals.length > 0 ? { state: 'passed', reused: false, evidenceRefs } : { state: 'unknown', reused: false, evidenceRefs };
    }
    if (stage.kind === 'review') {
      const latest = reviews.at(-1);
      if (latest === undefined) return { state: 'unknown', reused: false, evidenceRefs };
      if (!latest.fresh) return { state: 'invalidated', reused: false, evidenceRefs };
      return latest.report.verdict === 'pass'
        ? { state: 'passed', reused: false, evidenceRefs }
        : { state: 'failed', reused: false, evidenceRefs, reason: { code: latest.report.findings[0]?.id ?? 'REVIEW_FAILED', summary: latest.report.findings[0]?.message ?? 'review failed' } };
    }
    if (stage.kind === 'verify') {
      if (run.delivery === 'document' && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch) {
        if (run.deliveryReceipt.deliveryStatus === 'failed') return { state: 'failed', reused: false, evidenceRefs, reason: { code: run.deliveryReceipt.deliveryReason ?? 'DELIVERY_FAILED', summary: run.deliveryReceipt.deliveryReason ?? 'delivery failed' } };
        if (run.deliveryReceipt.kind === 'project-file') return run.deliveryReceipt.readback ? { state: 'passed', reused: false, evidenceRefs } : { state: 'failed', reused: false, evidenceRefs, reason: { code: 'DELIVERY_READBACK_REQUIRED', summary: 'delivery readback required' } };
        if (run.deliveryReceipt.deliveryStatus === 'delivered') return { state: 'passed', reused: false, evidenceRefs };
      }
      const latest = latestCheckStates(checks);
      if (latest.latest.length === 0) return { state: 'unknown', reused: false, evidenceRefs };
      return latest.allPassed
        ? { state: 'passed', reused: false, evidenceRefs }
        : { state: 'failed', reused: false, evidenceRefs, reason: { code: 'CHECK_FAILED', summary: 'verification failed' } };
    }
    if (stage.kind === 'task-loop') {
      if (run.delivery === 'document' && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch && run.deliveryReceipt.kind !== 'response' && run.deliveryReceipt.deliveryStatus !== 'failed') {
        if (run.deliveryReceipt.kind === 'project-file' && !run.deliveryReceipt.readback) return { state: 'failed', reused: false, evidenceRefs, reason: { code: 'DELIVERY_READBACK_REQUIRED', summary: 'delivery readback required' } };
        return { state: 'passed', reused: false, evidenceRefs };
      }
      const receipts = (run.taskReceipts ?? []).filter((entry) => entry.stageId === stage.id && entry.epoch === epoch);
      const bindings = run.taskBindings.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? epoch) === epoch);
      if (receipts.length > 0 || bindings.length > 0) {
        return { state: run.taskFailure === undefined ? 'passed' : 'failed', reused: false, evidenceRefs };
      }
      return { state: 'unknown', reused: false, evidenceRefs };
    }
    if (artifact !== undefined) {
      return { state: 'passed', reused: artifact.reused, evidenceRefs };
    }
    // complete 仅在 seal 后 passed；已过 cursor 的 unknown 不伪造通过。
    return { state: 'unknown', reused: false, evidenceRefs };
  }

  return { state: 'unknown', reused: false, evidenceRefs };
}

function latestCheckStates(checks: readonly { readonly checkId: string; readonly phase: string; readonly passed: boolean }[]): { allPassed: boolean; latest: readonly { readonly checkId: string; readonly phase: string; readonly passed: boolean }[] } {
  const map = new Map<string, { readonly checkId: string; readonly phase: string; readonly passed: boolean }>();
  for (const check of checks) map.set(`${check.checkId}:${check.phase}`, check);
  const latest = [...map.values()];
  return { allPassed: latest.length > 0 && latest.every((entry) => entry.passed), latest };
}

function taskChildren(run: ManagedRun, stage: ManagedRun['stages'][number], stageIndex: number, cursorIndex: number, epoch: number): FlowNodeView[] {
  const stageActive = stageIndex === cursorIndex && run.status !== 'completed' && run.status !== 'cancelled';
  const activeStageId = run.cursor.stageId;
  if (stage.kind === 'fanout') {
    const receipts = (run.taskReceipts ?? []).filter((entry) => entry.stageId === stage.id && entry.epoch === epoch && entry.role !== stage.verifier);
    const children: FlowNodeView[] = receipts.map((receipt, index): FlowNodeView => {
      const childId = `${stage.id}/${receipt.taskId ?? `${receipt.role}#${index + 1}`}`;
      const passed = receipt.state === 'succeeded';
      const active = stageActive && activeStageId === stage.id && !passed;
      return {
        id: childId,
        stageId: stage.id,
        kind: 'task',
        label: receipt.role,
        state: passed ? 'passed' as const : active ? 'running' as const : 'failed' as const,
        active,
        agent: receipt.role,
        ...(receipt.taskId === undefined ? {} : { taskId: receipt.taskId }),
        startedAt: receipt.startedAt,
        endedAt: receipt.endedAt,
        evidenceRefs: [`task:${receipt.attempt.runId}:${receipt.attempt.attemptId}`],
      };
    });
    if (stageActive) {
      for (let index = children.length; index < stage.agents.length; index += 1) {
        const agent = stage.agents[index]!;
        children.push({
          id: `${stage.id}/${agent}#${index + 1}`,
          stageId: stage.id,
          kind: 'task',
          label: agent,
          state: 'waiting',
          active: true,
          agent,
          evidenceRefs: [],
        });
      }
    }
    return children;
  }
  // document 的 deliver-file 由主 Agent 直接交付，不按 plan 任务循环派发，不得伪造任务。
  if (run.delivery === 'document') return [];
  // task-loop：优先真实 plan/taskBindings/receipts；保留 plan 中尚未启动的真实 task ID 为 pending。
  const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === 'plan' && (entry.epoch ?? 1) === epoch);
  const planTasks: Array<{ id: string; title?: string }> = [];
  if (planArtifact !== undefined && planArtifact.content !== null && typeof planArtifact.content === 'object' && !Array.isArray(planArtifact.content)) {
    const rawTasks = (planArtifact.content as Record<string, unknown>).tasks;
    if (Array.isArray(rawTasks)) {
      for (const item of rawTasks) {
        if (item !== null && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string') {
          const record = item as Record<string, unknown>;
          planTasks.push({ id: record.id as string, ...(typeof record.title === 'string' ? { title: record.title } : {}) });
        }
      }
    }
  }
  const receiptGroups = new Map<string, ManagedRun['taskReceipts'] extends readonly (infer T)[] | undefined ? T[] : never>();
  for (const receipt of (run.taskReceipts ?? []).filter((entry) => entry.stageId === stage.id && entry.epoch === epoch)) {
    const key = receipt.taskId ?? `${receipt.role}:${receipt.attempt.runId}`;
    const list = receiptGroups.get(key) ?? [];
    list.push(receipt);
    receiptGroups.set(key, list);
  }
  const bindingIds = run.taskBindings.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? epoch) === epoch).map((entry) => entry.taskId);
  const ids: Array<{ id: string; title?: string }> = [];
  const seen = new Set<string>();
  for (const task of planTasks) { if (!seen.has(task.id)) { seen.add(task.id); ids.push(task); } }
  for (const id of bindingIds) { if (!seen.has(id)) { seen.add(id); ids.push({ id }); } }
  for (const [key] of receiptGroups) {
    const id = key.includes(':') ? key.split(':')[0]! : key;
    if (!seen.has(id)) { seen.add(id); ids.push({ id }); }
  }
  return ids.map((task, index) => {
    const receipts = [...(receiptGroups.get(task.id) ?? []), ...(receiptGroups.get(`${task.id}:`) ?? [])].sort((a, b) => a.endedAt - b.endedAt);
    const latest = receipts.at(-1);
    const failed = run.taskFailure !== undefined && run.taskFailure.taskIndex === index && (stageActive || stageIndex <= cursorIndex);
    const passed = latest?.state === 'succeeded' && !failed && (run.cursor.taskIndex > index || stageIndex < cursorIndex);
    const hasExecution = run.inflight?.taskId === task.id
      || (run.inflight !== undefined && run.inflight.stageId === stage.id && run.inflight.taskId === undefined && run.cursor.taskIndex === index)
      || (receipts.length > 0 && run.cursor.taskIndex === index)
      || (run.taskBindings.some((binding) => binding.stageId === stage.id && binding.taskId === task.id) && run.cursor.taskIndex === index);
    const active = stageActive && !passed && !failed && hasExecution;
    const state: FlowNodeState = failed ? 'failed' : passed ? 'passed' : active ? 'running' : stageActive ? (receipts.length > 0 ? 'waiting' : 'pending') : 'pending';
    const children: FlowNodeView[] = receipts.map((receipt) => ({
      id: `${stage.id}/${task.id}/${receipt.phase ?? receipt.role}`,
      stageId: stage.id,
      kind: 'task-phase',
      label: receipt.phase === undefined ? receipt.role : titleOf(receipt.phase),
      state: receipt.state === 'succeeded' ? 'passed' : 'unknown',
      active: false,
      taskId: task.id,
      startedAt: receipt.startedAt,
      endedAt: receipt.endedAt,
      evidenceRefs: [`task:${receipt.attempt.runId}:${receipt.attempt.attemptId}`],
    }));
    return {
      id: `${stage.id}/${task.id}`,
      stageId: stage.id,
      kind: 'task',
      label: task.title ?? task.id,
      state,
      active,
      ...(latest?.role !== undefined ? { agent: latest.role } : 'agent' in stage && stage.agent !== undefined ? { agent: stage.agent } : {}),
      taskId: task.id,
      ...(latest === undefined ? {} : { startedAt: latest.startedAt, endedAt: latest.endedAt }),
      evidenceRefs: receipts.map((receipt) => `task:${receipt.attempt.runId}:${receipt.attempt.attemptId}`),
      ...(children.length === 0 ? {} : { children }),
      ...(failed && run.taskFailure !== undefined ? { reason: { code: run.taskFailure.reason, summary: run.taskFailure.reason } } : {}),
    };
  });
}

export function buildFlowV320(run: ManagedRun, seq = 0): FlowV320 {
  const epoch = currentEpoch(run);
  const artifacts = currentArtifacts(run, epoch);
  const cursorIndex = Math.max(0, run.stages.findIndex((stage) => stage.id === run.cursor.stageId));
  const nodes: FlowNodeView[] = run.stages.map((stage, index) => {
    const state = nodeStateForStage(run, stage, index, cursorIndex, epoch, artifacts);
    const children = stage.kind === 'task-loop' || stage.kind === 'fanout' ? taskChildren(run, stage, index, cursorIndex, epoch) : undefined;
    const active = stage.id === run.cursor.stageId && run.status !== 'completed' && run.status !== 'cancelled';
    return {
      id: stage.id,
      stageId: stage.id,
      kind: stage.kind,
      label: titleOf(stage.id),
      state: state.state,
      active,
      ...('agent' in stage && stage.agent !== undefined ? { agent: stage.agent } : {}),
      ...(active && run.inflight?.taskId !== undefined ? { taskId: run.inflight.taskId } : {}),
      ...(active ? { startedAt: run.inflight?.startedAt ?? run.createdAt } : {}),
      evidenceRefs: state.evidenceRefs,
      ...(state.reason === undefined ? {} : { reason: state.reason }),
      ...(state.reused ? { reused: true } : {}),
      ...(children === undefined || children.length === 0 ? {} : { children }),
    };
  });
  // 真实 response/条件分支被编译过滤掉的声明式 stage 按声明顺序合并为 skipped，不进入有效进度。
  const variantStages = run.definition?.variants[run.risk]?.stages ?? [];
  const baseNodeMap = new Map(nodes.map((node) => [node.id, node]));
  const orderedNodes: FlowNodeView[] = [];
  const consumed = new Set<string>();
  for (const declared of variantStages) {
    const existing = baseNodeMap.get(declared.id);
    if (existing !== undefined) { orderedNodes.push(existing); consumed.add(declared.id); continue; }
    if (declared.kind === 'complete') continue;
    orderedNodes.push({
      id: declared.id,
      stageId: declared.id,
      kind: declared.kind,
      label: titleOf(declared.id),
      state: 'skipped',
      active: false,
      evidenceRefs: [],
      reason: { code: 'SKIPPED_CONDITION', summary: `${run.target} target` },
    });
  }
  for (const node of nodes) if (!consumed.has(node.id) && node.id !== 'complete') orderedNodes.push(node);
  if (!orderedNodes.some((node) => node.id === 'complete')) {
    const complete = baseNodeMap.get('complete');
    if (complete !== undefined) orderedNodes.push(complete);
  }
  nodes.splice(0, nodes.length, ...orderedNodes);
  const effectiveNodes = nodes.filter((node) => node.state !== 'skipped');
  const completedSealed = run.status === 'completed' && run.terminal !== undefined;
  const passedCount = effectiveNodes.filter((node) => node.state === 'passed' || (node.state === 'completed' && completedSealed)).length;
  const activeIds = [
    ...nodes.filter((node) => node.active).map((node) => node.id),
    ...nodes.flatMap((node) => (node.children ?? []).filter((child) => child.active).map((child) => child.id)),
  ];
  const currentStage = run.stages[cursorIndex];
  const stageReviews = currentStage === undefined ? [] : run.reviews.filter((entry) => entry.stageId === currentStage.id && (entry.epoch ?? 1) === epoch);
  const rejection = stageReviews.flatMap((entry) => entry.report.findings).find((finding) => finding.severity === 'high' || finding.severity === 'critical');
  let currentGate: FlowGate | undefined;
  if (run.g0Receipt === undefined) {
    currentGate = { kind: 'g0', receiptStatus: 'pending', reason: 'Awaiting authorization' };
  } else if (currentStage?.kind === 'approval') {
    const approval = run.approvals.find((entry) => entry.stageId === currentStage.id && (entry.epoch ?? 1) === epoch);
    currentGate = { kind: 'approval', stageId: currentStage.id, receiptStatus: approval === undefined ? 'pending' : 'valid', ...(approval === undefined ? {} : { artifactDigest: approval.digest }) };
  } else if (currentStage?.kind === 'review') {
    currentGate = { kind: 'review', stageId: currentStage.id, receiptStatus: reviewsPending(run, currentStage.id, epoch, rejection === undefined) };
  } else if (currentStage?.kind === 'verify') {
    const verifyChecks = latestCheckStates(run.checkRecords.filter((entry) => entry.stageId === currentStage.id && (entry.epoch ?? 1) === epoch));
    const receipt = run.delivery === 'document' && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch ? run.deliveryReceipt : undefined;
    const valid = receipt !== undefined
      ? receipt.deliveryStatus === 'delivered' && (receipt.kind !== 'project-file' || receipt.readback)
      : verifyChecks.allPassed;
    const invalid = receipt?.deliveryStatus === 'failed' || (receipt?.kind === 'project-file' && !receipt.readback) || (verifyChecks.latest.length > 0 && !verifyChecks.allPassed);
    currentGate = { kind: 'verify', stageId: currentStage.id, receiptStatus: valid ? 'valid' : invalid ? 'invalid' : 'pending', ...(receipt?.deliveryReason === undefined ? {} : { reason: receipt.deliveryReason }) };
  } else if (run.delivery === 'document' && run.target === 'project-file' && currentStage?.kind === 'task-loop' && currentStage.id.includes('deliver')) {
    currentGate = { kind: 'delivery', stageId: currentStage.id, receiptStatus: 'pending' };
  }
  const edges: FlowEdge[] = [];
  for (let index = 0; index < run.stages.length - 1; index += 1) {
    edges.push({ from: run.stages[index]!.id, to: run.stages[index + 1]!.id, kind: 'next' });
  }
  const icon = run.definition?.ui?.icon ?? 'workflow';
  const taskChildrenAll = nodes.flatMap((node) => node.children ?? []);
  const taskProgress = taskChildrenAll.length === 0 ? undefined : { active: taskChildrenAll.filter((entry) => entry.active).length, total: taskChildrenAll.length };
  return {
    runId: run.id,
    epoch,
    seq,
    definitionDigest: run.definitionDigest,
    name: run.definition?.name ?? titleOf(run.workflowId),
    icon,
    ...(run.target === undefined ? {} : { target: run.target }),
    risk: run.risk,
    goalSummary: safeText(run.goal).slice(0, 240),
    ...(run.allowedPaths.length === 0 ? {} : { scopeSummary: run.allowedPaths.join(', ') }),
    runtimeState: runtimeStateOf(run.status, run.g0Receipt !== undefined),
    stageIds: run.stages.map((stage) => stage.id),
    nodes,
    edges,
    activeIds,
    ...(effectiveNodes.length === 0 ? {} : { progress: { passed: passedCount, total: effectiveNodes.length } }),
    ...(taskProgress === undefined ? {} : { taskProgress }),
    startedAt: run.createdAt,
    ...(run.status === 'completed' || run.status === 'cancelled' ? { endedAt: run.terminal?.completedAt ?? run.updatedAt } : {}),
    ...(currentGate === undefined ? {} : { currentGate }),
  };
}

function reviewsPending(run: ManagedRun, stageId: string, epoch: number, noHighFinding: boolean): 'pending' | 'valid' | 'invalid' {
  const review = [...run.reviews].reverse().find((entry) => entry.stageId === stageId && (entry.epoch ?? 1) === epoch);
  if (review === undefined) return 'pending';
  return review.fresh && noHighFinding ? 'valid' : 'invalid';
}

export function nodeById(flow: FlowV320, id: string | undefined): FlowNodeView | undefined {
  if (id === undefined) return undefined;
  for (const node of flow.nodes) {
    if (node.id === id) return node;
    for (const child of node.children ?? []) {
      if (child.id === id) return child;
      for (const grand of child.children ?? []) if (grand.id === id) return grand;
    }
  }
  return undefined;
}

export function currentNode(flow: FlowV320): FlowNodeView | undefined {
  return flow.nodes.find((node) => node.state === 'running' || node.state === 'blocked' || node.state === 'failed' || node.state === 'repairing' || node.state === 'finalizing' || node.state === 'awaiting-approval')
    ?? flow.nodes.find((node) => node.state === 'completed' || node.state === 'cancelled')
    ?? flow.nodes.find((node) => flow.activeIds.includes(node.id));
}

export interface VisibleRow {
  readonly node: FlowNodeView;
  readonly depth: number;
  readonly parentId?: string;
}

export function visibleRows(flow: FlowV320, options: { readonly collapsed?: ReadonlySet<string>; readonly includeSkipped?: boolean } = {}): VisibleRow[] {
  const rows: VisibleRow[] = [];
  const walk = (nodes: readonly FlowNodeView[], depth: number, parentId?: string): void => {
    for (const node of nodes) {
      if (options.includeSkipped !== true && node.state === 'skipped') continue;
      rows.push({ node, depth, ...(parentId === undefined ? {} : { parentId }) });
      if ((node.children?.length ?? 0) > 0 && options.collapsed?.has(node.id) !== true) walk(node.children ?? [], depth + 1, node.id);
    }
  };
  walk(flow.nodes, 0);
  return rows;
}

export function nextId(flow: FlowV320, id: string | undefined, direction: 1 | -1, options: { readonly collapsed?: ReadonlySet<string>; readonly includeSkipped?: boolean } = {}): string | undefined {
  const selectable = visibleRows(flow, options).map((row) => row.node);
  if (selectable.length === 0) return undefined;
  const index = selectable.findIndex((node) => node.id === id);
  if (index < 0) return (direction > 0 ? selectable[0] : selectable.at(-1))?.id;
  const next = Math.min(selectable.length - 1, Math.max(0, index + direction));
  return selectable[next]?.id;
}

export interface FixtureLike {
  readonly id: string;
  readonly workflowName?: string;
  readonly icon?: string;
  readonly risk?: string;
  readonly target?: string;
  readonly targetPath?: string;
  readonly path?: string;
  readonly role?: string;
  readonly time?: string;
  readonly progress?: { readonly passed: number; readonly total: number };
  readonly goal?: string;
  readonly scopeSummary?: string;
  readonly journal?: { readonly status?: string; readonly gate?: string };
  readonly stages?: readonly { readonly id: string; readonly state: FlowNodeState; readonly role?: string }[];
  readonly compiledPlan?: { readonly stages?: readonly string[]; readonly workflowId?: string } | null;
  readonly tasks?: readonly { readonly id: string; readonly label: string; readonly state: FlowNodeState; readonly subtasks?: readonly { readonly id: string; readonly state: FlowNodeState }[] }[];
  readonly join?: { readonly waiting: number; readonly total: number };
  readonly blockReason?: string;
  readonly finding?: string;
  readonly repair?: { readonly round: number; readonly max: number };
  readonly next?: string;
  readonly includeSkipped?: boolean;
  readonly revision?: number;
  readonly previousTarget?: string;
  readonly artifacts?: readonly { readonly id: string; readonly state: string }[];
  readonly gateLabel?: string;
  readonly selectedRevision?: number;
  readonly revisions?: readonly HistoryEntry[];
  readonly inspector?: DashboardOptions['inspector'];
  readonly selection?: string | null;
  readonly selectedStage?: string;
  readonly scenarioData?: { readonly active?: { readonly workflowId: string; readonly revision: number; readonly status: string; readonly stage: string; readonly target: string; readonly progress: string; readonly taskId: string } };
}

export function flowFromFixture(fixture: FixtureLike, scenario: { readonly id?: string; readonly mode?: string; readonly state?: string; readonly detail?: string; readonly profile?: string; readonly width?: number; readonly height?: number; readonly focus?: string; readonly selection?: string | null; readonly includeSkipped?: boolean } = {}): FlowV320 {
  const stages = fixture.stages !== undefined
    ? fixture.stages
    : (fixture.compiledPlan?.stages ?? []).map((id) => ({ id, state: 'pending' as FlowNodeState }));
  const currentIndex = Math.max(0, stages.findIndex((stage) => stage.state === 'running'));
  const nodes: FlowNodeView[] = stages.map((stage, index) => {
    const children = fixture.tasks !== undefined && index === currentIndex
      ? fixture.tasks.map((task) => ({
        id: stage.id === '' ? task.id : `${stage.id}/${task.id}`,
        stageId: stage.id,
        kind: 'task',
        label: task.label,
        state: task.state,
        active: task.state === 'running',
        taskId: task.id,
        evidenceRefs: [],
        ...(task.subtasks === undefined ? {} : {
          children: task.subtasks.map((subtask) => ({
            id: `${task.id}/${subtask.id}`,
            stageId: stage.id,
            kind: 'task-phase',
            label: titleOf(subtask.id),
            state: subtask.state,
            active: subtask.state === 'running',
            taskId: task.id,
            evidenceRefs: [],
          })),
        }),
      }))
      : undefined;
    const isTaskStage = fixture.tasks !== undefined && index === currentIndex;
    const showSkipped = !isTaskStage && fixture.tasks !== undefined && fixture.tasks.some((task) => task.subtasks !== undefined) && stage.id === 'quality-review';
    const state = showSkipped ? 'skipped' as const : stage.state;
    return {
      id: stage.id,
      stageId: stage.id,
      kind: isTaskStage ? (fixture.tasks?.some((task) => task.subtasks !== undefined) ? 'task-loop' : 'fanout') : 'stage',
      label: titleOf(stage.id),
      state,
      active: state === 'running' || state === 'awaiting-approval' || state === 'blocked' || state === 'failed',
      ...('role' in stage && stage.role !== undefined ? { agent: stage.role } : {}),
      ...(children === undefined || children.length === 0 ? {} : { children }),
      evidenceRefs: [],
      ...(fixture.blockReason !== undefined && (stage.state === 'blocked' || stage.state === 'failed') ? { reason: { code: fixture.blockReason, summary: fixture.finding ?? fixture.blockReason } } : {}),
      ...(state === 'skipped' ? { reason: { code: 'SKIPPED_CONDITION', summary: `${fixture.target ?? 'response'} target` } } : {}),
    };
  });
  if (fixture.artifacts !== undefined) {
    for (const artifact of fixture.artifacts) {
      nodes.push({
        id: artifact.id,
        stageId: artifact.id,
        kind: 'artifact',
        label: titleOf(artifact.id),
        state: artifact.state === 'reused' ? 'passed' : 'invalidated',
        active: false,
        evidenceRefs: [],
        reused: artifact.state === 'reused',
      });
    }
  }
  const journalStatus = fixture.journal?.status ?? (scenario.state !== undefined ? scenario.state : 'running');
  const runtimeState: FlowNodeState = journalStatus === 'native' ? 'unknown'
    : journalStatus === 'pending' ? 'pending'
      : journalStatus === 'awaiting-authorization' ? 'awaiting-authorization'
        : journalStatus === 'completed' ? 'completed'
          : journalStatus === 'cancelled' ? 'cancelled'
            : journalStatus === 'finalizing' ? 'finalizing'
              : journalStatus === 'recovering' ? 'recovering'
                : 'running';
  const current = currentNode({ nodes, activeIds: nodes.filter((node) => node.active).map((node) => node.id) } as unknown as FlowV320)?.id ?? stages.find((stage) => stage.state !== 'passed' && stage.state !== 'pending')?.id ?? stages[0]?.id ?? '';
  const progress = fixture.progress;
  const target = fixture.target;
  return {
    runId: `fixture:${fixture.id}`,
    epoch: fixture.revision ?? 1,
    seq: 0,
    definitionDigest: `fixture:${fixture.id}`,
    name: fixture.workflowName ?? 'Workflow',
    icon: fixture.icon ?? 'workflow',
    ...(target === undefined ? {} : { target }),
    risk: fixture.risk ?? 'standard',
    goalSummary: safeText(fixture.goal ?? ''),
    ...(fixture.scopeSummary === undefined ? {} : { scopeSummary: fixture.scopeSummary }),
    runtimeState,
    stageIds: stages.map((stage) => stage.id),
    nodes,
    edges: stages.slice(0, -1).map((stage, index) => ({ from: stage.id, to: stages[index + 1]!.id, kind: 'next' as const })),
    activeIds: nodes.filter((node) => node.active).map((node) => node.id),
    ...(progress === undefined ? {} : { progress }),
    ...(fixture.join === undefined ? {} : { taskProgress: { active: fixture.tasks?.filter((task) => task.state === 'running').length ?? 0, total: fixture.join.total } }),
    ...(fixture.journal?.status === 'awaiting-authorization' ? { currentGate: { kind: 'g0' as const, receiptStatus: 'pending' as const, reason: 'Awaiting authorization' } } : {}),
  };
}

export function pendingFlow(workflowName: string, mode: 'use' | 'pin', icon = 'workflow'): FlowV320 {
  return {
    runId: `pending:${mode}:${workflowName}`,
    epoch: 0,
    seq: 0,
    definitionDigest: '',
    name: workflowName,
    icon,
    risk: '',
    goalSummary: '',
    runtimeState: 'pending',
    stageIds: [],
    nodes: [],
    edges: [],
    activeIds: [],
  };
}

export function safeIconKey(icon: string | undefined): WorkflowIconKey {
  return icon !== undefined && icon in ICONS ? icon as WorkflowIconKey : 'workflow';
}

export function flowLabel(flow: FlowV320): string {
  return `${flow.name}`;
}

export function progressText(flow: FlowV320): string | undefined {
  if (flow.progress === undefined || flow.progress.total <= 0) return undefined;
  return `${flow.progress.passed}/${flow.progress.total}`;
}

export function statusText(state: FlowNodeState): string {
  return STATUS[state]?.inspector ?? 'Unknown';
}

export function nodeGlyph(node: FlowNodeView, profile: IconProfile = 'unicode'): string {
  return statusGlyph(node.state, profile);
}

export function nodeTitle(node: FlowNodeView): string {
  return node.label.length > 0 ? node.label : titleOf(node.id);
}

export function fixtureProfile(fixture: { readonly profile?: string; readonly iconProfile?: string }, scenario: { readonly profile?: string }): IconProfile {
  return flowProfile({ profile: scenario.profile ?? fixture.profile ?? 'unicode', ...(fixture.iconProfile === undefined ? {} : { iconProfile: fixture.iconProfile }) });
}

export function boundedText(value: string, max: number, profile: IconProfile = 'unicode'): string {
  const safe = safeText(value);
  return displayWidth(safe) <= max ? safe : truncateTo(safe, max, profile);
}
