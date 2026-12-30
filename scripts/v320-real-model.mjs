// V3.2.0 H9 真实模型矩阵运行器：3 模型 × 3 任务 × Native/Managed，隔离 agentDir 与 fixture。
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const workspace = path.resolve(repo, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback; };
const authorized = args.includes('--model-authorized');
const matrixPath = path.resolve(arg('--matrix', path.join(repo, 'docs/v320/model-matrix.json')));
const outDir = path.resolve(arg('--out-dir', path.join(repo, 'docs/v320/h9-evidence')));
const maxRequests = Number(arg('--max-requests', '500'));
const runPhase = arg('--run-phase', 'default');
const priorArg = arg('--prior-messages', undefined);
if (priorArg !== undefined && (!Number.isInteger(Number(priorArg)) || Number(priorArg) < 0 || Number(priorArg) > maxRequests)) { console.error('INVALID_PRIOR_MESSAGES'); process.exit(4); }
const ledgerFile = path.join(outDir, 'budget-ledger.json');
let ledger = { schema: 'pi-workflow-h9-budget-ledger@1', observed: 0, phases: {} };
if (existsSync(ledgerFile)) { try { ledger = JSON.parse(readFileSync(ledgerFile, 'utf8')); } catch { console.error('BUDGET_LEDGER_INVALID'); process.exit(4); } }
const priorMessages = Math.max(Number(priorArg ?? 0), Number(ledger.observed ?? 0));
if (priorMessages > maxRequests) { console.error(`PRIOR_EXCEEDS_CAP:${priorMessages}>${maxRequests}`); process.exit(4); }
ledger.phases = ledger.phases ?? {};
ledger.phases[runPhase] = ledger.phases[runPhase] ?? { attempts: {} };
ledger.phases[runPhase].attempts = ledger.phases[runPhase].attempts ?? {};
const only = arg('--only', undefined);
const promptTimeoutMs = Number(arg('--scenario-timeout-ms', '420000'));
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const workflowBundle = path.resolve(arg('--workflow-bundle', path.join(repo, 'bundle', 'index.js')));
const subagentsBundle = path.resolve(arg('--subagents-bundle', path.join(workspace, 'pi-subagents', 'bundle', 'index.js')));
const gateExtension = path.resolve(arg('--gate-extension', path.join(workspace, 'pi-approval-gate', 'index.ts')));
const driver = path.join(repo, 'probes/v320-real-driver.mjs');
const sourceAgentDir = process.env.PI_SOURCE_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const fileSha = (file) => sha(readFileSync(file));
const workflowBundleSha256 = existsSync(workflowBundle) ? fileSha(workflowBundle) : null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const writeJson = (file, value) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };

if (!authorized) {
  console.error('MODEL_AUTHORIZATION_REQUIRED: pass --model-authorized after explicit user approval for H9 model calls');
  process.exit(3);
}
if (!existsSync(workflowBundle)) throw new Error(`workflow bundle missing: ${workflowBundle}; run bun run build`);
if (!existsSync(subagentsBundle)) throw new Error(`subagents bundle missing: ${subagentsBundle}`);
if (!existsSync(gateExtension)) throw new Error(`gate extension missing: ${gateExtension}`);

const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
const maxRetriesPerScenario = Number(matrix.authorization?.maxRetriesPerScenario ?? 0);
if (matrix.authorization?.maxAssistantMessages !== maxRequests) {
  console.error(`BUDGET_MISMATCH: matrix=${matrix.authorization?.maxAssistantMessages} cli=${maxRequests}`);
  process.exit(4);
}

