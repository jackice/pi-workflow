import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const piEntry = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const { discoverAndLoadExtensions } = await import(pathToFileURL(piEntry).href);
const repo = process.cwd();
const candidateBundles = resolveCandidateBundles(repo);
const agentDir = mkdtempSync(path.join(tmpdir(), 'h6-packed-agent-'));
const evidence = path.resolve(process.env.H6_PACKED_OUT ?? 'docs/acceptance/2026-12-11-h6/h6-02-packed.json');
try {
  const result = await discoverAndLoadExtensions([candidateBundles.subagentsBundle], '/tmp', agentDir);
  const tools = result.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).entries()]);
  const task = tools.find(([name]) => name === 'task')?.[1];
  const schema = task?.definition?.parameters ?? task?.definition?.schema ?? task?.parameters;
  const properties = Object.keys(schema?.properties ?? {}).sort();
  const commands = result.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]);
  const checks = { errors: result.errors.length === 0, warnings: result.warnings.length === 0, taskTool: task !== undefined, noDeliveryId: !properties.includes('deliveryId'), noNodeId: !properties.includes('nodeId'), subagentsCommand: commands.includes('subagents') };
  const report = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), checks, properties, commands, errors: result.errors, warnings: result.warnings, allPassed: Object.values(checks).every(Boolean) };
  writeFileSync(evidence, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} finally { rmSync(agentDir, { recursive: true, force: true }); }
