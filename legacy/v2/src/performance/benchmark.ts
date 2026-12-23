import { performance } from 'node:perf_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reduce, startRun, type WorkflowEvent } from '../core/reducer.ts';
import { Journal } from '../storage/journal.ts';
import { WorkflowStore } from '../storage/store.ts';
import { TodoProjectionConsumer } from '../integrations/todo-projection.ts';
import { createWorkflowUiModel } from '../integrations/ui-model.ts';
import { FEATURE_STANDARD } from '../playbooks/builtin.ts';
import { buildProgressiveContext } from './context.ts';

export interface Budgets {
  readonly journalAppend1000Ms: number;
  readonly journalReplay1000Ms: number;
  readonly durableTransitionP95Ms: number;
  readonly workflowStartLoadMs: number;
  readonly reduce100TasksMs: number;
  readonly projection1000Ms: number;
  readonly cycles100Ms: number;
  readonly longTaskOvershootMs: number;
  readonly contextSummary1000Ms: number;
  readonly contextSummaryMaxBytes: number;
  readonly extraHandles: number;
}

export const DEFAULT_BUDGETS: Budgets = {
  journalAppend1000Ms: 10_000,
  journalReplay1000Ms: 250,
  durableTransitionP95Ms: 50,
  workflowStartLoadMs: 500,
  reduce100TasksMs: 10,
  projection1000Ms: 200,
  cycles100Ms: 1_000,
  longTaskOvershootMs: 1_000,
  contextSummary1000Ms: 200,
  contextSummaryMaxBytes: 8192,
  extraHandles: 0,
};

export interface Metric {
  readonly name: keyof Budgets | 'rssDeltaBytes' | 'replayRecords' | 'longTaskMs' | 'contextBytes';
  readonly value: number;
  readonly budget?: number;
  readonly pass: boolean;
  readonly unit: 'ms' | 'bytes' | 'count';
}

export interface BenchmarkResult {
  readonly version: 1;
  readonly schema: 'h5-performance@1';
  readonly generatedAt: number;
  readonly environment: { readonly node: string; readonly platform: string; readonly arch: string };
  readonly metrics: readonly Metric[];
  readonly pass: boolean;
}

export function activeHandleCount(): number {
  const handles = (process as unknown as { _getActiveHandles?: () => unknown[] })._getActiveHandles?.() ?? [];
  return handles.length;
}

export function createBenchmarkRun(root: string) {
  const run = startRun({ id: 'bench', sessionId: 'bench', goal: 'bench', mode: 'coding', risk: 'standard', playbook: FEATURE_STANDARD }).run;
  return run;
}

