import { mkdirSync, writeFileSync } from 'node:fs';
import * as calc from '../calc.js';
const ok = calc.add(1, 2) === 3 && typeof calc.multiply === 'function' && calc.multiply(2, 3) === 6;
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/task2.tap', 'TAP version 13\n' + (ok ? 'ok 1 - task2 adds' : 'not ok 1 - task2 adds\n# task2 broken') + '\n1..1\n');
process.exit(ok ? 0 : 1);
