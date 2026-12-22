// H7-02 production-path real-model fixture driver: deterministic faux parent + real implementer/reviewer agents.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const candidateBundles = resolveCandidateBundles(repo);
const scenario = process.argv[2] ?? process.env.H7_SCENARIO ?? 'feature-simple';
const childModel = process.env.H7_MODEL ?? 'zkdn-ds-proxy/deepseek-v4.1-flash';
const evidenceRoot = path.resolve(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'));
const outName = process.env.H7_OUT_NAME ?? (scenario === 'feature-simple' ? 'd2-feature' : scenario === 'feature-complex' ? 'd2-complex' : scenario === 'bug-fix-standard' ? 'd2-bug' : scenario);
const outDir = path.join(evidenceRoot, outName);
mkdirSync(outDir, { recursive: true });
const productionAgent = process.env.PI_PRODUCTION_AGENT_DIR ?? path.join(process.env.HOME ?? '', '.pi', 'agent');
const workflowBundle = process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle;
const subagentsBundle = process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle;
const gateBundle = process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle;
const parentProbe = path.join(repo, 'probes/h9-convergence-parent-probe.mjs');
const piBin = process.env.H7_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.H1_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const checksAdd = {
  add: { id: 'add', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } },
  integration: { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs'] },
};
const checksComplex = {
  add: checksAdd.add,
  multiply: { id: 'multiply', argv: ['node', 'multiply.test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js', 'multiply.test.mjs'], report: { format: 'json', path: '.test-output/multiply.json', expectedCase: 'multiply-positive' }, regression: { id: 'multiply', expectedFailure: 'multiply', testInputs: ['multiply.test.mjs'] } },
  integration: { id: 'integration', argv: ['node', 'all-tests.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs', 'multiply.test.mjs'] },
};

function makeRepo(name) {
  const dir = mkdtempSync(path.join(tmpdir(), `h7-prod-${name}-`));
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(dir, '.gitignore'), '.test-output/\n');
  writeFileSync(path.join(dir, 'calc.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(path.join(dir, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); console.log(JSON.stringify({ case: 'add-positive', status: 'pass' })); } catch (error) { report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); console.error(JSON.stringify({ case: 'add-positive', status: 'fail', message: String(error.message) })); process.exitCode = 1; }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\n");
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, '-c', 'user.email=h7@example.com', '-c', 'user.name=H7', 'commit', '-qm', 'base']);
  return dir;
}

function prepareAgentDir(name, checks) {
  const dir = mkdtempSync(path.join(tmpdir(), `h7-prod-agent-${name}-`));
  mkdirSync(path.join(dir, 'workflows'), { recursive: true });
  writeFileSync(path.join(dir, 'workflows', 'checks.json'), JSON.stringify(checks, null, 2));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  for (const file of ['auth.json', 'models.json', 'models-store.json']) {
    if (existsSync(path.join(productionAgent, file))) cpSync(path.join(productionAgent, file), path.join(dir, file));
  }
  mkdirSync(path.join(dir, 'agents'), { recursive: true });
  writeFileSync(path.join(dir, 'agents', 'implementer.md'), `---\nname: implementer\ndescription: H7 fixture implementer\ntools: read, grep, find, ls, edit, write\nmodel: ${childModel}\n---\nImplement only the requested files and report actual results.\n`);
  writeFileSync(path.join(dir, 'agents', 'reviewer.md'), `---\nname: reviewer\ndescription: H7 fixture reviewer\ntools: read, grep, find, ls\nmodel: ${childModel}\n---\nReview only. Return ONLY the requested JSON.\n`);
  return dir;
}

