#!/usr/bin/env node
// H7-02 packed workflow Host SDD fixture: packed bundle + RPC + gpt-6 children.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repoRootProbe = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidateBundles = resolveCandidateBundles(repoRootProbe);
const { freezeConfigManifests, scopeDigestOf } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/integrations/sdd-host.ts'));
const model = process.argv[2] ?? 'faux-h1/faux-1';
const childModel = process.env.H7_CHILD_MODEL ?? 'openai-codex/gpt-6-luna';
const outDir = path.resolve(process.env.H3_OUT ?? process.argv[3] ?? 'docs/acceptance/2026-12-10-h3/h3-03-packed-sdd');
const productionAgent = process.env.PI_PRODUCTION_AGENT_DIR ?? '/Users/jackice/dev/src/github.com/jackice/dotfiles/pi/.pi/agent';
const workflowBundle = process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle;
const parentProbe = path.resolve('/Users/jackice/dev/src/github.com/jackice/pi-workflow/probes/h1-parent-probe-v251.mjs');
const childProvider = path.resolve('/Users/jackice/dev/src/github.com/jackice/pi-workflow/probes/h3-03-child-provider.mjs');
const gateDriver = path.resolve('/Users/jackice/dev/src/github.com/jackice/pi-workflow/probes/h3-03-gate-driver.mjs');
const gateBundle = process.env.H7_GATE_BUNDLE ?? process.env.H3_GATE_BUNDLE ?? candidateBundles.gateBundle;
const subagentsBundle = process.env.H7_SUBAGENTS_BUNDLE ?? process.env.PI_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle;
mkdirSync(outDir, { recursive: true });
rmSync(path.join(outDir, 'sessions'), { recursive: true, force: true });

const records = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function prepareAgentDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'h7-packed-agent-'));
  for (const name of ['auth.json', 'models.json', 'models-store.json']) {
    if (existsSync(path.join(productionAgent, name))) cpSync(path.join(productionAgent, name), path.join(dir, name));
  }
  cpSync(path.join(productionAgent, 'agents'), path.join(dir, 'agents'), { recursive: true });
  if (existsSync(path.join(productionAgent, 'skills'))) cpSync(path.join(productionAgent, 'skills'), path.join(dir, 'skills'), { recursive: true });
  mkdirSync(path.join(dir, 'npm'), { recursive: true });
  symlinkSync(path.join(productionAgent, 'npm/node_modules'), path.join(dir, 'npm/node_modules'), 'dir');
  const prod = JSON.parse(readFileSync(path.join(productionAgent, 'settings.json'), 'utf8'));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme: 'catppuccin-mocha', quietStartup: true, packages: [], subagents: prod.subagents, approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  writeFileSync(path.join(dir, 'agents', 'h7-worker.md'), `---\nname: h7-worker\ndescription: H7 fixture implementer without bash\ntools: read, grep, find, ls, edit, write\nmodel: ${childModel}\n---\nImplement only the requested files. Do not create new files.\n`);
  writeFileSync(path.join(dir, 'agents', 'h7-reviewer.md'), `---\nname: h7-reviewer\ndescription: H7 fixture reviewer\ntools: read, grep, find, ls\nmodel: ${childModel}\n---\nReview only.\n`);
  return dir;
}

