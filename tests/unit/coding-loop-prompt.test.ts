import assert from 'node:assert/strict';
import test from 'node:test';
import type { EngineeringTask } from '../../src/core/reducer.ts';
import type { CheckDefinition } from '../../src/evidence/check.ts';
import { codingImplementPrompt } from '../../src/integrations/coding-loop.ts';

const task: EngineeringTask = {
  id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64),
  acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js', 'multiply.test.mjs'],
  checkIds: ['add'], status: 'pending', round: 1, evidenceIds: [],
};
const check: CheckDefinition = {
  id: 'add', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 30000,
  expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
  dispatchInputs: ['calc.js'],
  report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' },
  regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] },
};

test('[H7-02] red prompt forbids implementing production code while green prompt permits it', () => {
  const red = codingImplementPrompt({ task, phase: 'red', round: 1, goal: 'conv feature', checks: [check] });
  const green = codingImplementPrompt({ task, phase: 'green', round: 2, goal: 'conv feature', checks: [check] });
  assert.match(red, /Red phase only: establish or confirm the failing regression test/u);
  assert.match(red, /do NOT implement the production fix/u);
  assert.match(red, /expected exit 1/u);
  assert.match(red, /report \.test-output\/add\.json expectedCase add-positive/u);
  assert.match(green, /Green phase: implement only the production change/u);
  assert.match(green, /expected exit 0/u);
});