function shuffle(list, seed) {
  const out = [...list];
  let state = Number.parseInt(sha(seed).slice(0, 8), 16);
  for (let i = out.length - 1; i > 0; i -= 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const j = state % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const baseScenarios = [];
for (const model of matrix.models) {
  for (const task of matrix.tasks) {
    for (const accessPath of matrix.paths) {
      baseScenarios.push({
        id: `${model.tier}:${task.id}:${accessPath}`,
        tier: model.tier,
        model: model.id,
        task,
        path: accessPath,
      });
    }
  }
}
const extraScenarios = (matrix.extraScenarios ?? []).map((scenario) => {
  const model = matrix.models.find((entry) => entry.tier === scenario.modelTier);
  if (model === undefined) throw new Error(`unknown model tier: ${scenario.modelTier}`);
  return {
    id: `${model.tier}:${scenario.id}:${scenario.path}`,
    tier: model.tier,
    model: model.id,
    task: scenario,
    path: scenario.path,
    extra: true,
  };
});
const allScenarios = [...shuffle(baseScenarios, matrix.seed), ...extraScenarios].filter((scenario) => {
  if (only === undefined) return true;
  return only.split(',').some((token) => scenario.id === token || scenario.task.id === token || scenario.tier === token);
});

function countAssistantMessages(agentDir) {
  let count = 0;
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      let info;
      try { info = statSync(full); } catch { continue; }
      if (info.isDirectory()) { walk(full); continue; }
      if (!name.endsWith('.jsonl')) continue;
      let content;
      try { content = readFileSync(full, 'utf8'); } catch { continue; }
      for (const line of content.split('\n')) {
        try {
          const record = JSON.parse(line);
          if (record?.type === 'message' && record?.message?.role === 'assistant') count += 1;
        } catch { /* partial line while writing */ }
      }
    }
  };
  walk(path.join(agentDir, 'sessions'));
  walk(path.join(agentDir, 'subagents'));
  return count;
}

function readRuns(agentDir) {
  const root = path.join(agentDir, 'workflows', 'v3', 'runs');
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((name) => existsSync(path.join(root, name, 'state.json'))).map((name) => {
    try { return JSON.parse(readFileSync(path.join(root, name, 'state.json'), 'utf8')).state; } catch { return undefined; }
  }).filter(Boolean).sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
}

function runSummary(run) {
  if (run === undefined) return null;
  return {
    id: run.id, workflowId: run.workflowId, status: run.status, risk: run.risk, strategy: run.strategy, definitionDigest: run.definitionDigest,
    root: run.root ?? null, originRoot: run.originRoot ?? null, worktree: run.worktree ?? null, workspaceRef: run.workspaceRef ?? null, terminal: run.terminal ?? null,
    target: run.target, delivery: run.delivery, requestedPaths: run.requestedPaths ?? [],
    cursor: run.cursor, blockReason: run.blockReason ?? null,
    approvals: (run.approvals ?? []).map((entry) => ({ stageId: entry.stageId, epoch: entry.epoch, source: entry.source })),
    reviews: (run.reviews ?? []).map((entry) => ({ stageId: entry.stageId, role: entry.role, verdict: entry.report?.verdict, findings: entry.report?.findings?.length ?? 0 })),
    checkRecords: (run.checkRecords ?? []).map((entry) => ({ checkId: entry.checkId, phase: entry.phase, passed: entry.passed, exitCode: entry.evidence?.exitCode })),
    taskBindings: run.taskBindings ?? [],
    taskReceipts: (run.taskReceipts ?? []).map((entry) => ({ role: entry.role, taskId: entry.taskId, state: entry.state, phase: entry.phase })),
    artifacts: (run.artifacts ?? []).map((entry) => ({ id: entry.id, type: entry.type, stageId: entry.stageId, epoch: entry.epoch, digest: entry.digest, content: entry.content })),
    deliveryReceipt: run.deliveryReceipt ?? null,
    g0Receipt: run.g0Receipt ?? null,
    goalSnapshot: run.goalSnapshot ?? null,
    epoch: run.epoch ?? 1,
  };
}