/** 无长驻 worker/interval；长任务只按调用方要求显式运行。 */
export async function runBenchmark(input: { longSeconds?: number; events?: number; tasks?: number; cycles?: number } = {}): Promise<BenchmarkResult> {
  const events = input.events ?? 1000;
  const tasks = input.tasks ?? 100;
  const cycles = input.cycles ?? 100;
  const dir = mkdtempSync(path.join(tmpdir(), 'workflow-bench-'));
  const handlesBefore = activeHandleCount();
  const memBefore = process.memoryUsage().rss;
  const metrics: Metric[] = [];
  try {
    const journal = new Journal(path.join(dir, 'journal'), { maxBytes: 4 * 1024 * 1024 });
    let started = performance.now();
    for (let index = 1; index <= events; index += 1) journal.append({ kind: 'bench', index });
    const appendMs = performance.now() - started;
    metrics.push({ name: 'journalAppend1000Ms', value: appendMs, budget: DEFAULT_BUDGETS.journalAppend1000Ms, pass: appendMs <= DEFAULT_BUDGETS.journalAppend1000Ms, unit: 'ms' });
    started = performance.now();
    const replayed = new Journal(path.join(dir, 'journal'), { maxBytes: 4 * 1024 * 1024 }).replay();
    const replayMs = performance.now() - started;
    metrics.push({ name: 'journalReplay1000Ms', value: replayMs, budget: DEFAULT_BUDGETS.journalReplay1000Ms, pass: replayMs <= DEFAULT_BUDGETS.journalReplay1000Ms, unit: 'ms' });
    metrics.push({ name: 'replayRecords', value: replayed.length, budget: events, pass: replayed.length === events, unit: 'count' });

    const transitionJournal = new Journal(path.join(dir, 'transition'), { maxBytes: 4 * 1024 * 1024 });
    const transitionSamples: number[] = [];
    for (let index = 0; index < 20; index += 1) {
      const transitionStarted = performance.now();
      transitionJournal.append({ kind: 'transition', index });
      transitionSamples.push(performance.now() - transitionStarted);
    }
    const transitionSorted = [...transitionSamples].sort((left, right) => left - right);
    const transitionP95 = transitionSorted[Math.min(transitionSorted.length - 1, Math.ceil(transitionSorted.length * 0.95) - 1)] ?? 0;
    metrics.push({ name: 'durableTransitionP95Ms', value: transitionP95, budget: DEFAULT_BUDGETS.durableTransitionP95Ms, pass: transitionP95 <= DEFAULT_BUDGETS.durableTransitionP95Ms, unit: 'ms' });

    const runDir = path.join(dir, 'run');
    const store = new WorkflowStore(runDir);
    const run = createBenchmarkRun(runDir);
    started = performance.now();
    store.start(run);
    const loaded = new WorkflowStore(runDir).load();
    const startLoadMs = performance.now() - started;
    metrics.push({ name: 'workflowStartLoadMs', value: startLoadMs, budget: DEFAULT_BUDGETS.workflowStartLoadMs, pass: startLoadMs <= DEFAULT_BUDGETS.workflowStartLoadMs && loaded?.id === run.id, unit: 'ms' });

    started = performance.now();
    let current = run;
    for (let index = 0; index < tasks; index += 1) current = reduce(current, { type: index % 2 === 0 ? 'PAUSE' : 'RESUME' } as WorkflowEvent).run;
    const reduceMs = performance.now() - started;
    const scaledReduceBudget = DEFAULT_BUDGETS.reduce100TasksMs * (tasks / 100);
    metrics.push({ name: 'reduce100TasksMs', value: reduceMs, budget: scaledReduceBudget, pass: reduceMs <= scaledReduceBudget, unit: 'ms' });

    const consumer = new TodoProjectionConsumer({ ownerRef: 'bench' });
    started = performance.now();
    const projection = consumer.apply({
      protocolVersion: 1, ownerRef: 'bench', generation: 1, revision: 1,
      phases: [{ id: 'p', name: 'P', tasks: Array.from({ length: 1000 }, (_, index) => ({ id: `t${index}`, content: `task ${index}`, status: 'pending' as const })) }],
    });
    createWorkflowUiModel({ run: current, ...(projection.state === undefined ? {} : { todo: projection.state.projection }) });
    const projectionMs = performance.now() - started;
    metrics.push({ name: 'projection1000Ms', value: projectionMs, budget: DEFAULT_BUDGETS.projection1000Ms, pass: projectionMs <= DEFAULT_BUDGETS.projection1000Ms && projection.accepted, unit: 'ms' });

    started = performance.now();
    let cycleRun = run;
    for (let index = 0; index < cycles; index += 1) cycleRun = reduce(cycleRun, { type: index % 2 === 0 ? 'PAUSE' : 'RESUME' } as WorkflowEvent).run;
    const cyclesMs = performance.now() - started;
    const scaledCycleBudget = DEFAULT_BUDGETS.cycles100Ms * (cycles / 100);
    metrics.push({ name: 'cycles100Ms', value: cyclesMs, budget: scaledCycleBudget, pass: cyclesMs <= scaledCycleBudget, unit: 'ms' });

    const contextEvents = Array.from({ length: events }, (_, index) => ({ seq: index + 1, kind: 'event', summary: `event ${index + 1}`, detail: `detail-${index + 1}-`.repeat(8) }));
    started = performance.now();
    let contextBytes = 0;
    for (let index = 0; index < 50; index += 1) {
      const context = buildProgressiveContext({ events: contextEvents, maxBytes: DEFAULT_BUDGETS.contextSummaryMaxBytes, recentCount: 20 });
      contextBytes = context.bytes;
    }
    const contextMs = (performance.now() - started) / 50;
    metrics.push({ name: 'contextSummary1000Ms', value: contextMs, budget: DEFAULT_BUDGETS.contextSummary1000Ms, pass: contextMs <= DEFAULT_BUDGETS.contextSummary1000Ms && contextBytes <= DEFAULT_BUDGETS.contextSummaryMaxBytes, unit: 'ms' });
    metrics.push({ name: 'contextBytes', value: contextBytes, budget: DEFAULT_BUDGETS.contextSummaryMaxBytes, pass: contextBytes <= DEFAULT_BUDGETS.contextSummaryMaxBytes, unit: 'bytes' });

    if (input.longSeconds !== undefined && input.longSeconds > 0) {
      started = performance.now();
      const expected = input.longSeconds * 1000;
      await new Promise((resolve) => setTimeout(resolve, expected));
      const overshoot = performance.now() - started - expected;
      metrics.push({ name: 'longTaskMs', value: performance.now() - started, pass: true, unit: 'ms' });
      metrics.push({ name: 'longTaskOvershootMs', value: overshoot, budget: DEFAULT_BUDGETS.longTaskOvershootMs, pass: overshoot <= DEFAULT_BUDGETS.longTaskOvershootMs, unit: 'ms' });
    }
    const handlesAfter = activeHandleCount();
    const extraHandles = Math.max(0, handlesAfter - handlesBefore);
    metrics.push({ name: 'extraHandles', value: extraHandles, budget: DEFAULT_BUDGETS.extraHandles, pass: extraHandles <= DEFAULT_BUDGETS.extraHandles, unit: 'count' });
    metrics.push({ name: 'rssDeltaBytes', value: process.memoryUsage().rss - memBefore, pass: true, unit: 'bytes' });
    return {
      version: 1, schema: 'h5-performance@1', generatedAt: Date.now(),
      environment: { node: process.version, platform: process.platform, arch: process.arch },
      metrics, pass: metrics.every((metric) => metric.pass || metric.budget === undefined),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}


const A_B_NOISE_FLOOR_MS = 1;

export function compareBenchmarks(current: BenchmarkResult, baseline: BenchmarkResult, tolerance = 0.2): { ok: boolean; regressions: Array<{ name: string; current: number; baseline: number }> } {
  const regressions: Array<{ name: string; current: number; baseline: number }> = [];
  for (const metric of current.metrics) {
    if (metric.unit !== 'ms' || metric.name === 'longTaskMs') continue;
    const base = baseline.metrics.find((candidate) => candidate.name === metric.name);
    if (base === undefined) continue;
    if (metric.value - base.value > A_B_NOISE_FLOOR_MS && metric.value > base.value * (1 + tolerance)) regressions.push({ name: metric.name, current: metric.value, baseline: base.value });
  }
  return { ok: regressions.length === 0, regressions };
}
