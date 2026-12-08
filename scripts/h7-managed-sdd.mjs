#!/usr/bin/env node
// H7-02 完整 managed SDD 真实模型 fixture：Serial SDD + 真实 Red/Green + 真实 fresh review。
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runSerialSdd } from '../src/execution/serial-sdd.ts';
import { rebuildPredecessorRed } from '../src/execution/red-rebuild.ts';

const args = process.argv.slice(2);
const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
if (!args.includes('--model-authorized')) {
  console.error('MODEL_AUTHORIZATION_REQUIRED');
  process.exit(3);
}
const model = value('--model') ?? 'opencode-go/deepseek-v4.1-flash';
const sourceAgent = path.resolve(value('--source-agent-dir') ?? path.join(process.env.HOME ?? '', '.pi', 'agent'));
const outDir = path.resolve(value('--out') ?? 'docs/acceptance/2026-12-08-h7/probes/managed-sdd');
const fixture = path.resolve('tests/fixtures/checks/node');
mkdirSync(outDir, { recursive: true });
const root = mkdtempSync(path.join(tmpdir(), 'h7-managed-sdd-'));
const agentDir = path.join(root, 'agent');
mkdirSync(agentDir, { recursive: true });
for (const file of ['auth.json', 'models.json']) if (existsSync(path.join(sourceAgent, file))) cpSync(path.join(sourceAgent, file), path.join(agentDir, file));
const usage = [];
let call = 0;

function runPi(name, cwd, prompt, options = {}) {
  const id = ++call;
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  try {
    const sessionDir = options.reviewer === true ? mkdtempSync(path.join(tmpdir(), 'h7-reviewer-')) : path.join(root, `sessions-${id}`);
    stdout = execFileSync('pi', ['--agent-dir', agentDir, '--session-dir', sessionDir, '--no-extensions', ...(options.reviewer === true ? ['--tools', 'read,grep,find,ls'] : []),
      '--no-context-files', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-mcp',
      '--model', model, '--mode', 'json', '-p', prompt], { cwd, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    exitCode = typeof error.status === 'number' ? error.status : 1;
    stdout = error.stdout?.toString?.() ?? String(error.stdout ?? '');
    stderr = error.stderr?.toString?.() ?? String(error.stderr ?? '');
  }
  writeFileSync(path.join(outDir, `${name}-${id}.jsonl`), stdout);
  writeFileSync(path.join(outDir, `${name}-${id}.stderr.log`), stderr);
  let cost = 0;
  let tokens = 0;
  let input = 0;
  let output = 0;
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const event = JSON.parse(line);
      if (event?.type !== 'message_end' || event?.message?.role !== 'assistant' || event.message.usage === undefined) continue;
      const u = event.message.usage;
      input += u.input ?? 0; output += u.output ?? 0; tokens += u.totalTokens ?? 0; cost += u.cost?.total ?? 0;
    } catch { /* ignore */ }
  }
  usage.push({ name, exitCode, input, output, tokens, cost });
  return { stdout, stderr, exitCode, text: stdout };
}

function repo(name, files = {}) {
  const dir = path.join(root, name);
  cpSync(fixture, dir, { recursive: true });
  for (const [relative, content] of Object.entries(files)) writeFileSync(path.join(dir, relative), content);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'h7@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'H7'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  return dir;
}

const addCheck = (id) => ({ id, argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } });
const multiplyCheck = (id) => ({ id, argv: ['node', 'multiply.test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js', 'multiply.test.mjs'], regression: { id: 'multiply', expectedFailure: 'MULTIPLY_MISSING', testInputs: ['multiply.test.mjs'] } });
const integration = { id: 'integration', argv: ['node', 'all-tests.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs', 'multiply.test.mjs'] };

function parseReview(stdout) {
  const events = [];
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    try { events.push(JSON.parse(line)); } catch { /* ignore */ }
  }
  for (const event of events.reverse()) {
    if (event?.type !== 'message_end' || event?.message?.role !== 'assistant') continue;
    const text = (event.message.content ?? []).filter((part) => part?.type === 'text').map((part) => part.text).join('');
    const match = text.match(/\{[\s\S]*\}/);
    if (match === null) continue;
    try {
      const report = JSON.parse(match[0]);
      if (report?.version !== 1) continue;
      if (report?.verdict !== 'pass' && report?.verdict !== 'fail') continue;
      if (typeof report.summary !== 'string' || !Array.isArray(report.findings)) continue;
      return { verdict: report.verdict, dimensions: report.dimensions ?? {}, schemaValid: true };
    } catch { /* keep looking */ }
  }
  return undefined;
}

function reviewPrompt(task, digest) {
  return [
    `You are an independent reviewer for task ${task.id}.`,
    `Review package digest: ${digest}.`,
    'Inspect the current repository diff and judged whether the task is correctly implemented; do not modify files.',
    'Return ONLY a JSON object with keys: version:1, verdict ("pass" or "fail"), dimensions {spec:"pass"|"fail",quality:"pass"|"fail"}, summary (string), findings (array).',
  ].join('\n');
}

