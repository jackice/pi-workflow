import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { evaluateBudget, type PerformanceBudget } from '../../src/workflow/performance.ts';

const budget = JSON.parse(readFileSync(path.resolve('performance-budget.json'), 'utf8')) as PerformanceBudget;

test('[T14] deterministic synthetic metrics compare against frozen SLO budget', () => {
  const ok = evaluateBudget({ journalAppend1000Ms: 100, journalReplay1000Ms: 20, extraHandles: 0 }, budget);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.checked, ['journalAppend1000Ms', 'journalReplay1000Ms', 'extraHandles']);
  const fail = evaluateBudget({ journalAppend1000Ms: 999999, extraHandles: 1 }, budget);
  assert.equal(fail.ok, false);
  assert.deepEqual(fail.violations.map((entry) => entry.metric), ['journalAppend1000Ms', 'extraHandles']);
});