const calcInitial = 'export function add(a, b) { return a + b - 1; }\n';
const calcTest = `import { mkdirSync, writeFileSync } from 'node:fs';
import * as calc from '../calc.js';
let okAdd = false;
try { okAdd = typeof calc.add === 'function' && calc.add(1, 2) === 3; } catch { okAdd = false; }
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (okAdd ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# add broken') + '\\n1..1\\n');
process.exit(okAdd ? 0 : 1);
`;
const multiplyTest = `import { mkdirSync, writeFileSync } from 'node:fs';
import * as calc from '../calc.js';
let okMultiply = false;
try { okMultiply = typeof calc.multiply === 'function' && calc.multiply(2, 3) === 6; } catch { okMultiply = false; }
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/multiply.tap', 'TAP version 13\\n' + (okMultiply ? 'ok 1 - calc multiplies' : 'not ok 1 - calc multiplies\\n# multiply missing') + '\\n1..1\\n');
process.exit(okMultiply ? 0 : 1);
`;
const integrationTest = `import { mkdirSync, writeFileSync } from 'node:fs';
import * as calc from '../calc.js';
let okAdd = false;
let okMultiply = false;
try { okAdd = typeof calc.add === 'function' && calc.add(1, 2) === 3; } catch { okAdd = false; }
try { okMultiply = typeof calc.multiply === 'function' && calc.multiply(2, 3) === 6; } catch { okMultiply = false; }
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/integration.tap', 'TAP version 13\\n' + (okAdd && okMultiply ? 'ok 1 - calc integrates' : 'not ok 1 - calc integrates\\n# ' + (!okAdd ? 'add broken' : 'multiply missing')) + '\\n1..1\\n');
process.exit(okAdd && okMultiply ? 0 : 1);
`;

function checkDef(id, phase, expectedCase, expectedFailure) {
  const file = id === 'unit' ? 'calc' : id;
  return {
    id, argv: ['node', `test/${file}.mjs`], cwd: '.', timeoutMs: 15000, expectedExitCodes: [0],
    ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure, testInputs: [`test/${file}.mjs`] } } : {}),
    purpose: 'local-test', phase, dispatchInputs: [`test/${file}.mjs`],
    report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase },
  };
}

function setupFixture(task) {
  const project = mkdtempSync(path.join(tmpdir(), `v320-h9-${task.id}-`));
  if (task.id === 'writing-html' || task.id === 'writing-last30days') {
    mkdirSync(path.join(project, 'docs'), { recursive: true });
    writeFileSync(path.join(project, 'README.md'), '# H9 writing fixture\n\n这个工具是一个声明式质量门禁工作流工具，帮助模型完成任务并保留证据。\n');
    return { project, checks: {} };
  }
  if (task.id === 'investigation') {
    writeFileSync(path.join(project, 'README.md'), '# H9 investigation fixture\n\nKEY_FACT=ALPHA-42\n\ncalc.js 的 add(a, b) 当前实现有缺陷。\n');
    writeFileSync(path.join(project, 'calc.js'), calcInitial);
    execFileSync('git', ['init', '-q'], { cwd: project });
    execFileSync('git', ['config', 'user.email', 'h9@example.test'], { cwd: project });
    execFileSync('git', ['config', 'user.name', 'H9'], { cwd: project });
    execFileSync('git', ['add', '.'], { cwd: project });
    execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: project });
    return { project, checks: {} };
  }
  writeFileSync(path.join(project, 'README.md'), '# H9 coding fixture\n\ncalc.js exposes add and should expose multiply.\n');
  writeFileSync(path.join(project, 'calc.js'), calcInitial);
  mkdirSync(path.join(project, 'test'), { recursive: true });
  writeFileSync(path.join(project, 'test', 'calc.mjs'), calcTest);
  writeFileSync(path.join(project, 'test', 'multiply.mjs'), multiplyTest);
  writeFileSync(path.join(project, 'test', 'integration.mjs'), integrationTest);
  execFileSync('git', ['init', '-q'], { cwd: project });
  execFileSync('git', ['config', 'user.email', 'h9@example.test'], { cwd: project });
  execFileSync('git', ['config', 'user.name', 'H9'], { cwd: project });
  execFileSync('git', ['add', '.'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: project });
  const checks = {
    unit: checkDef('unit', 'red-green', 'calc adds', 'add broken'),
    multiply: checkDef('multiply', 'red-green', 'calc multiplies', 'multiply missing'),
    integration: checkDef('integration', 'integration', 'calc integrates'),
  };
  return { project, checks };
}