function rpcFor(agentDir, cwd) {
  const logFile = path.join(agentDir, 'h7-events.jsonl');
  const child = spawn(piBin, [
    '--mode', 'rpc', '--agent-dir', agentDir, '--session-dir', path.join(agentDir, 'sessions'),
    '--model', 'faux-conv/conv-1', '--tools', 'workflow,task',
    '-e', parentProbe, '-e', gateBundle, '-e', workflowBundle, '-e', subagentsBundle,
  ], {
    cwd,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_WORKFLOW_ANNOTATE: 'off', H1_PI_AI: piAi, H9_LOG: logFile },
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
      onLine(buffer.slice(0, index)); buffer = buffer.slice(index + 1);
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
  return { child, command, notes, events, write, stop, get stderr() { return stderr; }, get logFile() { return logFile; } };
}

function runOf(agentDir) {
  const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
  if (!existsSync(runsRoot)) return undefined;
  for (const runId of readdirSync(runsRoot).sort().reverse()) {
    const file = path.join(runsRoot, runId, 'state.json');
    if (!existsSync(file)) continue;
    try { return { runId, runDir: path.join(runsRoot, runId), state: JSON.parse(readFileSync(file, 'utf8')).state }; } catch { /* retry */ }
  }
  return undefined;
}

async function waitForState(agentDir, label, predicate, timeout = 600000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = runOf(agentDir);
    if (last !== undefined && predicate(last.state, last)) return last;
    await sleep(250);
  }
  throw new Error(`WAIT_STATE_TIMEOUT:${label}:${JSON.stringify(last?.state?.status)}:${JSON.stringify(last?.state?.blockReason)}:${JSON.stringify(last?.state?.cursor)}`);
}

async function waitTurn(rpc, before) {
  const started = Date.now();
  while (Date.now() - started < 180000) {
    if (rpc.events.filter((event) => event.type === 'agent_settled').length > before) break;
    await sleep(100);
  }
  let lastCount = rpc.events.length;
  for (let index = 0; index < 30; index += 1) {
    await sleep(400);
    if (rpc.events.length === lastCount) break;
    lastCount = rpc.events.length;
  }
}

