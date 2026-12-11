import assert from 'node:assert/strict';
import test from 'node:test';
import { compareBenchmarks, DEFAULT_BUDGETS, runBenchmark } from '../../src/performance/benchmark.ts';

test('[H5-03] performance budgets pass for 1000 events, 100 tasks/cycles and projection', { timeout: 60_000 }, async () => {
  const result = await runBenchmark();
  assert.equal(result.schema, 'h5-performance@1');
  const failed = result.metrics.filter((metric) => metric.budget !== undefined && !metric.pass);
  assert.deepEqual(failed, []);
  assert.equal(result.pass, true);
  const handles = result.metrics.find((metric) => metric.name === 'extraHandles');
  assert.equal(handles?.value, 0);
  const replay = result.metrics.find((metric) => metric.name === 'replayRecords');
  assert.equal(replay?.value, 1000);
});

test('[H5-03] long-task harness measures overshoot without leaving timers', { timeout: 30_000 }, async () => {
  const result = await runBenchmark({ events: 10, tasks: 2, cycles: 2, longSeconds: 0.2 });
  const long = result.metrics.find((metric) => metric.name === 'longTaskMs');
  assert.ok((long?.value ?? 0) >= 180);
  const overshoot = result.metrics.find((metric) => metric.name === 'longTaskOvershootMs');
  assert.ok((overshoot?.value ?? Infinity) <= DEFAULT_BUDGETS.longTaskOvershootMs);
  assert.equal(result.metrics.find((metric) => metric.name === 'extraHandles')?.value, 0);
});


test('[H5-03] A/B comparison flags regressions beyond tolerance', { timeout: 30_000 }, async () => {
  const result = await runBenchmark({ events: 20, tasks: 2, cycles: 2 });
  const baseline = { ...result, metrics: result.metrics.map((metric) => metric.name === 'journalAppend1000Ms' ? { ...metric, value: 0.1 } : metric) };
  const regression = compareBenchmarks(result, baseline);
  assert.equal(regression.ok, false);
  assert.ok(regression.regressions.some((item) => item.name === 'journalAppend1000Ms'));
  const noise = { ...result, metrics: result.metrics.map((metric) => metric.name === 'journalAppend1000Ms' ? { ...metric, value: 0.6 } : metric) };
  assert.equal(compareBenchmarks(noise, baseline).ok, true);
  const same = compareBenchmarks(result, result);
  assert.deepEqual(same, { ok: true, regressions: [] });
});
