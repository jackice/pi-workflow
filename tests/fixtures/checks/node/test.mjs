import assert from 'node:assert/strict';
import { add } from './calc.js';

try {
  assert.equal(add(2, 3), 5);
  console.log(JSON.stringify({ case: 'add-positive', status: 'pass' }));
} catch (error) {
  console.error(JSON.stringify({ case: 'add-positive', status: 'fail', message: String(error.message) }));
  process.exitCode = 1;
}
