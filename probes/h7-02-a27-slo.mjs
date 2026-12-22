import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { WorkflowRegistryV2, CHAT_DIRECT, TRANSLATE_DIRECT } from '../src/registry/v2.ts';
import { registryManagedDefaults } from '../src/playbooks/defaults-v2.ts';
import { PlaybookRegistry } from '../src/playbooks/schema.ts';
import { builtinPlaybooks } from '../src/playbooks/builtin.ts';
import { DEFAULT_BUDGETS, runBenchmark, activeHandleCount } from '../src/performance/benchmark.ts';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'));
const candidate = JSON.parse(readFileSync(process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'), 'utf8'));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: candidate.packages.workflow.files['bundle/index.js'],
  subagentsBundleSha256: candidate.packages.subagents.files['bundle/index.js'],
  gateSha256: candidate.packages.gate.files['index.ts'],
  workflowLoaded: true,
};

const percentile = (values, ratio) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))] ?? 0;
};
const summarize = (values) => ({
  samples: values,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  max: Math.max(...values),
});

const playbooks = new PlaybookRegistry(builtinPlaybooks());
const directOnly = () => new WorkflowRegistryV2({ playbooks, directs: [CHAT_DIRECT, TRANSLATE_DIRECT], managed: [] });
const workflowOn = () => new WorkflowRegistryV2({ playbooks, directs: [CHAT_DIRECT, TRANSLATE_DIRECT], managed: registryManagedDefaults() });

const pairs = [];
for (let index = 0; index < 20; index += 1) {
  const order = index % 2 === 0 ? ['a', 'b'] : ['b', 'a'];
  const values = {};
  for (const side of order) {
    const started = performance.now();
    const registry = side === 'a' ? directOnly() : workflowOn();
    registry.select({ selection: { kind: 'auto' }, goal: 'hello, explain this' });
    values[side] = performance.now() - started;
  }
  pairs.push({ index, aMs: values.a, bMs: values.b, deltaMs: values.b - values.a });
}

const samples = [];
for (let index = 0; index < 5; index += 1) samples.push(await runBenchmark());
const metricNames = [...new Set(samples.flatMap((sample) => sample.metrics.map((metric) => metric.name)))];
const metrics = {};
for (const name of metricNames) {
  const values = samples.map((sample) => sample.metrics.find((metric) => metric.name === name)?.value).filter((value) => typeof value === 'number');
  const budget = samples[0]?.metrics.find((metric) => metric.name === name)?.budget;
  metrics[name] = { ...summarize(values), budget, pass: budget === undefined ? true : percentile(values, 0.95) <= budget };
}

const originalFetch = globalThis.fetch;
const originalSetInterval = globalThis.setInterval;
const originalSetTimeout = globalThis.setTimeout;
let idleModelRequests = 0;
let idlePollingCycles = 0;
globalThis.fetch = async (...args) => { idleModelRequests += 1; return originalFetch(...args); };
globalThis.setInterval = (handler, ...args) => originalSetInterval(typeof handler === 'function' ? (...callbackArgs) => { idlePollingCycles += 1; return handler(...callbackArgs); } : handler, ...args);
globalThis.setTimeout = (handler, ...args) => originalSetTimeout(typeof handler === 'function' ? (...callbackArgs) => { idlePollingCycles += 1; return handler(...callbackArgs); } : handler, ...args);
const handlesBefore = activeHandleCount();
const rssBefore = process.memoryUsage().rss;
const idleStarted = performance.now();
await new Promise((resolve) => originalSetTimeout(resolve, 60_000));
const handlesAfter = process._getActiveHandles?.() ?? [];
const workerCount = handlesAfter.filter((handle) => /Worker/u.test(String(handle?.constructor?.name ?? ''))).length;
globalThis.fetch = originalFetch;
globalThis.setInterval = originalSetInterval;
globalThis.setTimeout = originalSetTimeout;
const idle = {
  durationMs: performance.now() - idleStarted,
  modelRequests: idleModelRequests,
  workers: workerCount,
  pollingCycles: idlePollingCycles,
  extraHandles: Math.max(0, activeHandleCount() - handlesBefore),
  rssDeltaBytes: process.memoryUsage().rss - rssBefore,
};