async function action(rpc, args) {
  const before = rpc.events.filter((event) => event.type === 'agent_settled').length;
  const nonce = `prod${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const response = await rpc.command('prompt', { message: `CONV_ACTION:${nonce}:${JSON.stringify(args)}`, streamingBehavior: 'followUp' }, 180000);
  if (response?.success !== true) throw new Error(`PROMPT_FAILED:${JSON.stringify(response)}`);
  await waitTurn(rpc, before);
}

async function approve(rpc) {
  await rpc.command('prompt', { message: '/workflow approve' }, 60000);
  await sleep(500);
}

const kind = scenario === 'feature-complex' ? 'complex' : scenario === 'feature-simple' ? 'simple' : 'bug';
const root = makeRepo(scenario);
const checks = kind === 'complex' ? checksComplex : checksAdd;
const agentDir = prepareAgentDir(scenario, checks);
const rpc = rpcFor(agentDir, root);
const result = { name: scenario, model: childModel, status: 'failed', reasons: [], actions: [] };
const trace = (label) => { result.actions.push({ label, run: runOf(agentDir)?.state?.cursor, status: runOf(agentDir)?.state?.status }); };
try {
  await sleep(700);
  if (kind === 'bug') {
    await rpc.command('prompt', { message: '/workflow use bug-fix', streamingBehavior: 'followUp' }, 30000);
    await sleep(300);
    const start = await rpc.command('prompt', { message: '/workflow start --risk standard fix broken add', streamingBehavior: 'followUp' }, 60000);
    if (start?.success !== true) throw new Error(`START_FAILED:${JSON.stringify(start)}`);
  } else {
    const startMessage = kind === 'complex' ? '/workflow start --risk complex conv feature' : '/workflow start --risk simple conv feature';
    const start = await rpc.command('prompt', { message: startMessage, streamingBehavior: 'followUp' }, 60000);
    if (start?.success !== true) throw new Error(`START_FAILED:${JSON.stringify(start)}`);
  }
  await waitForState(agentDir, 'start', (state) => state !== undefined, 10000);
  await action(rpc, { action: 'submit_scope', content: kind === 'bug' ? 'scope: fix add regression' : kind === 'complex' ? 'scope: solve add and multiply' : 'scope: solve add', paths: ['**'] });
  await approve(rpc);
  trace('scope');
  if (kind === 'complex') {
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'spec', (state) => state.cursor.stageId === 'spec');
    const specContent = `# Spec: add and multiply\n\n## Goal\nImplement and verify two exported numeric helper functions in calc.js: add(a, b) and multiply(a, b).\n\n## Contract\n- calc.js is an ES module with named exports add and multiply.\n- add(a, b) must return the sum; add(2, 3) must equal 5.\n- multiply(a, b) must return the product; multiply(3, 4) must equal 12 and multiply(2, 5) must equal 10.\n- Functions are pure synchronous functions with no external dependencies.\n\n## Acceptance criteria\n- Existing test.mjs passes and reports case add-positive in .test-output/add.json.\n- multiply.test.mjs verifies multiply(3, 4) === 12 and multiply(2, 5) === 10, and reports case multiply-positive in .test-output/multiply.json.
- all-tests.mjs imports test.mjs and multiply.test.mjs and passes.\n\n## Scope and ownership\nOnly calc.js, multiply.test.mjs, and all-tests.mjs may be changed; no files outside task owned paths.\n\n## Verification\nRed baseline must fail before green; green evidence binds the frozen test inputs; final review checks the cumulative changeset.\n`;
    await action(rpc, { action: 'submit_artifact', kind: 'spec', content: specContent });
    await action(rpc, { action: 'review', reviewer: 'primary' });
    await action(rpc, { action: 'review', reviewer: 'independent' });
    await action(rpc, { action: 'submit_artifact', kind: 'spec', content: specContent });
    await approve(rpc);
    for (const [label, stage] of [['spec-review', 'spec-review'], ['spec-approval', 'spec-approval'], ['plan', 'plan']]) {
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, label, (state) => state.cursor.stageId === stage);
    }
    const planContent = `# Plan: add and multiply\n\n## Task A: fix add\n- Owned path: calc.js.\n- Red: existing test.mjs fails on add(2, 3).\n- Green: implement add(a, b) as a + b without changing test inputs.\n- Check: node test.mjs with report .test-output/add.json.\n\n## Task B: add multiply\n- Depends on Task A.\n- Owned paths: calc.js, multiply.test.mjs, all-tests.mjs.\n- Red: add multiply.test.mjs covering multiply; rebuild Red from the base tree plus Task A production artifact to prove the new test fails before multiply exists; add all-tests.mjs importing both test files.\n- Green: add multiply(a, b) as a * b and keep add correct.\n- Integration: node all-tests.mjs passes.\n\n## Review and evidence\nEach task has a fresh reviewer pass on a package including frozen test inputs and check evidence; a final cumulative review verifies both tasks before handoff.\n`;
    await action(rpc, { action: 'submit_artifact', kind: 'plan', content: planContent });
    await action(rpc, { action: 'review', reviewer: 'primary' });
    await action(rpc, { action: 'review', reviewer: 'independent' });
    await action(rpc, { action: 'submit_artifact', kind: 'plan', content: planContent });
    await approve(rpc);
    await action(rpc, { action: 'submit_tasks', tasks: [
      { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] },
      { id: 'task-b', title: 'add multiply', briefRef: 'brief-b', briefDigest: 'b'.repeat(64), acceptance: ['multiply.test.mjs passes', 'all-tests.mjs passes'], dependencies: ['task-a'], ownedPaths: ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], checkIds: ['multiply'] },
    ] });
    await approve(rpc);
    for (const [label, stage] of [['plan-review', 'plan-review'], ['plan-approval', 'plan-approval'], ['implement', 'implement']]) {
      await action(rpc, { action: 'advance' });
      await waitForState(agentDir, label, (state) => state.cursor.stageId === stage);
    }
    trace('plan-approval');
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'implement-done', (state) => state.cursor.stageId === 'verify', 600000);
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'final-review', (state) => state.cursor.stageId === 'final-review');
    await action(rpc, { action: 'advance' });
    const completed = await waitForState(agentDir, 'completed', (state) => state.status === 'completed', 600000);
    result.runId = completed.runId;
    result.playbookId = completed.state.playbookId;
    result.risk = completed.state.risk;
    result.status = completed.state.status;
  } else if (kind === 'bug') {
    await action(rpc, { action: 'submit_entry_evidence', kind: 'reproduction', content: 'Failing regression: assert.equal(add(2, 3), 5) fails with -1.' });
    await approve(rpc);
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'reproduce', (state) => state.cursor.stageId === 'reproduce');
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'implement', (state) => state.cursor.stageId === 'implement');
    await action(rpc, { action: 'submit_artifact', kind: 'plan', content: '# Short Plan\nFix add regression.\n' });
    await approve(rpc);
    await action(rpc, { action: 'submit_tasks', tasks: [{ id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] }] });
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'verify', (state) => state.cursor.stageId === 'verify', 600000);
    await action(rpc, { action: 'advance' });
    const completed = await waitForState(agentDir, 'completed', (state) => state.status === 'completed', 600000);
    result.runId = completed.runId;
    result.playbookId = completed.state.playbookId;
    result.risk = completed.state.risk;
    result.status = completed.state.status;
  } else {
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'implement', (state) => state.cursor.stageId === 'implement');
    await action(rpc, { action: 'submit_tasks', tasks: [{ id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'] }] });
    await action(rpc, { action: 'advance' });
    await waitForState(agentDir, 'verify', (state) => state.cursor.stageId === 'verify', 600000);
    await action(rpc, { action: 'advance' });
    const completed = await waitForState(agentDir, 'completed', (state) => state.status === 'completed', 600000);
    result.runId = completed.runId;
    result.playbookId = completed.state.playbookId;
    result.risk = completed.state.risk;
    result.status = completed.state.status;
  }
  const run = runOf(agentDir);
  if (run === undefined) throw new Error('RUN_NOT_FOUND');
  result.files = Object.fromEntries(['delivery-receipt.json', 'final-review.json', 'regression.json', 'snapshot.json', 'report.json', 'task-evidence.json'].map((file) => [file, existsSync(path.join(run.runDir, file))]));
  result.passed = run.state.status === 'completed' && Object.values(result.files).every(Boolean) && run.state.tasks.every((task) => task.status === 'done');
  result.allPassed = result.passed;
  result.binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
  result.generatedAt = new Date().toISOString();
  result.events = rpc.events.filter((event) => ['tool_execution_end', 'agent_settled', 'error'].includes(event.type)).slice(-80);
  writeFileSync(path.join(outDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(path.join(outDir, `${scenario}.jsonl`), rpc.events.map((record) => JSON.stringify(record)).join('\n') + '\n');
  console.log(JSON.stringify({ scenario, passed: result.passed, status: result.status, runId: result.runId, playbookId: result.playbookId, reasons: result.reasons, files: result.files }, null, 2));
  if (!result.passed) process.exitCode = 1;
} catch (error) {
  result.reasons.push(error instanceof Error ? error.message : String(error));
  result.allPassed = false;
  result.binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
  result.generatedAt = new Date().toISOString();
  result.notes = rpc.notes.slice(-30);
  result.stderr = rpc.stderr.slice(-4000);
  result.events = rpc.events.filter((event) => ['tool_execution_end', 'error'].includes(event.type)).slice(-80);
  writeFileSync(path.join(outDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(path.join(outDir, `${scenario}.jsonl`), rpc.events.map((record) => JSON.stringify(record)).join('\n') + '\n');
  console.error(JSON.stringify({ scenario, passed: false, reasons: result.reasons, notes: result.notes, stderr: result.stderr.slice(-1200) }, null, 2));
  process.exitCode = 1;
} finally {
  try { await rpc.command('prompt', { message: '/workflow off' }, 30000); } catch { /* ignore */ }
  await rpc.stop();
  rmSync(root, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
}
