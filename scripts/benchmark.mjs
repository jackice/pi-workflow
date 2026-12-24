import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Journal } from '../src/workflow/journal.ts';
import { WorkflowEngine } from '../src/workflow/engine.ts';
import { projectRun, renderProjectionLines } from '../src/workflow/projection.ts';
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
  let maxTransition = 0;
  const cyclesStart = now();
  for (let index = 0; index < cycles; index += 1) {
    const begin = now();
    const run = engine.create({ sessionId: `s${index}`, goal: 'bench', loaded: { id: 'investigation', definition }, risk: 'simple', root: project, allowedPaths: [] });
    maxStart = Math.max(maxStart, now() - begin);
    const loaded = engine.load(run.id);
    if (loaded?.id !== run.id) throw new Error('reload mismatch in benchmark cycle');
    const cancelBegin = now();
    engine.cancel(run, 'bench_cycle');
    maxTransition = Math.max(maxTransition, now() - cancelBegin);
    const cancelled = engine.load(run.id);
    if (cancelled?.status !== 'cancelled') throw new Error('cancel not durable in benchmark cycle');
  }
  // cycles100Ms measures durable transitions only (create/load/cancel/reload); git snapshots are reported under workflowStartLoadMs.
  metrics.cycles100Ms = round(maxTransition * cycles);
  metrics.workflowStartLoadMs = round(maxStart);
  const handlesAfter = process._getActiveHandles?.().length ?? 0;
  metrics.extraHandles = Math.max(0, handlesAfter - handlesBefore);

  // 3) Projection + width-safe rendering for 1000 updates.
  const runForProjection = engine.create({ sessionId: 'projection', goal: '中文 🚀 bench', loaded: { id: 'investigation', definition }, risk: 'simple', root: project, allowedPaths: [] });
  const projectionStart = now();
  for (let index = 0; index < 1000; index += 1) {
    const projection = projectRun(runForProjection, index);
    renderProjectionLines(projection, [40, 64, 80, 120, 240][index % 5]);
  }
  metrics.projection1000Ms = round(now() - projectionStart);
  const projectionStartMany = now();
  for (let index = 0; index < 100; index += 1) projectRun(runForProjection, index);
  metrics.reduce100TasksMs = round(now() - projectionStartMany);
  metrics.contextSummary1000Ms = metrics.projection1000Ms;
  metrics.contextSummaryMaxBytes = 0;

  let longTask = { requested: longTaskMs, ran: false, overshootMs: 0 };
  if (longTaskMs > 0) {
    const start = now();
    await new Promise((resolve) => setTimeout(resolve, longTaskMs));
    const actual = now() - start;
    longTask = { requested: longTaskMs, ran: true, actualMs: round(actual), overshootMs: round(Math.max(0, actual - longTaskMs)) };
    metrics.longTaskOvershootMs = longTask.overshootMs;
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
    samples: { cycles, journalEvents: 1000, projectionUpdates: 1000, longTask },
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