async function runFixture(name, tasks, checks, allowedPaths, prompts, integrationCheck) {
  const dir = repo(name);
  let reviewId = 0;
  const result = await runSerialSdd({
    root: dir,
    tasks: tasks.map((task, index) => ({ task, redCheck: checks[index].red, greenCheck: checks[index].green })),
    allowedPaths,
    ports: {
      async implement({ task, phase }) {
        const response = runPi(`${name}-${task.id}-${phase}`, dir, prompts[task.id][phase]);
        if (response.exitCode !== 0) return { cleanup: 'unknown' };
        return { cleanup: 'confirmed', evidenceRef: `model:${task.id}:${phase}` };
      },
      async packageFor({ task }) {
        const diff = execFileSync('git', ['-C', dir, 'diff', 'HEAD', '--'], { encoding: 'utf8' });
        const digest = (await import('node:crypto')).createHash('sha256').update(`${task.id}\n${diff}`).digest('hex');
        return { ref: `package-${task.id}`, digest };
      },
      async review({ task, package: pkg }) {
        reviewId += 1;
        const response = runPi(`${name}-${task.id}-review`, dir, reviewPrompt(task, pkg.digest), { reviewer: true });
        const report = parseReview(response.text);
        return {
          fresh: true, reused: false, cleanup: response.exitCode === 0 ? 'confirmed' : 'unknown',
          verdict: report?.verdict === 'pass' ? 'pass' : 'fail', schemaValid: report !== undefined,
          attempt: { runId: `${name}-review-${reviewId}`, attemptId: `attempt-${reviewId}` },
        };
      },
      async rebuildSuccessorRed(input) {
        const temp = path.join(agentDir, 'red-rebuild', `${name}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
        const rebuilt = await rebuildPredecessorRed({ repoRoot: dir, baseOid: input.baseOid, tempWorktree: temp, productionFiles: input.productionFiles, testFiles: input.testFiles, check: input.check });
        return { exitCode: rebuilt.red.exitCode, cleanup: rebuilt.cleanup, currentTreeUnchanged: rebuilt.currentTreeUnchanged, stderr: rebuilt.red.stderr };
      },
      integrationCheck,
      async finalReview({ packages }) {
        const acceptance = tasks.map((entry) => `${entry.id}: ${entry.acceptance.join('; ')}`).join(' | ');
        const response = runPi(`${name}-final-review`, dir, `You are an independent final reviewer. Required task acceptance: ${acceptance}. Inspect the current repository diff and verify these requirements. Return ONLY a JSON object with version:1, verdict (pass/fail), dimensions {spec,quality}, summary, findings.`, { reviewer: true });
        const report = parseReview(response.text);
        return { fresh: true, reused: false, cleanup: response.exitCode === 0 ? 'confirmed' : 'unknown', verdict: report?.verdict === 'pass' ? 'pass' : 'fail', schemaValid: report !== undefined, attempt: { runId: `${name}-final`, attemptId: 'final' } };
      },
    },
  });
  return { name, dir, status: result.status, reasons: result.reasons, completed: result.completed, evidence: Object.fromEntries(Object.entries(result.evidence).map(([key, value]) => [key, { red: { exitCode: value.red.exitCode, stderr: value.red.stderr, stderrHash: value.red.stderrHash }, green: { exitCode: value.green.exitCode, stderr: value.green.stderr } }])) };
}

const taskA = { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'], status: 'pending', round: 1, evidenceIds: [] };
const taskB = { id: 'task-b', title: 'add multiply', briefRef: 'brief-b', briefDigest: 'b'.repeat(64), acceptance: ['multiply.test.mjs passes'], dependencies: ['task-a'], ownedPaths: ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], checkIds: ['multiply'], status: 'pending', round: 1, evidenceIds: [] };

const results = [];
try {
  results.push(await runFixture('feature-simple', [taskA], [{ red: addCheck('add-red'), green: addCheck('add-green') }], ['calc.js'], {
    'task-a': {
      red: 'Read test.mjs and run node test.mjs. Do not edit any file. Reply DONE after confirming it fails.',
      green: 'Fix calc.js so add(a,b) returns the sum. Do not modify test.mjs. Run node test.mjs and reply DONE when it passes.',
    },
  }, addCheck('feature-integration')));
  results.push(await runFixture('complex-two-task', [taskA, taskB], [{ red: addCheck('add-red'), green: addCheck('add-green') }, { red: multiplyCheck('multiply-red'), green: multiplyCheck('multiply-green') }], ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], {
    'task-a': {
      red: 'Read test.mjs and run node test.mjs. Do not edit any file. Reply DONE after confirming it fails.',
      green: 'Fix calc.js so add(a,b) returns the sum. Do not modify test.mjs. Run node test.mjs and reply DONE when it passes.',
    },
    'task-b': {
      red: 'Create multiply.test.mjs and all-tests.mjs. multiply.test.mjs must have exactly this structure: import assert from "node:assert/strict"; import * as calc from "./calc.js"; try { assert.equal(calc.add(2, 3), 5, "PREDECESSOR_ADD_NOT_RESTORED"); assert.equal(typeof calc.multiply, "function", "MULTIPLY_MISSING"); assert.equal(calc.multiply(3, 4), 12); assert.equal(calc.multiply(2, 5), 10); console.log("multiply pass"); } catch (error) { console.error(String(error.message)); process.exitCode = 1; }. all-tests.mjs must contain exactly: await import("./test.mjs"); await import("./multiply.test.mjs"); Do not edit calc.js yet. Run node multiply.test.mjs to confirm it fails with an assertion, then reply DONE.',
      green: 'Add and export multiply(a,b) to calc.js. Do not modify any test file. Run node multiply.test.mjs and reply DONE when it passes.',
    },
  }, integration));
  const report = { version: 1, schema: 'h7-managed-sdd@1', model, authorized: true, usage, results, ok: results.every((result) => result.status === 'completed'), totalCost: usage.reduce((sum, item) => sum + item.cost, 0), generatedAt: new Date().toISOString() };
  writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, results: results.map((result) => ({ name: result.name, status: result.status, reasons: result.reasons, completed: result.completed })), totalCost: report.totalCost }, null, 2));
  process.exit(report.ok ? 0 : 1);
} finally {
  rmSync(root, { recursive: true, force: true });
}
