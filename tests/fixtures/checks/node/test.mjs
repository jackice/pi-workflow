import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { add } from './calc.js';

mkdirSync('.test-output', { recursive: true });
const report = { tests: [] };
try {
  assert.equal(add(2, 3), 5);
  report.tests.push({ name: 'add-positive', status: 'passed' });
  console.log(JSON.stringify({ case: 'add-positive', status: 'pass' }));
} catch (error) {
  report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) });
  console.error(JSON.stringify({ case: 'add-positive', status: 'fail', message: String(error.message) }));
  process.exitCode = 1;
}
writeFileSync('.test-output/add.json', JSON.stringify(report));