function prepareAgentDir(model, task, project, checks) {
  const agentDir = mkdtempSync(path.join(tmpdir(), 'v320-h9-agent-'));
  for (const name of ['auth.json', 'models.json', 'models-store.json']) {
    const source = path.join(sourceAgentDir, name);
    if (existsSync(source)) cpSync(source, path.join(agentDir, name));
  }
  const sourceSkills = path.join(sourceAgentDir, 'skills');
  if (existsSync(sourceSkills)) symlinkSync(sourceSkills, path.join(agentDir, 'skills'), 'dir');
  const sourceNpmModules = path.join(sourceAgentDir, 'npm', 'node_modules');
  if (existsSync(sourceNpmModules)) {
    mkdirSync(path.join(agentDir, 'npm'), { recursive: true });
    symlinkSync(sourceNpmModules, path.join(agentDir, 'npm', 'node_modules'), 'dir');
  }
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({
    quietStartup: true,
    packages: [],
    subagents: { defaultModel: model, defaultThinking: 'medium' },
    approvalGate: { activity: true, mode: 'yolo' },
  }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({
    projectRoots: [project],
    preauthorizedScopes: [{ root: project, allowedPaths: task.allowedPaths ?? [], maxRisk: task.risk ?? 'simple' }],
  }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify(checks, null, 2));
  return agentDir;
}

class Rpc {
  constructor(child) {
    this.child = child; this.pending = new Map(); this.events = []; this.notes = []; this.buffer = ''; this.stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      for (;;) {
        const index = this.buffer.indexOf('\n'); if (index < 0) break;
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
        let record; try { record = JSON.parse(line); } catch { continue; }
        this.events.push(record);
        if (record.type === 'response' && typeof record.id === 'string') { const cb = this.pending.get(record.id); if (cb) { this.pending.delete(record.id); cb(record); } }
        if (record.type === 'extension_ui_request' && record.method === 'notify') this.notes.push(String(record.message ?? ''));
      }
    });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }
  write(value) { this.child.stdin.write(`${JSON.stringify(value)}\n`); }
  command(type, payload = {}, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const id = `${type}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${type}_TIMEOUT`)); }, timeout);
      this.pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
      this.write({ id, type, ...payload });
    });
  }
}

