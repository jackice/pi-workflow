import type { ManagedRun } from './engine.ts';

export interface WorkflowProjection {
  readonly version: 2;
  readonly sessionId: string;
  readonly runId: string;
  readonly workflowId: string;
  readonly selection?: string;
  readonly executionConstraint?: string;
  readonly definitionSource?: string;
  readonly gate?: string;
  readonly goal: string;
  readonly tasks: { readonly completed: number; readonly current: number };
  readonly generation: number;
  readonly revision: number;
  readonly risk: string;
  readonly strategy: string;
  readonly status: string;
  readonly stageId: string;
  readonly step: string;
  readonly taskIndex: number;
  readonly round: number;
  readonly approval?: { readonly stageId: string; readonly target: string; readonly digest?: string };
  readonly blockReason?: string;
  readonly terminal?: { readonly snapshotDigest: string; readonly completedAt: number };
}

export function projectRun(run: ManagedRun, revision = 0, context: { readonly selection?: string; readonly executionConstraint?: string; readonly definitionSource?: string } = {}): WorkflowProjection {
  const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
  const approvalStage = stage?.kind === 'approval' ? stage : undefined;
  const approvalArtifact = approvalStage === undefined ? undefined : [...run.artifacts].reverse().find((entry) => entry.id === approvalStage.target);
  return {
    version: 2,
    sessionId: run.sessionId,
    runId: run.id,
    workflowId: run.workflowId,
    ...(context.selection === undefined ? {} : { selection: context.selection }),
    ...(context.executionConstraint === undefined ? {} : { executionConstraint: context.executionConstraint }),
    ...(context.definitionSource === undefined ? {} : { definitionSource: context.definitionSource }),
    goal: run.goal,
    tasks: { completed: run.taskBindings.length, current: run.cursor.taskIndex },
    generation: 1,
    revision,
    risk: run.risk,
    strategy: run.strategy,
    status: run.status,
    stageId: run.cursor.stageId,
    step: run.cursor.step,
    taskIndex: run.cursor.taskIndex,
    round: run.cursor.round,
    ...(approvalStage === undefined ? {} : { approval: { stageId: approvalStage.id, target: approvalStage.target, ...(approvalArtifact === undefined ? {} : { digest: approvalArtifact.digest }) } }),
    ...(run.cancelReason !== undefined ? { gate: `cancelled:${run.cancelReason}` } : run.blockReason !== undefined ? { gate: `blocked:${run.blockReason}` } : run.inflight !== undefined ? { gate: `inflight:${run.inflight.kind}` } : approvalStage !== undefined ? { gate: `approval:${approvalStage.id}` } : {}),
    ...(run.blockReason === undefined ? {} : { blockReason: run.blockReason }),
    ...(run.terminal === undefined ? {} : { terminal: { snapshotDigest: run.terminal.snapshotDigest, completedAt: run.terminal.completedAt } }),
  };
}

function widthOf(codepoint: number): number {
  if (codepoint === 0) return 0;
  if (codepoint < 0x20 || (codepoint >= 0x7f && codepoint < 0xa0)) return 0;
  if (
    (codepoint >= 0x1100 && codepoint <= 0x115f)
    || (codepoint >= 0x2e80 && codepoint <= 0xa4cf)
    || (codepoint >= 0xac00 && codepoint <= 0xd7a3)
    || (codepoint >= 0xf900 && codepoint <= 0xfaff)
    || (codepoint >= 0xfe30 && codepoint <= 0xfe6f)
    || (codepoint >= 0xff00 && codepoint <= 0xff60)
    || (codepoint >= 0xffe0 && codepoint <= 0xffe6)
    || (codepoint >= 0x1f300 && codepoint <= 0x1faff)
    || (codepoint >= 0x20000 && codepoint <= 0x3fffd)
  ) return 2;
  return 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += widthOf(char.codePointAt(0) ?? 0);
  return width;
}

export function wrapLine(text: string, width: number): string[] {
  const limit = Math.max(1, Math.floor(width));
  const lines: string[] = [];
  let current = '';
  let currentWidth = 0;
  for (const char of text.replace(/\n/gu, ' ')) {
    const charWidth = widthOf(char.codePointAt(0) ?? 0);
    if (currentWidth + charWidth > limit && current.length > 0) {
      lines.push(current);
      current = '';
      currentWidth = 0;
    }
    current += char;
    currentWidth += charWidth;
  }
  if (current.length > 0 || lines.length === 0) lines.push(current);
  return lines;
}

export function renderProjectionLines(projection: WorkflowProjection | undefined, width: number): string[] {
  if (projection === undefined) return [];
  const lines = [
    `Workflow ${projection.workflowId} (${projection.status}) risk=${projection.risk}${projection.selection === undefined ? '' : ` selection=${projection.selection}`}${projection.executionConstraint === undefined ? '' : ` plan=${projection.executionConstraint}`}`,
    `stage=${projection.stageId} step=${projection.step} task=${projection.taskIndex} round=${projection.round}`,
  ];
  if (projection.approval !== undefined) lines.push(`approval required: ${projection.approval.stageId} target=${projection.approval.target}${projection.approval.digest === undefined ? '' : ` digest=${projection.approval.digest}`}`);
  if (projection.blockReason !== undefined) lines.push(`blocked: ${projection.blockReason}`);
  if (projection.terminal !== undefined) lines.push(`completed snapshot=${projection.terminal.snapshotDigest}`);
  return lines.flatMap((line) => wrapLine(line, width));
}

export class ProjectionState {
  private current: WorkflowProjection | undefined;
  private lastGeneration = 0;
  apply(projection: WorkflowProjection, generation: number): boolean {
    if (generation < this.lastGeneration) return false;
    if (this.current !== undefined && projection.runId === this.current.runId && projection.revision < this.current.revision) return false;
    this.lastGeneration = generation;
    this.current = projection;
    return true;
  }
  clear(): void { this.current = undefined; }
  snapshot(): WorkflowProjection | undefined { return this.current; }
}

export function buildContextSummary(run: ManagedRun, maxBytes = 8192, width = 120): { readonly text: string; readonly bytes: number; readonly lines: readonly string[] } {
  const projection = projectRun(run);
  const lines = renderProjectionLines(projection, width);
  let text = '';
  for (const line of lines) {
    const candidate = text.length === 0 ? line : `${text}\n${line}`;
    if (Buffer.byteLength(candidate, 'utf8') > maxBytes) break;
    text = candidate;
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    let truncated = text;
    while (Buffer.byteLength(truncated, 'utf8') > maxBytes) truncated = truncated.slice(0, -1);
    text = truncated;
  }
  return { text, bytes: Buffer.byteLength(text, 'utf8'), lines: text.split('\n') };
}
