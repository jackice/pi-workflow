import { performance } from 'node:perf_hooks';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = process.cwd();
const candidateBundles = resolveCandidateBundles(repo);
const packageRoot = candidateBundles.packages.workflow.packageDir;
const { WorkflowRegistryV2, CHAT_DIRECT, TRANSLATE_DIRECT } = await import(path.join(packageRoot, 'src/registry/v2.ts'));
const { registryManagedDefaults } = await import(path.join(packageRoot, 'src/playbooks/defaults-v2.ts'));
const { PlaybookRegistry } = await import(path.join(packageRoot, 'src/playbooks/schema.ts'));
const { builtinPlaybooks } = await import(path.join(packageRoot, 'src/playbooks/builtin.ts'));
const evidence = path.resolve(process.env.H5_PAIRED_BENCH_EVIDENCE ?? 'docs/acceptance/2026-12-11-h5/h5-05'); mkdirSync(evidence, { recursive: true });
const playbooks = new PlaybookRegistry(builtinPlaybooks());
const base = new WorkflowRegistryV2({ playbooks, directs: [CHAT_DIRECT, TRANSLATE_DIRECT], managed: registryManagedDefaults() });
const large = new WorkflowRegistryV2({ playbooks: new PlaybookRegistry(builtinPlaybooks()), directs: [CHAT_DIRECT, TRANSLATE_DIRECT], managed: registryManagedDefaults() });
for (let index = 0; index < 1000; index += 1) large.add({ version: 1, kind: 'direct', id: `custom-${index}`, name: `Custom ${index}`, readOnly: true, instructions: `custom ${index}` });
function measure(registry, input, rounds = 10000) {
  const start = performance.now();
  for (let index = 0; index < rounds; index += 1) registry.select(input);
  return (performance.now() - start) / rounds;
}
const metrics = {
  defaultChatMs: measure(base, { selection: { kind: 'auto' }, goal: 'hello, explain this' }),
  managedAutoMs: measure(base, { selection: { kind: 'auto' }, goal: 'fix parser bug' }),
  pinnedMs: measure(base, { selection: { kind: 'pinned', workflowId: 'feature' } }),
  largeCatalogChatMs: measure(large, { selection: { kind: 'auto' }, goal: 'hello, explain this' }),
  largeCatalogManagedMs: measure(large, { selection: { kind: 'auto' }, goal: 'fix parser bug' }),
  largeCatalogPinnedMs: measure(large, { selection: { kind: 'pinned', workflowId: 'custom-999' } }),
};
const result = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), rounds: 10000, definitions: { base: base.catalog().length, large: large.catalog().length }, registryDigest: { base: base.digest, large: large.digest }, metrics, checks: { chatNoSlowdown: metrics.defaultChatMs < 0.5, largeCatalogNoSlowdown: metrics.largeCatalogChatMs < 0.5, managedBounded: metrics.managedAutoMs < 0.5 && metrics.largeCatalogManagedMs < 0.5 } };
result.allPassed = Object.values(result.checks).every(Boolean);
writeFileSync(path.join(evidence, 'paired-bench.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
if (!result.allPassed) process.exitCode = 1;