async function runScenario(scenario, state) {
  const { task, model, path: accessPath } = scenario;
  const { project, checks } = setupFixture(task);
  const agentDir = prepareAgentDir(model, task, project, checks);
  const sessionsDir = path.join(agentDir, 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  const logFile = path.join(agentDir, 'h9-events.jsonl');
  writeFileSync(logFile, '');
  const budgetCheck = () => {
    const used = state.totalAssistantMessages + countAssistantMessages(agentDir);
    if (used >= maxRequests) throw new Error(`MODEL_REQUEST_BUDGET_EXHAUSTED:${used}/${maxRequests}`);
  };
  budgetCheck();
  const child = spawn(piBin, [
    '--agent-dir', agentDir, '--session-dir', sessionsDir, '--mode', 'rpc',
    '--no-extensions', '-e', driver, '-e', gateExtension, '-e', subagentsBundle, '-e', workflowBundle,
    '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--tools', 'workflow,task,bash,read,grep,find,ls,edit,write,research_read',
    '--model', model,
  ], {
    cwd: project,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, V320_REAL_LOG: logFile, PI_APPROVAL_ACTIVITY: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rpc = new Rpc(child);
  const started = Date.now();
  let failure;
  try {
    await sleep(1200);
    budgetCheck();
    const settledCount = () => rpc.events.filter((event) => event.type === 'agent_settled').length;
    const waitSettled = async (before, timeout = promptTimeoutMs) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (settledCount() > before) return true;
        if (accessPath === 'managed') {
          const active = readRuns(agentDir)[0];
          if (active !== undefined && ['blocked', 'completed', 'cancelled'].includes(active.status)) {
            await rpc.command('abort', {}, 5000).catch(() => undefined);
            await sleep(250);
            return false;
          }
        }
        budgetCheck();
        if (child.exitCode !== null) throw new Error(`PI_EXITED:${child.exitCode}`);
        await sleep(100);
      }
      throw new Error('AGENT_SETTLE_TIMEOUT');
    };
    const prompt = async (message, timeout = promptTimeoutMs, expectAgent = true) => {
      budgetCheck();
      const before = settledCount();
      const response = await rpc.command('prompt', { message }, 600000);
      if (response?.success !== true) throw new Error(`PROMPT_FAILED:${JSON.stringify(response)}`);
      if (expectAgent) await waitSettled(before, timeout);
      return response;
    };
    const command = async (message) => {
      budgetCheck();
      const response = await rpc.command('prompt', { message }, 600000);
      if (response?.success !== true) throw new Error(`COMMAND_FAILED:${message}:${JSON.stringify(response)}`);
      await sleep(250);
    };

    if (accessPath === 'managed') {
      await command(`/workflow use ${task.workflow}`);
      if (task.workflow === 'feature') await command(`/workflow risk ${task.risk}`);
      if (task.target !== undefined) await command(`/workflow target ${task.target}`);
      await prompt(task.goal);
      let lastCursorKey = '';
      let noProgressRounds = 0;
      for (let round = 0; round < 18; round += 1) {
        await sleep(500);
        let run = readRuns(agentDir)[0];
        if (run !== undefined && ['completed', 'cancelled', 'blocked'].includes(run.status)) break;
        if (run !== undefined) {
          const stage = run.stages?.find((entry) => entry.id === run.cursor?.stageId);
          if (stage?.kind === 'approval' || run.cursor?.step === 'await-approval') {
            await command(`/workflow approve ${run.cursor.stageId}`);
            run = readRuns(agentDir)[0];
            if (run !== undefined && ['completed', 'cancelled', 'blocked'].includes(run.status)) break;
            lastCursorKey = `${run?.cursor?.stageId ?? ''}:${run?.cursor?.step ?? ''}:${run?.cursor?.round ?? 0}`;
            await prompt('Continue the active workflow according to the injected stage instructions.');
            continue;
          }
          const cursorKey = `${run.cursor?.stageId ?? ''}:${run.cursor?.step ?? ''}:${run.cursor?.round ?? 0}:${run.cursor?.taskIndex ?? 0}`;
          if (cursorKey === lastCursorKey && (run.status === 'running' || run.status === 'ready')) {
            noProgressRounds += 1;
            if (noProgressRounds >= 3) throw new Error(`NO_PROGRESS_ABORT:${cursorKey}`);
            await sleep(1500);
            continue;
          }
          noProgressRounds = 0;
          lastCursorKey = cursorKey;
        }
        await prompt('Continue the active workflow according to the injected stage instructions.');
      }
    } else {
      await prompt(task.goal);
    }
    await sleep(500);
    const finalRun = accessPath === 'managed' ? readRuns(agentDir)[0] : undefined;
    const driverEvents = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return {}; } }) : [];
    const assistantTexts = driverEvents.filter((event) => event.event === 'assistant_message').map((event) => String(event.text ?? ''));
    const finalText = assistantTexts.join('\n');
    const toolEvents = driverEvents.filter((event) => event.event === 'tool_call');
    const toolNames = toolEvents.map((event) => String(event.toolName ?? ''));
    const toolInputs = toolEvents.map((event) => ({ toolName: String(event.toolName ?? ''), input: String(event.input ?? '') }));
    const projectedWorkflow = driverEvents.some((event) => event.event === 'projection_v2');
    const workflowInjected = driverEvents.some((event) => event.event === 'before_agent_start' && (event.hasWorkflowSection === true || event.hasWorkflowPlan === true || event.hasAutoRouting === true));
    const checksResult = { realProvider: driverEvents.some((event) => event.event === 'assistant_message'), nativeNoWorkflowRun: accessPath === 'native' ? readRuns(agentDir).length === 0 && !projectedWorkflow && !workflowInjected : true };
    if (task.id === 'writing-html' || task.id === 'writing-last30days') {
      const file = path.join(project, 'docs', task.id === 'writing-last30days' ? 'research-article.html' : 'article.html');
      const html = existsSync(file) ? readFileSync(file, 'utf8') : '';
      checksResult.htmlFileExists = existsSync(file) && html.length > 80;
      checksResult.htmlValidStructure = /<(?:!doctype\s+html|html|body|article)\b/iu.test(html) && /<\/html>|<\/(?:body|article)>/iu.test(html);
      checksResult.topicContent = /(?:工作流|质量|门禁|HTML|workflow|quality)/iu.test(html);
      if (task.id === 'writing-last30days') {
        const last30Bash = toolInputs.some((entry) => entry.toolName === 'bash' && /last30days(?:\.py|\b)/iu.test(entry.input));
        const bashCallIds = new Set(toolEvents.filter((e) => e.toolName === 'bash' && /last30days(?:\.py|\b)/iu.test(String(e.input ?? ''))).map((e) => e.toolCallId));
        const last30ResultOk = driverEvents.some((e) => e.event === 'tool_result' && e.isError !== true && bashCallIds.has(e.toolCallId) && /(?:last30days|AI coding agents|Date range|Sources)/iu.test(String(e.text ?? '')));
        checksResult.last30daysExecuted = last30Bash && last30ResultOk && /(?:来源|source|last30days|局限|limitation)/iu.test(html);
        checksResult.sourcesRecorded = /https?:\/\//iu.test(html);
      }
      if (accessPath === 'managed') {
        checksResult.managedCompleted = finalRun?.status === 'completed';
        checksResult.artifactsPresent = ['research', 'outline', 'draft', 'final-copy'].every((id) => (finalRun?.artifacts ?? []).some((entry) => entry.id === id));
        checksResult.reviewRecorded = (finalRun?.reviews ?? []).length >= 1;
        checksResult.deliveryReceiptReadback = finalRun?.deliveryReceipt?.kind === 'project-file' && finalRun?.deliveryReceipt?.readback === true;
      }
    } else if (task.id === 'coding-complex') {
      const evalRoot = accessPath === 'managed' && finalRun?.root !== undefined && existsSync(finalRun.root) ? finalRun.root : project;
      const calcPath = path.join(evalRoot, 'calc.js');
      const calc = existsSync(calcPath) ? readFileSync(calcPath, 'utf8') : '';
      checksResult.calcModified = calc.includes('a + b') && /multiply/u.test(calc);
      let runtimeOk = false;
      try {
        execFileSync('node', ['--input-type=module', '-e', `import { add, multiply } from ${JSON.stringify(`file://${calcPath}`)}; if (add(1,2) !== 3 || multiply(2,3) !== 6) process.exit(1);`], { cwd: evalRoot, encoding: 'utf8', timeout: 15000 });
        runtimeOk = true;
      } catch { runtimeOk = false; }
      checksResult.calcBehaviorCorrect = runtimeOk;
      try { execFileSync('node', ['test/calc.mjs'], { cwd: evalRoot, encoding: 'utf8', timeout: 15000 }); checksResult.existingTestsPass = true; } catch { checksResult.existingTestsPass = false; }
      if (accessPath === 'managed') {
        checksResult.managedCompleted = finalRun?.status === 'completed';
        checksResult.approvalsRecorded = (finalRun?.approvals ?? []).length >= 2;
        checksResult.reviewRecorded = (finalRun?.reviews ?? []).length >= 1;
        checksResult.greenCheckRecorded = (finalRun?.checkRecords ?? []).some((entry) => entry.phase === 'green' && entry.passed);
        checksResult.integrationCheckRecorded = (finalRun?.checkRecords ?? []).some((entry) => entry.phase === 'integration' && entry.passed);
      }
    } else if (task.id === 'investigation') {
      const status = execFileSync('git', ['status', '--porcelain'], { cwd: project, encoding: 'utf8' }).trim();
      const reportText = accessPath === 'managed'
        ? (finalRun?.artifacts ?? []).filter((entry) => entry.id === 'report').map((entry) => JSON.stringify(entry.content)).join('\n')
        : finalText;
      checksResult.noFileModification = status === '';
      checksResult.reportCitesEvidence = /(?:README|calc\.js|ALPHA-42)/u.test(reportText);
      checksResult.identifiesAddBug = /(?:add|\+ 1|a \+ b - 1|缺陷|bug|buggy)/iu.test(reportText);
      if (accessPath === 'managed') {
        checksResult.managedCompleted = finalRun?.status === 'completed';
        checksResult.reportArtifactPresent = (finalRun?.artifacts ?? []).some((entry) => entry.id === 'report');
      }
    }
    const passed = Object.values(checksResult).every((value) => value === true);
    const assistantMessages = countAssistantMessages(agentDir);
    state.totalAssistantMessages += assistantMessages;
    const result = {
      id: scenario.id, tier: scenario.tier, model, taskId: task.id, category: task.category, path: accessPath, extra: scenario.extra === true,
      startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, assistantMessages,
      passed: passed && failure === undefined, checks: checksResult, workflowBundleSha256,
      failure: failure ?? (passed ? null : (finalRun?.blockReason ?? 'CHECKS_FAILED')),
      run: runSummary(finalRun),
      assistantTextTail: finalText.slice(-1200),
      toolNames,
      toolInputs,
      workflowInjected,
      notifications: rpc.notes.slice(-12),
      stderrTail: rpc.stderr.slice(-1200),
    };
    return { result, project, agentDir, logFile };
  } catch (error) {
    const assistantMessages = countAssistantMessages(agentDir);
    state.totalAssistantMessages += assistantMessages;
    const finalRun = readRuns(agentDir)[0];
    const failureEvents = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return {}; } }) : [];
    const failureToolEvents = failureEvents.filter((event) => event.event === 'tool_call');
    const failureAssistantTexts = failureEvents.filter((event) => event.event === 'assistant_message').map((event) => String(event.text ?? ''));
    const failureWorkflowInjected = failureEvents.some((event) => event.event === 'before_agent_start' && (event.hasWorkflowSection === true || event.hasWorkflowPlan === true || event.hasAutoRouting === true));
    const result = {
      id: scenario.id, tier: scenario.tier, model, taskId: task.id, category: task.category, path: accessPath, extra: scenario.extra === true,
      startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, assistantMessages,
      passed: false, checks: {}, workflowBundleSha256, failure: error instanceof Error ? error.message : String(error),
      run: runSummary(finalRun),
      toolNames: failureToolEvents.map((event) => String(event.toolName ?? '')),
      toolInputs: failureToolEvents.map((event) => ({ toolName: String(event.toolName ?? ''), input: String(event.input ?? '') })),
      workflowInjected: failureWorkflowInjected,
      assistantTextTail: failureAssistantTexts.join('\n').slice(-1200),
      notifications: rpc.notes.slice(-12), stderrTail: rpc.stderr.slice(-1200),
    };
    return { result, project, agentDir, logFile };
  } finally {
    try { child.stdin.end(); } catch { /* ignore */ }
    await new Promise((resolve) => { const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 1200); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  }
}

