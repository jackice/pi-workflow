export interface PerformanceBudget {
  readonly version: number;
  readonly schema: string;
  readonly [key: string]: unknown;
}
export type PerformanceMetricKey =
  | 'journalAppend1000Ms' | 'journalReplay1000Ms' | 'durableTransitionP95Ms' | 'workflowStartLoadMs' | 'reduce100TasksMs' | 'projection1000Ms'
  | 'cycles100Ms' | 'longTaskOvershootMs' | 'contextSummary1000Ms' | 'contextSummaryMaxBytes' | 'extraHandles';

export interface PerformanceMetrics extends Partial<Record<PerformanceMetricKey, number>> {}
export interface BudgetViolation { readonly metric: PerformanceMetricKey; readonly actual: number; readonly limit: number; }
export interface BudgetEvaluation { readonly ok: boolean; readonly checked: readonly string[]; readonly violations: readonly BudgetViolation[]; }

const KEYS: readonly PerformanceMetricKey[] = [
  'journalAppend1000Ms', 'journalReplay1000Ms', 'durableTransitionP95Ms', 'workflowStartLoadMs', 'reduce100TasksMs', 'projection1000Ms',
  'cycles100Ms', 'longTaskOvershootMs', 'contextSummary1000Ms', 'contextSummaryMaxBytes', 'extraHandles',
];

export function evaluateBudget(metrics: PerformanceMetrics, budget: PerformanceBudget): BudgetEvaluation {
  const violations: BudgetViolation[] = [];
  const checked: string[] = [];
  for (const key of KEYS) {
    const actual = metrics[key];
    const limit = budget[key];
    if (actual === undefined) continue;
    if (typeof limit !== 'number') throw new Error(`performance budget missing numeric limit for ${key}`);
    checked.push(key);
    if (actual > limit) violations.push({ metric: key, actual, limit });
  }
  return { ok: violations.length === 0, checked, violations };
}