const payloadPath = path.join(evidence, 'chat-plan/payload.jsonl');
const payloadLines = readFileSync(payloadPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const estimateTokens = (text) => Math.ceil(text.length / 4);
const chatPayloads = payloadLines
  .filter((line) => line.event === 'before_agent_start')
  .map((line) => {
    const systemPrompt = String(line.systemPrompt ?? '');
    const marker = systemPrompt.search(/\nWorkflow selection|Available workflows|query workflow catalog/u);
    const workflowSection = marker >= 0 ? systemPrompt.slice(marker) : '';
    return {
      prompt: String(line.prompt ?? ''),
      systemPromptBytes: Buffer.byteLength(systemPrompt),
      systemPromptTokensEstimate: estimateTokens(systemPrompt),
      workflowSection,
      workflowSectionBytes: Buffer.byteLength(workflowSection),
      workflowSectionTokensEstimate: estimateTokens(workflowSection),
      totalTokensEstimate: estimateTokens(systemPrompt) + estimateTokens(String(line.prompt ?? '')),
    };
  });
const defaultChatTokens = {
  tokenizer: 'fixed-4-char-estimate',
  payloadPath: path.relative(repo, payloadPath),
  sampleCount: chatPayloads.length,
  maxSystemPromptTokens: chatPayloads.length === 0 ? null : Math.max(...chatPayloads.map((entry) => entry.systemPromptTokensEstimate)),
  maxWorkflowSectionTokens: chatPayloads.length === 0 ? null : Math.max(...chatPayloads.map((entry) => entry.workflowSectionTokensEstimate)),
  maxTotalTokens: chatPayloads.length === 0 ? null : Math.max(...chatPayloads.map((entry) => entry.totalTokensEstimate)),
  targetExtraTokens: 300,
  samples: chatPayloads,
};

const runtimePath = path.join(evidence, 'a27-runtime.json');
const runtime = existsSync(runtimePath) ? JSON.parse(readFileSync(runtimePath, 'utf8')) : undefined;
const coldStart = summarize(pairs.map((pair) => pair.deltaMs));
const checks = {
  pairsComplete: pairs.length >= 20,
  coldStartP95Within50ms: coldStart.p95 <= 50,
  allCoreMetricsPass: Object.values(metrics).every((metric) => metric.pass),
  idleZeroModelRequests: idle.modelRequests === 0,
  idleZeroWorkers: idle.workers === 0,
  idleZeroPolling: idle.pollingCycles === 0,
  idleExtraHandlesZero: idle.extraHandles === 0,
  idleRssWithin10MiB: idle.rssDeltaBytes <= 10 * 1024 * 1024,
  chatPayloadSamplesPresent: chatPayloads.length > 0,
  defaultChatExtraTokensWithin300: defaultChatTokens.maxWorkflowSectionTokens !== null && defaultChatTokens.maxWorkflowSectionTokens <= 300,
  runtimeBaselinePresent: runtime?.allPassed === true,
  runtimeTaskP95Within10Pct: runtime?.checks?.p95Within10Pct === true,
  runtimeRssWithin10Pct: runtime?.checks?.rssMaxWithin10Pct === true && runtime?.checks?.rssP50Within10Pct === true,
};
const result = {
  version: 1,
  schema: 'h7-a27-slo@1',
  generatedAt: new Date().toISOString(),
  binding,
  environment: { node: process.version, platform: process.platform, arch: process.arch },
  budgets: DEFAULT_BUDGETS,
  pairs,
  coldStart,
  sampleCount: samples.length,
  metrics,
  idle,
  defaultChatTokens,
  ...(runtime === undefined ? {} : { runtimeBaseline: { baseline: runtime.baseline, current: runtime.current, comparison: runtime.comparison, checks: runtime.checks } }),
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'a27-slo.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ allPassed: result.allPassed, checks, coldStartP95: coldStart.p95, idle, maxExtraTokens: defaultChatTokens.maxWorkflowSectionTokens }, null, 2));
if (!result.allPassed) process.exitCode = 1;
