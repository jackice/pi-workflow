#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from '../probes/h7-candidate-binding.mjs';

const args = process.argv.slice(2);
const value = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const longSeconds = Number(value('--long-seconds') ?? 0);
const baselinePath = value('--baseline');
const out = value('--out');
const candidateBundles = resolveCandidateBundles(process.cwd());
const { compareBenchmarks, runBenchmark } = await import(pathToFileURL(path.join(candidateBundles.packages.workflow.packageDir, 'src/performance/benchmark.ts')).href);
const result = await runBenchmark({ ...(Number.isFinite(longSeconds) && longSeconds > 0 ? { longSeconds } : {}) });
let comparison = undefined;
if (baselinePath !== undefined) {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  comparison = compareBenchmarks(result, baseline);
}
const report = { ...result, binding: candidateBinding(process.cwd(), { loaded: candidateBundles.loaded }), ...(comparison === undefined ? {} : { comparison }) };
if (out !== undefined) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
process.exit(result.pass && (comparison?.ok ?? true) ? 0 : 1);
