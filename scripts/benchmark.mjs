import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Journal } from '../src/workflow/journal.ts';
import { WorkflowEngine } from '../src/workflow/engine.ts';
import { projectRun, ProjectionState, renderProjectionLines, buildContextSummary } from '../src/workflow/projection.ts';
import { runCheck } from '../src/workflow/check-runner.ts';
import { evaluateBudget } from '../src/workflow/performance.ts';
import { parseWorkflowYaml } from '../src/workflow/yaml.ts';
import { validateWorkflowDefinition } from '../src/workflow/schema.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}
const outDir = path.resolve(arg('--out-dir', path.join(repo, 'artifacts', 'perf')));
const baselinePath = arg('--baseline', path.join(repo, 'performance-budget.json'));
const cycles = Number(arg('--cycles', '100'));
const longTaskMs = Number(arg('--long-task-ms', '0'));
const persist = args.includes('--persist');
const budget = JSON.parse(readFileSync(path.resolve(baselinePath), 'utf8'));
const now = () => performance.now();
const round = (value) => Math.round(value * 1000) / 1000;
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const root = mkdtempSync(path.join(tmpdir(), 'r5-bench-'));
const metrics = {};
try {
  // 1) Journal durable append + replay 1000 records (fsync on).
  const journalDir = path.join(root, 'journal');
  const journal = new Journal(journalDir);
  const appendStart = now();
  for (let index = 0; index < 1000; index += 1) journal.append({ type: 'BENCH', index, payload: 'x'.repeat(64) }, { index });
  metrics.journalAppend1000Ms = round(now() - appendStart);
  const replayStart = now();
  const records = journal.replay();
  metrics.journalReplay1000Ms = round(now() - replayStart);
  if (records.length !== 1000) throw new Error(`journal replay expected 1000 records, got ${records.length}`);

  // 2) 100 start/cancel/reload cycles with durable state.
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...gitArgs) => execFileSync('git', ['-C', project, ...gitArgs], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r5@example.test'); git('config', 'user.name', 'R5');
  writeFileSync(path.join(project, 'README.md'), 'bench\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.join(repo, 'workflows', 'investigation.yaml'), 'utf8')));
  const engine = new WorkflowEngine({ agentDir });
  const handlesBefore = process._getActiveHandles?.().length ?? 0;
  let maxStart = 0;
  const durableCyclesStart = now();
  const durableCycleRuns = [];
  for (let index = 0; index < cycles; index += 1) {
    const begin = now();
    const run = engine.create({ sessionId: `s${index}`, goal: 'bench', loaded: { id: 'investigation', definition }, risk: 'simple', root: project, allowedPaths: [] });
    maxStart = Math.max(maxStart, now() - begin);
    const loaded = engine.load(run.id);
    if (loaded?.id !== run.id) throw new Error('reload mismatch in benchmark cycle');
    engine.cancel(run, 'bench_cycle');
    const cancelled = engine.load(run.id);
    if (cancelled?.status !== 'cancelled') throw new Error('cancel not durable in benchmark cycle');
    if (index === 0) durableCycleRuns.push(run);
  }
  const durableCyclesMs = round(now() - durableCyclesStart);
  metrics.workflowStartLoadMs = round(maxStart);
  metrics.durableCycles100Ms = durableCyclesMs;
  // cycles100Ms retains the legacy in-memory reducer/projection cycle definition; durable run cycles are reported separately.
  const inMemoryCycleStart = now();
  const cycleState = new ProjectionState();
  const cycleProjectionBase = projectRun(durableCycleRuns[0] ?? engine.create({ sessionId: 'cycle-base', goal: 'bench', loaded: { id: 'investigation', definition }, risk: 'simple', root: project, allowedPaths: [] }), 0);
  for (let index = 0; index < cycles; index += 1) {
    const startedProjection = { ...cycleProjectionBase, status: index % 2 === 0 ? 'running' : 'cancelled', revision: index * 4 };
    cycleState.apply(startedProjection, index * 4 + 1);
    cycleState.clear();
    cycleState.apply(cycleProjectionBase, index * 4 + 2);
  }
  metrics.cycles100Ms = round(now() - inMemoryCycleStart);
  const durableTransitionSamples = [];
  const transitionJournal = new Journal(path.join(root, 'transition'));
  for (let index = 0; index < 20; index += 1) {
    const begin = now();
    transitionJournal.append({ type: 'TRANSITION', index });
    durableTransitionSamples.push(now() - begin);
  }
  const sortedSamples = [...durableTransitionSamples].sort((left, right) => left - right);
  metrics.durableTransitionP95Ms = round(sortedSamples[Math.min(sortedSamples.length - 1, Math.ceil(sortedSamples.length * 0.95) - 1)] ?? 0);
  const handlesAfter = process._getActiveHandles?.().length ?? 0;
  metrics.extraHandles = Math.max(0, handlesAfter - handlesBefore);

  // 3) Projection + width-safe rendering for 1000 updates and a 100-task state reduction.
  const runForProjection = engine.create({ sessionId: 'projection', goal: '中文 🚀 bench', loaded: { id: 'investigation', definition }, risk: 'simple', root: project, allowedPaths: [] });
  const projectionStart = now();
  const projectionState = new ProjectionState();
  for (let index = 0; index < 1000; index += 1) {
    const projection = projectRun(runForProjection, index, { selection: `cycle-${index % 2 === 0 ? 'start' : 'reload'}`, executionConstraint: 'default' });
    projectionState.apply(projection, index);
    renderProjectionLines(projection, [40, 64, 80, 120, 240][index % 5]);
  }
  metrics.projection1000Ms = round(now() - projectionStart);
  const taskRun = { ...runForProjection, taskBindings: Array.from({ length: 100 }, (_, index) => ({ taskId: `t${index}`, stageId: 'implement', checkDigests: {}, inputDigests: {}, manifestDigest: '0'.repeat(64) })), cursor: { ...runForProjection.cursor, taskIndex: 100 } };
  const projectionStartMany = now();
  for (let index = 0; index < 100; index += 1) projectRun(taskRun, index);
  metrics.reduce100TasksMs = round(now() - projectionStartMany);
  const contextStart = now();
  let maxContextBytes = 0;
  for (let index = 0; index < 50; index += 1) {
    const context = buildContextSummary(runForProjection, budget.contextSummaryMaxBytes ?? 8192, 120);
    maxContextBytes = Math.max(maxContextBytes, context.bytes);
  }
  metrics.contextSummary1000Ms = round((now() - contextStart) / 50);
  metrics.contextSummaryMaxBytes = maxContextBytes;

  let longTask = { requested: longTaskMs, ran: false, overshootMs: 0 };
  if (longTaskMs > 0) {
    const longDir = path.join(root, 'long-task');
    mkdirSync(path.join(longDir, 'test'), { recursive: true });
    writeFileSync(path.join(longDir, 'test', 'long.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nconst ms = ${longTaskMs};\nawait new Promise((resolve) => setTimeout(resolve, ms));\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/long.tap', 'TAP version 13\\nok 1 - long task completed\\n1..1\\n');\nconsole.log('TAP version 13\\nok 1 - long task completed\\n1..1');\n`);
    const definitionLong = { id: 'long', argv: ['node', 'test/long.mjs'], cwd: '.', timeoutMs: longTaskMs + 60000, expectedExitCodes: [0], purpose: 'smoke', phase: 'integration', dispatchInputs: ['test/long.mjs'], report: { format: 'tap', path: '.test-output/long.tap', expectedCase: 'long task completed' } };
    const start = now();
    const evidence = await runCheck({ definition: definitionLong, root: longDir });
    const actual = now() - start;
    const passed = evidence.exitCode === 0 && evidence.cleanup === 'confirmed' && !evidence.timedOut;
    longTask = { requested: longTaskMs, ran: true, actualMs: round(actual), overshootMs: round(Math.max(0, actual - longTaskMs)), exitCode: evidence.exitCode, cleanup: evidence.cleanup, passed };
    metrics.longTaskOvershootMs = longTask.overshootMs;
    if (!passed) throw new Error(`long task failed: ${JSON.stringify(longTask)}`);
  }
  const evaluation = evaluateBudget(metrics, budget);
  const result = {
    version: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cwd: repo,
      baselinePath: path.resolve(baselinePath),
      baselineSha256: sha256File(path.resolve(baselinePath)),
      piWorkflowCommit: (() => { try { return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })(),
    },
    samples: { cycles, journalEvents: 1000, projectionUpdates: 1000, durableCyclesMs: metrics.durableCycles100Ms, durableTransitionP95Ms: metrics.durableTransitionP95Ms, contextSummaryBytes: metrics.contextSummaryMaxBytes, longTask },
    metrics,
    evaluation,
  };
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'benchmark-result.json');
  writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  const longTaskFile = path.join(outDir, 'long-task-result.json');
  writeFileSync(longTaskFile, `${JSON.stringify({ requested: longTaskMs, ...longTask, generatedAt: new Date().toISOString() }, null, 2)}\n`);
  if (persist) { /* output already written; flag kept for harness compatibility */ }
  if (!evaluation.ok) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