function rpcFor(agentDir, cwd, fixture) {
  const child = spawn('pi', [
    '--mode', 'rpc', '--agent-dir', agentDir, '--session-dir', path.join(agentDir, 'sessions'),
    '--model', model, '--tools', 'workflow,task',
    '-e', gateDriver, '-e', gateBundle, '-e', workflowBundle, '-e', subagentsBundle,
  ], { cwd, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_WORKFLOW_ANNOTATE: 'off', H3_GATE_STATE: path.join(agentDir, 'gate-state.json'), H3_LOG: path.join(agentDir, 'h3-gate-events.jsonl'), H3_WORKFLOW_REPO: '/Users/jackice/dev/src/github.com/jackice/pi-workflow', H3_CHILD_LOG: path.join(agentDir, 'h3-child.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const notes = [];
  const events = [];
  let buffer = '';
  const write = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
  const onLine = (line) => {
    if (line.trim().length === 0) return;
    let record;
    try { record = JSON.parse(line); } catch { return; }
    records.push({ fixture, record });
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
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const command = (type, payload, timeout = 120000) => new Promise((resolve, reject) => {
    const id = `${type}-${Math.random().toString(36).slice(2)}`;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type} timeout`)); }, timeout);
    pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
    write({ id, type, ...payload });
  });
  const waitSettled = (timeout = 30 * 60_000) => new Promise((resolve, reject) => {
    const started = Date.now();
    let settled = false;
    const check = () => {
      if (events.some((event) => event.type === 'agent_settled') && Date.now() >= started) { settled = true; resolve(); return true; }
      if (Date.now() - started > timeout) { reject(new Error('agent_settled timeout')); return true; }
      return false;
    };
    const timer = setInterval(() => { if (check()) clearInterval(timer); }, 100);
    check();
  });
  const stop = async () => {
    try { child.stdin.end(); } catch { /* ignore */ }
    await sleep(1000);
    if (child.exitCode === null) child.kill('SIGTERM');
  };
  return { child, command, waitSettled, notes, events, write, stop, get stderr() { return stderr; } };
}

function repo(name) {
  const dir = mkdtempSync(path.join(tmpdir(), `h7-packed-${name}-`));
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(dir, 'calc.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(path.join(dir, 'test.mjs'), "import assert from 'node:assert/strict';\nimport { add } from './calc.js';\ntry { assert.equal(add(2, 3), 5); console.log(JSON.stringify({ case: 'add-positive', status: 'pass' })); } catch (error) { console.error(JSON.stringify({ case: 'add-positive', status: 'fail', message: String(error.message) })); process.exitCode = 1; }\n");
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, '-c', 'user.email=h7@example.com', '-c', 'user.name=H7', 'commit', '-qm', 'base']);
  return dir;
}

const addCheck = (id) => ({ id, argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], regression: { id: 'add', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } });
const multiplyCheck = (id) => ({ id, argv: ['node', 'multiply.test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js', 'multiply.test.mjs'], regression: { id: 'multiply', expectedFailure: 'MULTIPLY_MISSING', testInputs: ['multiply.test.mjs'] } });
const featureIntegration = { id: 'integration', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs'] };
const complexIntegration = { id: 'integration', argv: ['node', 'all-tests.mjs'], cwd: '.', timeoutMs: 60000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test.mjs', 'multiply.test.mjs'] };
const taskA = { id: 'task-a', title: 'fix add', briefRef: 'brief-a', briefDigest: 'a'.repeat(64), acceptance: ['test.mjs passes'], dependencies: [], ownedPaths: ['calc.js'], checkIds: ['add'], status: 'pending', round: 1, evidenceIds: [] };
const taskB = { id: 'task-b', title: 'add multiply', briefRef: 'brief-b', briefDigest: 'b'.repeat(64), acceptance: ['multiply.test.mjs passes'], dependencies: ['task-a'], ownedPaths: ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], checkIds: ['multiply'], status: 'pending', round: 1, evidenceIds: [] };

const prompts = {
  'task-a': { red: 'Read test.mjs and confirm it asserts add(2,3)===5. Do not edit any file. Reply DONE.', green: 'Fix calc.js so add(a,b) returns the sum. Do not modify test.mjs and do not create any new files. Reply DONE.' },
  'task-b': { red: 'Create multiply.test.mjs and all-tests.mjs. multiply.test.mjs must have exactly this structure: import assert from "node:assert/strict"; import * as calc from "./calc.js"; try { assert.equal(calc.add(2, 3), 5, "PREDECESSOR_ADD_NOT_RESTORED"); assert.equal(typeof calc.multiply, "function", "MULTIPLY_MISSING"); assert.equal(calc.multiply(3, 4), 12); assert.equal(calc.multiply(2, 5), 10); console.log("multiply pass"); } catch (error) { console.error(String(error.message)); process.exitCode = 1; }. all-tests.mjs must contain exactly: await import("./test.mjs"); await import("./multiply.test.mjs"); Do not edit calc.js yet. Reply DONE.', green: 'Add and export multiply(a,b) to calc.js. Do not modify any test file and do not create any new files. Reply DONE.' },
};

async function runFixture(name, tasks, checks, allowedPaths, integrationCheck) {
  const repoRoot = repo(name);
  const agentDir = prepareAgentDir();
  const rpc = rpcFor(agentDir, repoRoot, name);
  const fixture = { name, status: 'failed', reasons: [] };
  try {
    if (process.env.H7_USE !== undefined) {
      await rpc.command('prompt', { message: `/workflow use ${process.env.H7_USE}` }, 30000);
    }
    const startMessage = process.env.H7_GOAL === undefined ? '/workflow start packed H7 fixture' : `/workflow start ${process.env.H7_GOAL}`;
    let response = await rpc.command('prompt', { message: startMessage, streamingBehavior: 'followUp' }, 60000);
    if (response.success !== true) throw new Error(`START_FAILED:${JSON.stringify(response)}`);
    await sleep(500);
    await rpc.command('prompt', { message: '/workflow status-json' }, 30000);
    const statusIndex = rpc.notes.map((note) => { try { return JSON.parse(note); } catch { return undefined; } }).findLast((value) => value?.runtime?.workspace?.root !== undefined);
    if (statusIndex === undefined) throw new Error('WORKSPACE_ROOT_UNAVAILABLE');
    const workspaceRoot = statusIndex.runtime.workspace.root;
    const runId = statusIndex.run.id;
    fixture.playbookId = statusIndex.run.playbookId;
    const specContent = `# Spec: ${name}\nTasks: ${tasks.map((task) => task.id).join(', ')}\nAcceptance: ${tasks.flatMap((task) => task.acceptance).join('; ')}\n`;
    const planContent = `# Plan: ${name}\nOrder: ${tasks.map((task) => task.id).join(' -> ')}\n`;
    const config = {
      root: workspaceRoot, tasks, checks, specContent, planContent,
      spec: { ref: 'spec', digest: createHash('sha256').update(specContent).digest('hex') },
      plan: { ref: 'plan', digest: createHash('sha256').update(planContent).digest('hex'), dependencies: { spec: createHash('sha256').update(specContent).digest('hex') } },
      scope: { digest: '0'.repeat(64), revision: 1 }, allowedPaths, integrationCheck,
      implementer: 'h7-worker', reviewer: 'h7-reviewer', prompts, objective: 'packed H7 fixture',
    };
    config.plan.dependencies['check-manifest'] = freezeConfigManifests(config).checksDigest;
    config.scope.digest = scopeDigestOf(config);
    const configFile = path.join(agentDir, 'h7-sdd-config.json');
    writeFileSync(configFile, JSON.stringify(config, null, 2));
    await rpc.command('prompt', { message: `/workflow sdd-prepare ${configFile}` }, 60000);
    for (let index = 0; index < 4; index += 1) {
      await rpc.command('prompt', { message: '/workflow approve' }, 60000);
      await sleep(300);
    }
    let busyNote = '';
    if (name === 'complex-two-task' || process.env.H3_A22 === '1') {
      const settledBefore = rpc.events.filter((event) => event.type === 'agent_settled').length;
      await rpc.command('prompt', { message: '/h3-hold' }, 30000);
      const workflowEndsBefore = rpc.events.filter((event) => event.type === 'tool_execution_end' && event.toolName === 'workflow').length;
      await rpc.command('prompt', { message: `Call the workflow tool exactly once with action "sdd_run" and path "${configFile}". Do not call any other tool. After it returns, reply DONE.` }, 60000);
      const busyDeadline = Date.now() + 120000;
      while (Date.now() < busyDeadline && rpc.events.filter((event) => event.type === 'tool_execution_end' && event.toolName === 'workflow').length <= workflowEndsBefore) {
        await sleep(200);
      }
      while (Date.now() < busyDeadline && rpc.events.filter((event) => event.type === 'agent_settled').length <= settledBefore) {
        await sleep(200);
      }
      await sleep(300);
      busyNote = rpc.events.filter((event) => event.type === 'tool_execution_end' && event.toolName === 'workflow').slice(workflowEndsBefore).map((event) => event.result?.content?.map((item) => item.text ?? '').join('')).find((text) => typeof text === 'string' && text.includes('SDD_GATE_BUSY')) ?? '';
      await rpc.command('prompt', { message: '/h3-release' }, 30000);
      const releaseDeadline = Date.now() + 30000;
      while (Date.now() < releaseDeadline) {
        try { if (readFileSync(path.join(agentDir, 'h3-gate-events.jsonl'), 'utf8').includes('"event":"release"')) break; } catch { /* not yet */ }
        await sleep(200);
      }
      await sleep(300);
    }
    const sddDir = path.join(agentDir, 'workflows', 'v2', 'runs', runId, 'sdd');
    const beforeResultFiles = existsSync(sddDir) ? readdirSync(sddDir).filter((file) => file.startsWith('result-')) : [];
    await rpc.command('prompt', { message: `Call the workflow tool exactly once with action "sdd_run" and path "${configFile}". Do not call any other tool. After it returns, reply DONE.` }, 60000);
    const resultDeadline = Date.now() + 300000;
    while (Date.now() < resultDeadline && !(existsSync(sddDir) && readdirSync(sddDir).some((file) => file.startsWith('result-') && !beforeResultFiles.includes(file)))) {
      await sleep(200);
    }
    await sleep(500);
    const sddFiles = readdirSync(sddDir).filter((file) => file.startsWith('result-')).sort();
    const resultFile = sddFiles[sddFiles.length - 1];
    if (resultFile === undefined) throw new Error('SDD_RESULT_MISSING');
    const result = JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'v2', 'runs', runId, 'sdd', resultFile), 'utf8'));
    fixture.a22GateBusyBlocked = busyNote.includes('SDD_GATE_BUSY');
    fixture.status = result.status === 'completed' ? 'completed' : result.status;
    fixture.reasons = result.reasons;
    fixture.completed = result.completed;
    fixture.workspaceRoot = workspaceRoot;
    fixture.resultFile = resultFile;
    fixture.result = result;
    const usageRecords = rpc.events;
    const mainUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 };
    const nestedUsage = { modelRequests: 0, input: 0, output: 0, cacheRead: 0 };
    for (const record of usageRecords) {
      if (record.type === 'message_end' && record.message?.role === 'assistant' && record.message.usage !== undefined) {
        const u = record.message.usage;
        for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) mainUsage[key] += u[key] ?? 0;
        mainUsage.cost += u.cost?.total ?? 0;
      }
      if (record.type === 'tool_execution_end' && record.toolName === 'task') {
        for (const item of record.result?.details?.items ?? []) {
          const u = item.outcome?.result?.usage ?? {};
          for (const key of ['modelRequests', 'input', 'output', 'cacheRead']) if (typeof u[key] === 'number') nestedUsage[key] += u[key];
        }
      }
    }
    fixture.usage = { mainModel: mainUsage, nestedTasks: nestedUsage };
    return fixture;
  } catch (error) {
    fixture.reasons.push(error instanceof Error ? error.message : String(error));
    fixture.stderr = rpc.stderr.slice(-4000);
    return fixture;
  } finally {
    try { await rpc.command('prompt', { message: '/workflow off' }, 30000); } catch { /* ignore */ }
    await rpc.stop();
    writeFileSync(path.join(outDir, `${name}.jsonl`), records.filter((entry) => entry.fixture === name).map((entry) => JSON.stringify(entry.record)).join('\n') + '\n');
    fixture.agentDir = agentDir;
    rmSync(repoRoot, { recursive: true, force: true });
  }
}

