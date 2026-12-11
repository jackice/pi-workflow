#!/usr/bin/env node
import path from 'node:path';
import { loadReleaseManifest, validateRelease, type ReleasePhase } from './release/validate.ts';

const args = process.argv.slice(2);
const value = (flag: string): string | undefined => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
const usage = (message?: string): never => {
  if (message) console.error(`validate: ${message}`);
  console.error('usage: validate --phase preflight|candidate|production [--manifest <json>] [--docs-root <dir>]');
  process.exit(2);
};
const rawPhase = value('--phase');
if (rawPhase !== 'preflight' && rawPhase !== 'candidate' && rawPhase !== 'production') usage('--phase is required');
const phase = rawPhase as ReleasePhase;
const manifestPath = value('--manifest');
if (manifestPath === undefined) usage('--manifest is required');
const requiredManifestPath = manifestPath as string;
const docsRoot = value('--docs-root') ?? path.resolve('docs/acceptance');
const manifest = loadReleaseManifest(path.resolve(requiredManifestPath));
const result = validateRelease({ manifest, docsRoot, phase });
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
