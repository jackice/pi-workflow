import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LEGAL_TRANSITIONS } from '../src/core/reducer.ts';

const out = process.argv[2] ?? path.join('docs/acceptance/2026-12-08-h2/transition-matrix.json');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), transitions: LEGAL_TRANSITIONS }, null, 2)}\n`);
console.log(out);