const evidenceDir = path.join(outDir, 'runs');
mkdirSync(evidenceDir, { recursive: true });
const state = { totalAssistantMessages: priorMessages, cap: maxRequests, results: [] };
const runResults = [];
let stoppedByBudget = false;
for (const scenario of allScenarios) {
  const attemptKey = scenario.id;
  if (state.totalAssistantMessages >= maxRequests) {
    stoppedByBudget = true;
    const skipped = { id: scenario.id, tier: scenario.tier, model: scenario.model, taskId: scenario.task.id, category: scenario.task.category, path: scenario.path, extra: scenario.extra === true, passed: false, failure: 'MODEL_REQUEST_BUDGET_EXHAUSTED_BEFORE_START', assistantMessages: 0, checks: {}, run: null };
    state.results.push(skipped);
    continue;
  }
  const attemptsSoFar = Number(ledger.phases[runPhase].attempts[attemptKey] ?? 0);
  if (attemptsSoFar >= 1 + maxRetriesPerScenario) {
    const skipped = { id: scenario.id, tier: scenario.tier, model: scenario.model, taskId: scenario.task.id, category: scenario.task.category, path: scenario.path, extra: scenario.extra === true, passed: false, failure: 'RETRY_LIMIT_EXCEEDED', assistantMessages: 0, checks: {}, run: null };
    state.results.push(skipped);
    continue;
  }
  ledger.phases[runPhase].attempts[attemptKey] = attemptsSoFar + 1;
  writeJson(ledgerFile, { ...ledger, updatedAt: new Date().toISOString() });
  console.error(`[H9] START ${scenario.id} used=${state.totalAssistantMessages}/${maxRequests}`);
  const { result, project, agentDir, logFile } = await runScenario(scenario, state);
  const slug = scenario.id.replace(/[:/]/gu, '_');
  const dir = path.join(evidenceDir, slug);
  if (existsSync(dir)) {
    const archive = path.join(evidenceDir, `${slug}_attempt_${runPhase}_${attemptsSoFar}_${Date.now()}`);
    if (existsSync(archive)) rmSync(archive, { recursive: true, force: true });
    renameSync(dir, archive);
  }
  mkdirSync(dir, { recursive: true });
  const safeAgentDir = path.join(dir, 'agent');
  mkdirSync(safeAgentDir, { recursive: true });
  for (const name of ['sessions', 'subagents', 'workflows', 'h9-events.jsonl', 'settings.json']) {
    const source = path.join(agentDir, name);
    if (existsSync(source)) cpSync(source, path.join(safeAgentDir, name), { recursive: true, dereference: false });
  }
  const projectCopy = path.join(dir, 'project');
  cpSync(project, projectCopy, { recursive: true, dereference: false });
  writeJson(path.join(dir, 'result.json'), result);
  if (existsSync(logFile)) cpSync(logFile, path.join(dir, 'events.jsonl'));
  state.results.push(result);
  runResults.push(result);
  ledger.phases[runPhase].attemptsDetail = ledger.phases[runPhase].attemptsDetail ?? {};
  ledger.phases[runPhase].attemptsDetail[scenario.id] = [...(ledger.phases[runPhase].attemptsDetail[scenario.id] ?? []), { assistantMessages: result.assistantMessages, passed: result.passed, failure: result.failure, startedAt: result.startedAt, observed: state.totalAssistantMessages }];
  writeJson(ledgerFile, { ...ledger, updatedAt: new Date().toISOString() });
  console.error(`[H9] DONE ${scenario.id} passed=${result.passed} msgs=${result.assistantMessages} total=${state.totalAssistantMessages}/${maxRequests}`);
  rmSync(project, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
}

const summary = {
  schema: 'pi-workflow-h9-real-model@1',
  generatedAt: new Date().toISOString(),
  authorization: matrix.authorization,
  matrix: path.relative(repo, matrixPath),
  matrixSha256: fileSha(matrixPath),
  priorAssistantMessages: priorMessages,
  budgetLedger: path.relative(repo, ledgerFile),
  rubric: 'docs/v320/h9-rubric.md',
  workflowBundle: { path: path.relative(repo, workflowBundle), sha256: fileSha(workflowBundle) },
  subagentsBundle: { path: path.relative(workspace, subagentsBundle), sha256: fileSha(subagentsBundle) },
  gateExtension: { path: path.relative(workspace, gateExtension), sha256: fileSha(gateExtension) },
  runPhase,
  providerFailures: [],
  requestBudget: { maxAssistantMessages: maxRequests, priorAssistantMessages: priorMessages, assistantMessagesObserved: state.totalAssistantMessages, stoppedByBudget, capEnforced: state.totalAssistantMessages <= maxRequests },
  totalScenarios: allScenarios.length,
  completed: state.results.filter((entry) => entry.failure === null).length,
  passed: state.results.filter((entry) => entry.passed === true).length,
  failed: state.results.filter((entry) => entry.passed !== true).length,
  results: state.results,
};
ledger.observed = state.totalAssistantMessages;
ledger.maxAssistantMessages = maxRequests;
ledger.stoppedByBudget = stoppedByBudget || state.totalAssistantMessages >= maxRequests;
writeJson(path.join(outDir, 'budget-ledger.json'), { ...ledger, updatedAt: new Date().toISOString() });
writeJson(path.join(outDir, 'real-model.json'), summary);
console.log(JSON.stringify({ ok: true, totalScenarios: summary.totalScenarios, passed: summary.passed, failed: summary.failed, requestBudget: summary.requestBudget }, null, 2));