const results = [];
const only = process.env.H7_ONLY ?? 'all';
if (only !== 'complex') results.push(await runFixture(process.env.H7_FIXTURE_NAME ?? 'feature-simple', [taskA], { add: addCheck('add') }, ['calc.js'], featureIntegration));
if (only !== 'simple') results.push(await runFixture('complex-two-task', [taskA, taskB], { add: addCheck('add'), multiply: multiplyCheck('multiply') }, ['calc.js', 'multiply.test.mjs', 'all-tests.mjs'], complexIntegration));
const report = { version: 1, schema: 'h7-packed-sdd@1', model, results, ok: results.every((entry) => entry.status === 'completed' && (entry.name !== 'complex-two-task' || entry.a22GateBusyBlocked === true)), generatedAt: new Date().toISOString(), binding: candidateBinding(repoRootProbe, { loaded: candidateBundles.loaded }), builds: { workflowBundleSha256: createHash('sha256').update(readFileSync(workflowBundle)).digest('hex'), subagentsBundleSha256: createHash('sha256').update(readFileSync(subagentsBundle)).digest('hex'), gateBundleSha256: createHash('sha256').update(readFileSync(gateBundle)).digest('hex'), approvalGate: 'packed' }, candidateHead: candidateBinding(repoRootProbe, { loaded: candidateBundles.loaded }).candidateHead, transcripts: Object.fromEntries(results.map((entry) => [entry.name, createHash('sha256').update(readFileSync(path.join(outDir, `${entry.name}.jsonl`))).digest('hex')])) };
writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ok: report.ok, results: results.map((entry) => ({ name: entry.name, status: entry.status, reasons: entry.reasons, completed: entry.completed })) }, null, 2));
process.exit(report.ok ? 0 : 1);
