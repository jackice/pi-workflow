import { mkdirSync, writeFileSync } from 'node:fs';
import * as calc from '../calc.js';
const ok = typeof calc.add === 'function' && calc.add(1, 2) === 3;
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/task1.tap', 'TAP version 13\n' + (ok ? 'ok 1 - task1 adds' : 'not ok 1 - task1 adds\n# task1 broken') + '\n1..1\n');
process.exit(ok ? 0 : 1);
