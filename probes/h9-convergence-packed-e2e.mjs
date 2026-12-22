#!/usr/bin/env node
// H9 convergence packed E2E: independent agentDir + real Pi RPC + packed workflow/subagents/gate bundles + faux provider.
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const outDir = path.resolve(process.env.H9_OUT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/packed-e2e'));
const workflowRepo = path.resolve(repo);
const subagentsRepo = path.resolve(repo, '../pi-subagents');
const gateRepo = path.resolve(repo, '../pi-approval-gate');
const packRoot = mkdtempSync(path.join(tmpdir(), 'h9-packages-'));
const packPackage = (name, dir) => {
  const output = execFileSync('npm', ['pack', '--pack-destination', packRoot, '--silent'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const tarball = output.trim().split('\n').at(-1);
  if (tarball === undefined || !tarball.endsWith('.tgz')) throw new Error(`PACK_FAILED:${name}:${output}`);
  const target = path.join(packRoot, `${name}-extract`);
  mkdirSync(target, { recursive: true });
  execFileSync('tar', ['-xzf', path.join(packRoot, tarball), '-C', target]);
  const packageDir = path.join(target, 'package');
  return { name, tarball: path.join(packRoot, tarball), tarballSha256: sha256(readFileSync(path.join(packRoot, tarball))), packageDir };
};
const packedWorkflow = packPackage('workflow', workflowRepo);
const packedSubagents = packPackage('subagents', subagentsRepo);
const packedGate = packPackage('gate', gateRepo);
const workflowBundle = path.join(packedWorkflow.packageDir, 'bundle/index.js');
const subagentsBundle = path.join(packedSubagents.packageDir, 'bundle/index.js');
const gateBundle = path.join(packedGate.packageDir, 'index.ts');
for (const [dir, source] of [[packedWorkflow.packageDir, path.join(workflowRepo, 'node_modules')], [packedSubagents.packageDir, path.join(subagentsRepo, 'node_modules')], [packedGate.packageDir, path.join(gateRepo, 'node_modules')]]) {
  if (existsSync(source) && !existsSync(path.join(dir, 'node_modules'))) {
    try { execFileSync('ln', ['-s', source, path.join(dir, 'node_modules')]); } catch { /* optional */ }
  }
}
const piBin = process.env.H9_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.H1_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const parentProbe = path.join(repo, 'probes/h9-convergence-parent-probe.mjs');
const childProvider = path.join(repo, 'probes/h9-convergence-child-provider.mjs');
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function sha256(value) { return createHash('sha256').update(value).digest('hex'); }

const checksAdd = {
  add: { id: 'add', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } },
  integration: { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs'] },
};
const checksComplex = {
  add: checksAdd.add,
  multiply: { id: 'multiply', argv: ['node', 'multiply.test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js', 'multiply.test.mjs'], report: { format: 'json', path: '.test-output/multiply.json', expectedCase: 'multiply-positive' }, regression: { id: 'multiply', expectedFailure: 'MULTIPLY_MISSING', testInputs: ['multiply.test.mjs'] } },
  integration: { id: 'integration', argv: ['node', 'all-tests.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs', 'multiply.test.mjs'] },
};

function makeRepo(name) {
  const dir = mkdtempSync(path.join(tmpdir(), `h9-conv-${name}-`));
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(dir, '.gitignore'), '.test-output/\n');
  writeFileSync(path.join(dir, 'calc.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(path.join(dir, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); console.log(JSON.stringify({ case: 'add-positive', status: 'pass' })); } catch (error) { report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); console.error(JSON.stringify({ case: 'add-positive', status: 'fail', message: String(error.message) })); process.exitCode = 1; }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\n");
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, '-c', 'user.email=h9@example.com', '-c', 'user.name=H9', 'commit', '-qm', 'base']);
  return dir;
}

function prepareAgentDir(name, checks) {
  const dir = mkdtempSync(path.join(tmpdir(), `h9-agent-${name}-`));
  mkdirSync(path.join(dir, 'workflows'), { recursive: true });
  writeFileSync(path.join(dir, 'workflows', 'checks.json'), JSON.stringify(checks, null, 2));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  mkdirSync(path.join(dir, 'agents'), { recursive: true });
  writeFileSync(path.join(dir, 'agents', 'implementer.md'), '---\nname: implementer\ndescription: H9 fixture implementer\ntools: read, grep, find, ls, edit, write\nmodel: faux-conv/conv-1\n---\nImplement only the requested files.\n');
  writeFileSync(path.join(dir, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: H9 fixture reviewer\ntools: read, grep, find, ls\nmodel: faux-conv/conv-1\n---\nReview only.\n');
  const fakeReview = path.join(dir, 'fake-review-pi.mjs');
  writeFileSync(fakeReview, `#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nconst prompt = process.argv.join(' ');\nif (process.env.H9_REVIEW_LOG) appendFileSync(process.env.H9_REVIEW_LOG, JSON.stringify({ prompt: prompt.slice(0, 300) }) + '\\n');\nconst isDoc = /for a (spec|writing|investigation) artifact/i.test(prompt);\nconsole.log(JSON.stringify({ version: 1, verdict: 'pass', dimensions: isDoc ? { spec: 'pass', quality: 'not_applicable' } : { spec: 'pass', quality: 'pass' }, summary: 'fixture review pass', findings: [] }));\n`);
  chmodSync(fakeReview, 0o755);
  return { dir, fakeReview };
}

function rpcFor(agentDir, cwd, name, fakeReview) {
  const logFile = path.join(agentDir, 'h9-events.jsonl');
  const childLog = path.join(agentDir, 'h9-child.jsonl');
  const reviewLog = path.join(agentDir, 'h9-review.jsonl');
  const child = spawn(piBin, [
    '--mode', 'rpc', '--agent-dir', agentDir, '--session-dir', path.join(agentDir, 'sessions'),
    '--model', 'faux-conv/conv-1', '--tools', 'workflow,task',
    '-e', parentProbe, '-e', gateBundle, '-e', workflowBundle, '-e', subagentsBundle,
  ], {
    cwd,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      PI_WORKFLOW_ANNOTATE: 'off',
      H1_PI_AI: piAi,
      H9_LOG: logFile,
      H3_CHILD_LOG: childLog,
      H9_REVIEW_LOG: reviewLog,
      H9_REVIEW_FAIL_FIRST: name === 'standard' ? '1' : '0',
      H9_REVIEW_STATE: path.join(agentDir, 'h9-review-state.json'),
      PI_SUBAGENTS_TEST_HOOKS: '1',
      PI_SUBAGENTS_TEST_PROVIDER_MODULE: childProvider,
      PI_BIN: fakeReview,
      PI_WORKFLOW_REVIEW_MODEL: 'fake-model',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  const notes = [];
  const events = [];
  let buffer = '';
  let stderr = '';
  const write = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
  const onLine = (line) => {
    if (line.trim().length === 0) return;
    let record;
    try { record = JSON.parse(line); } catch { return; }
    events.push(record);
    if (record.type === 'response' && typeof record.id === 'string') {
      const resolve = pending.get(record.id);
      if (resolve !== undefined) { pending.delete(record.id); resolve(record); }
    }
    if (record.type === 'extension_ui_request') {
      if (record.method === 'confirm') write({ type: 'extension_ui_response', id: record.id, confirmed: true });
      else if (record.method === 'select') write({ type: 'extension_ui_response', id: record.id, value: record.options?.[0] });
      else if (record.method === 'input' || record.method === 'editor') write({ type: 'extension_ui_response', id: record.id, value: 'yes' });
      if (record.method === 'notify') notes.push(String(record.message ?? ''));
    }
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (;;) {
      const index = buffer.indexOf('\n');
      if (index < 0) break;
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 1); onLine(line);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const command = (type, payload, timeout = 180000) => new Promise((resolve, reject) => {
    const id = `${type}-${Math.random().toString(36).slice(2)}`;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type} timeout`)); }, timeout);
    pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
    write({ id, type, ...payload });
  });
  const stop = async () => {
    try { child.stdin.end(); } catch { /* ignore */ }
    await sleep(300);
    if (child.exitCode === null) child.kill('SIGTERM');
    await sleep(300);
    if (child.exitCode === null) child.kill('SIGKILL');
  };
  return { child, command, notes, events, write, stop, get stderr() { return stderr; }, get logs() { return { logFile, childLog, reviewLog }; } };
}

function runOf(agentDir) {
  const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
  if (!existsSync(runsRoot)) return undefined;
  const runIds = readdirSync(runsRoot).sort();
  for (const runId of runIds.reverse()) {
    const file = path.join(runsRoot, runId, 'state.json');
    if (!existsSync(file)) continue;
    try { return { runId, runDir: path.join(runsRoot, runId), state: JSON.parse(readFileSync(file, 'utf8')).state }; } catch { /* retry */ }
  }
  return undefined;
}

async function waitForState(agentDir, label, predicate, timeout = 180000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = runOf(agentDir);
    if (last !== undefined && predicate(last.state, last)) return last;
    await sleep(150);
  }
  throw new Error(`WAIT_STATE_TIMEOUT:${label}:${JSON.stringify(last?.state?.status)}:${JSON.stringify(last?.state?.blockReason)}:${JSON.stringify(last?.state?.cursor)}`);
}

async function waitTurn(rpc, before) {
  const started = Date.now();
  while (Date.now() - started < 180000) {
    if (rpc.events.filter((event) => event.type === 'agent_settled').length > before) break;
    await sleep(100);
  }
  // 等待 handoff wake / 嵌套任务完成后 event 静默。
  let lastCount = rpc.events.length;
  for (let index = 0; index < 30; index += 1) {
    await sleep(400);
    if (rpc.events.length === lastCount) break;
    lastCount = rpc.events.length;
  }
}

async function action(rpc, args) {
  const before = rpc.events.filter((event) => event.type === 'agent_settled').length;
  const nonce = `conv${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const response = await rpc.command('prompt', { message: `CONV_ACTION:${nonce}:${JSON.stringify(args)}`, streamingBehavior: 'followUp' }, 180000);
  if (response?.success !== true) throw new Error(`PROMPT_FAILED:${JSON.stringify(response)}`);
  await waitTurn(rpc, before);
}

async function approve(rpc) {
  await rpc.command('prompt', { message: '/workflow approve' }, 60000);
  await sleep(500);
}

async function runScenario(name, kind) {
  const root = makeRepo(name);
  const checks = kind === 'complex' ? checksComplex : checksAdd;
  const { dir: agentDir, fakeReview } = prepareAgentDir(name, checks);
  const rpc = rpcFor(agentDir, root, name, fakeReview);
  const result = { name, kind, status: 'failed', reasons: [], actions: [] };
  const trace = (label) => { result.actions.push({ label, run: runOf(agentDir)?.state?.cursor, status: runOf(agentDir)?.state?.status }); };
  try {
    await sleep(600);
    const startMessage = kind === 'complex' ? '/workflow start --risk complex conv feature' : '/workflow start conv feature';
    const start = await rpc.command('prompt', { message: startMessage, streamingBehavior: 'followUp' }, 60000);
    if (start?.success !== true) throw new Error(`START_FAILED:${JSON.stringify(start)}`);
    await waitForState(agentDir, 'start', (state) => state !== undefined, 10000);
    await action(rpc, { action: 'submit_scope', content: 'scope: solve add and multiply', paths: ['**'] });
    await approve(rpc);
    trace('scope');
    if (kind === 'complex') {
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, 'spec', (state) => state.cursor.stageId === 'spec');
      await action(rpc, { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
      await action(rpc, { action: 'review', reviewer: 'primary' });
      await action(rpc, { action: 'review', reviewer: 'independent' });
      await action(rpc, { action: 'submit_artifact', kind: 'spec', content: '# Spec\nAdd and multiply.\n' });
      await approve(rpc);
      for (const [label, stage] of [['spec-review', 'spec-review'], ['spec-approval', 'spec-approval'], ['plan', 'plan']]) {
        await action(rpc, { action: 'advance' });
        await waitForState(agentDir, label, (state) => state.cursor.stageId === stage);
      }
      await action(rpc, { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
      await action(rpc, { action: 'review', reviewer: 'primary' });
      await action(rpc, { action: 'review', reviewer: 'independent' });
      await action(rpc, { action: 'submit_artifact', kind: 'plan', content: '# Plan\n1. add\n2. multiply\n' });
      await approve(rpc);
      await action(rpc, { action: 'submit_tasks', tasks: [
        { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] },
        { id: 'task-b', title: 'add multiply', briefRef: 'brief-b', briefDigest: 'b'.repeat(64), acceptance: ['multiply.test.mjs passes'], dependencies: ['task-a'], ownedPaths: ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], checkIds: ['multiply'] },
      ] });
      await approve(rpc);
      for (const [label, stage] of [['plan-review', 'plan-review'], ['plan-approval', 'plan-approval'], ['implement', 'implement']]) {
        await action(rpc, { action: 'advance' });
        await waitForState(agentDir, label, (state) => state.cursor.stageId === stage);
      }
      trace('plan-approval');
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, 'implement-done', (state) => state.cursor.stageId === 'verify', 240000);
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, 'final-review', (state) => state.cursor.stageId === 'final-review');
      await action(rpc, { action: 'advance' });
      const completed = await waitForState(agentDir, 'completed', (state) => state.status === 'completed', 240000);
      result.runId = completed.runId;
      result.playbookId = completed.state.playbookId;
      result.risk = completed.state.risk;
      result.status = completed.state.status;
    } else {
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, 'implement', (state) => state.cursor.stageId === 'implement');
      await action(rpc, { action: 'submit_artifact', kind: 'plan', content: '# Short Plan\nFix add.\n' });
      await approve(rpc);
      await action(rpc, { action: 'submit_tasks', tasks: [{ id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] }] });
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, 'verify', (state) => state.cursor.stageId === 'verify', 240000);
      await action(rpc, { action: 'advance' });
      const completed = await waitForState(agentDir, 'completed', (state) => state.status === 'completed', 240000);
      result.runId = completed.runId;
      result.playbookId = completed.state.playbookId;
      result.risk = completed.state.risk;
      result.status = completed.state.status;
    }
    const run = runOf(agentDir);
    if (run === undefined) throw new Error('RUN_NOT_FOUND');
    const files = ['delivery-receipt.json', 'final-review.json', 'regression.json', 'snapshot.json', 'report.json'];
    result.files = Object.fromEntries(files.map((file) => [file, existsSync(path.join(run.runDir, file))]));
    result.reviewCalls = existsSync(rpc.logs.reviewLog) ? readFileSync(rpc.logs.reviewLog, 'utf8').split('\n').filter(Boolean).length : 0;
    result.childReviewPrompts = existsSync(rpc.logs.childLog) ? readFileSync(rpc.logs.childLog, 'utf8').split('\n').filter((line) => line.includes('review')).length : 0;
    const childEvents = existsSync(rpc.logs.childLog) ? readFileSync(rpc.logs.childLog, 'utf8').split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
    result.reviewFailures = childEvents.filter((event) => event.event === 'child_review' && event.verdict === 'fail').length;
    result.reviewPasses = childEvents.filter((event) => event.event === 'child_review' && event.verdict === 'pass').length;
    result.reviewRepairObserved = (result.reviewFailures ?? 0) > 0 && (result.reviewPasses ?? 0) > 0;
    result.status = run.state.status;
    result.passed = run.state.status === 'completed' && files.every((file) => result.files[file] === true) && run.state.tasks.every((task) => task.status === 'done') && (name !== 'standard' || result.reviewRepairObserved === true);
    if (!result.passed) result.reasons.push(`STATE:${run.state.status}:${run.state.blockReason ?? ''}`);
  } catch (error) {
    result.reasons.push(error instanceof Error ? error.message : String(error));
    result.notes = rpc.notes.slice(-40);
    result.stderr = rpc.stderr.slice(-4000);
  } finally {
    try { await rpc.command('prompt', { message: '/workflow off' }, 30000); } catch { /* ignore */ }
    await rpc.stop();
    result.artifactDir = agentDir;
    rmSync(root, { recursive: true, force: true });
  }
  return result;
}

const results = [];
if (process.env.H9_ONLY !== 'complex') results.push(await runScenario('standard', 'standard'));
if (process.env.H9_ONLY !== 'standard') results.push(await runScenario('complex', 'complex'));
const sourceCommit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const sourceDirty = execFileSync('git', ['-C', repo, 'status', '--porcelain', '--', 'index.ts', 'src', 'package.json', 'probes', 'workflows'], { encoding: 'utf8' }).trim();
const report = {
  version: 1,
  schema: 'h9-convergence-packed-e2e@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { workflowLoaded: true }),
  sourceCommit,
  sourceDirty: sourceDirty.length > 0,
  bundles: {
    workflow: { tarball: path.basename(packedWorkflow.tarball), tarballSha256: packedWorkflow.tarballSha256, path: workflowBundle, sha256: sha256(readFileSync(workflowBundle)) },
    subagents: { tarball: path.basename(packedSubagents.tarball), tarballSha256: packedSubagents.tarballSha256, path: subagentsBundle, sha256: sha256(readFileSync(subagentsBundle)) },
    gate: { tarball: path.basename(packedGate.tarball), tarballSha256: packedGate.tarballSha256, path: gateBundle, sha256: sha256(readFileSync(gateBundle)) },
  },
  results,
  allPassed: results.every((entry) => entry.passed === true),
};
 writeFileSync(path.join(outDir, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
rmSync(packRoot, { recursive: true, force: true });
console.log(JSON.stringify({ allPassed: report.allPassed, results: results.map((entry) => ({ name: entry.name, passed: entry.passed, status: entry.status, reasons: entry.reasons, reviewCalls: entry.reviewCalls, childReviewPrompts: entry.childReviewPrompts, reviewFailures: entry.reviewFailures, reviewPasses: entry.reviewPasses, reviewRepairObserved: entry.reviewRepairObserved })) }, null, 2));
if (!report.allPassed) process.exitCode = 1;
