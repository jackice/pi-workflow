import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const value = (flag, fallback) => { const index = args.indexOf(flag); return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback; };
const authorized = args.includes('--model-authorized');
const model = value('--model', 'opencode-go/deepseek-v4.1-flash');
const outFile = path.resolve(value('--out', path.join(repo, 'docs/acceptance/2026-12-25-h7-v311/probes/t19-real-model.json')));
const only = value('--only', undefined);
const maxRequests = Number(value('--max-requests', '60'));
const promptTimeout = Number(value('--prompt-timeout-ms', '1800000'));
const mergeFile = value('--merge-file', undefined);
const replayFile = value('--replay-file', undefined);
const manifestDir = path.resolve(value('--manifest-dir', path.join(repo, 'docs/acceptance/2026-12-25-h7-v311')));
const sourceAgentDir = process.env.PI_PRODUCTION_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
const workflowBundle = path.resolve(value('--workflow-bundle', path.join(repo, 'bundle', 'index.js')));
const subagentsBundle = path.resolve(value('--subagents-bundle', path.join(repo, '..', 'pi-subagents', 'bundle', 'index.js')));
const gateExtension = path.resolve(value('--gate-extension', path.join(repo, '..', 'pi-approval-gate', 'index.ts')));
const driver = path.join(repo, 'probes', 'r6-real-driver.mjs');
const piBin = process.env.PI_BIN ?? 'pi';
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const writeJson = (file, value) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd, ...argv) => execFileSync('git', ['-C', cwd, ...argv], { encoding: 'utf8' }).trim();
const failures = [];
let totalAssistantMessages = 0;

function preserveFailureScene(scenario, project, agentDir, meta) {
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-');
  const root = path.join(manifestDir, 'probes', 'failures', `${scenario.name}-${stamp}`);
  mkdirSync(root, { recursive: true });
  const targetAgentDir = path.join(root, 'agentDir');
  mkdirSync(targetAgentDir, { recursive: true });
  for (const entry of ['sessions', 'subagents', 'workflows', 'r6-real-events.jsonl', 'r6-real-driver.json']) {
    const source = path.join(agentDir, entry);
    if (existsSync(source)) cpSync(source, path.join(targetAgentDir, entry), { recursive: true, dereference: false });
  }
  cpSync(project, path.join(root, 'project'), { recursive: true, dereference: false });
  const forbidden = new Set(['auth.json', 'models.json', 'models-store.json']);
  const assertNoCredentials = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (forbidden.has(name)) throw new Error(`SENSITIVE_FILE_IN_FAILURE_SCENE:${path.relative(root, full)}`);
      const info = statSync(full, { throwIfNoEntry: false });
      if (info !== undefined && info.isDirectory() && !info.isSymbolicLink()) assertNoCredentials(full);
    }
  };
  try { assertNoCredentials(root); } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
  const runsRoot = path.join(agentDir, 'workflows', 'v3', 'runs');
  const runs = [];
  if (existsSync(runsRoot)) {
    for (const id of readdirSync(runsRoot)) {
      const stateFile = path.join(runsRoot, id, 'state.json');
      if (!existsSync(stateFile)) continue;
      try { runs.push({ id, state: JSON.parse(readFileSync(stateFile, 'utf8')).state }); } catch { /* preserve raw files even if state is mid-write */ }
    }
  }
  writeFileSync(path.join(root, 'failure-meta.json'), JSON.stringify({
    savedAt: new Date().toISOString(), scenario: scenario.name, model, ...meta,
    originalProject: project, originalAgentDir: agentDir,
    note: 'agentDir contains only sessions/subagents/workflows/driver logs (credentials excluded); worktree .git files may point to original temp paths',
    runs,
  }, null, 2));
  return path.relative(repo, root);
}

function countAssistantMessages(agentDir) {
  let count = 0;
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) { walk(full); continue; }
      if (!name.endsWith('.jsonl')) continue;
      for (const line of readFileSync(full, 'utf8').split('\n')) {
        try {
          const record = JSON.parse(line);
          if (record?.type === 'message' && record?.message?.role === 'assistant') count += 1;
        } catch { /* partial line while session is being written */ }
      }
    }
  };
  walk(path.join(agentDir, 'sessions'));
  walk(path.join(agentDir, 'subagents', 'sessions'));
  return count;
}

if (!authorized) {
  console.error('MODEL_AUTHORIZATION_REQUIRED: pass --model-authorized after explicit user approval for paid real model calls');
  process.exit(3);
}

const tapScript = (id, passes, failure) => `import { mkdirSync, writeFileSync } from 'node:fs';
const ok = ${passes};
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/${id}.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - ${id} adds' : 'not ok 1 - ${id} adds\\n# ${failure}') + '\\n1..1\\n');
process.exit(ok ? 0 : 1);
`;
const calcTestScript = `import { mkdirSync, writeFileSync } from 'node:fs';
import { add } from '../calc.js';
const ok = add(1, 2) === 3;
mkdirSync('.test-output', { recursive: true });
writeFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');
process.exit(ok ? 0 : 1);
`;
const checkDef = (id, phase, expectedCase, expectedFailure) => ({
  id, argv: ['node', `test/${id === 'unit' ? 'calc' : id}.mjs`], cwd: '.', timeoutMs: 15000, expectedExitCodes: [0],
  ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure, testInputs: [`test/${id === 'unit' ? 'calc' : id}.mjs`] } } : {}),
  purpose: 'local-test', phase, dispatchInputs: [`test/${id === 'unit' ? 'calc' : id}.mjs`],
  report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase },
});
const integrationDef = (id, script, expectedCase) => ({ id, argv: ['node', `test/${script}.mjs`], cwd: '.', timeoutMs: 15000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: [`test/${script}.mjs`], report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase } });

function setupRepo(kind) {
  const dir = mkdtempSync(path.join(tmpdir(), `r6-real-${kind}-`));
  if (kind === 'complex') {
    writeFileSync(path.join(dir, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    writeFileSync(path.join(dir, 'test', 'task1.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport * as calc from '../calc.js';\nconst ok = typeof calc.add === 'function' && calc.add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/task1.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - task1 adds' : 'not ok 1 - task1 adds\\n# task1 broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
    writeFileSync(path.join(dir, 'test', 'task2.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport * as calc from '../calc.js';\nconst ok = calc.add(1, 2) === 3 && typeof calc.multiply === 'function' && calc.multiply(2, 3) === 6;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/task2.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - task2 adds' : 'not ok 1 - task2 adds\\n# task2 broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
    writeFileSync(path.join(dir, 'test', 'integration.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport * as calc from '../calc.js';\nconst ok = calc.add(1, 2) === 3 && calc.multiply(2, 3) === 6;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/integration.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - integration adds' : 'not ok 1 - integration adds\\n# integration broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
  } else if (kind === 'clean') {
    writeFileSync(path.join(dir, 'calc.js'), 'export function add(a, b) { return a + b; }\n');
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    writeFileSync(path.join(dir, 'test', 'calc.mjs'), calcTestScript);
    writeFileSync(path.join(dir, 'test', 'integration.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/integration.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - integration adds' : 'not ok 1 - integration adds\\n# integration broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
  } else {
    writeFileSync(path.join(dir, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    writeFileSync(path.join(dir, 'test', 'calc.mjs'), calcTestScript);
    writeFileSync(path.join(dir, 'test', 'integration.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/integration.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - integration adds' : 'not ok 1 - integration adds\\n# integration broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`);
  }
  writeFileSync(path.join(dir, 'README.md'), 'fixture readme\n');
  git(dir, 'init', '-q'); git(dir, 'config', 'user.email', 'r6@example.test'); git(dir, 'config', 'user.name', 'R6');
  git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'fixture');
  return dir;
}

function prepareAgentDir(kind) {
  const dir = mkdtempSync(path.join(tmpdir(), `r6-real-agent-${kind}-`));
  for (const name of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(sourceAgentDir, name))) cpSync(path.join(sourceAgentDir, name), path.join(dir, name));
  mkdirSync(path.join(dir, 'agents'), { recursive: true });
  mkdirSync(path.join(dir, 'workflows'), { recursive: true });
  if (existsSync(path.join(sourceAgentDir, 'npm', 'node_modules'))) { mkdirSync(path.join(dir, 'npm'), { recursive: true }); symlinkSync(path.join(sourceAgentDir, 'npm', 'node_modules'), path.join(dir, 'npm', 'node_modules'), 'dir'); }
  let prod = {};
  try { prod = JSON.parse(readFileSync(path.join(sourceAgentDir, 'settings.json'), 'utf8')); } catch { /* isolated fixture */ }
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme: 'catppuccin-mocha', quietStartup: true, packages: [], subagents: { defaultModel: model, defaultThinking: 'medium' }, approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  return dir;
}

function prepareWorkflowSettings(agentDir, project, checks, maxRisk = 'complex') {
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify(checks, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: realpathSync(project), allowedPaths: ['calc.js', 'README.md', 'test/**'], maxRisk }] }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'custom-translate.yaml'), `version: 3
id: translate
name: Translate
description: custom managed translation fixture
execution: managed
access: read-only
delivery: report
risk: { minimum: simple }
variants:
  simple:
    strategy: readonly
    requires: []
    stages:
      - { id: answer, kind: agent, agent: main, task: 'CUSTOM_TRANSLATE_R6_MARKER Translate the user text without modifying project files', output: { id: report, type: report } }
      - { id: done, kind: complete }
  standard:
    strategy: readonly
    requires: []
    stages:
      - { id: answer, kind: agent, agent: main, task: 'CUSTOM_TRANSLATE_R6_MARKER Translate the user text without modifying project files', output: { id: report, type: report } }
      - { id: done, kind: complete }
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: answer, kind: agent, agent: main, task: 'CUSTOM_TRANSLATE_R6_MARKER Translate the user text without modifying project files', output: { id: report, type: report } }
      - { id: done, kind: complete }
`);
}

function readRuns(agentDir) {
  const dir = path.join(agentDir, 'workflows', 'v3', 'runs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => existsSync(path.join(dir, name, 'state.json'))).map((name) => {
    try { return JSON.parse(readFileSync(path.join(dir, name, 'state.json'), 'utf8')).state; } catch { return undefined; }
  }).filter(Boolean).sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
}
function collectChildRuns(agentDir) {
  const root = path.join(agentDir, 'subagents', 'runs');
  const runs = [];
  if (!existsSync(root)) return runs;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) { walk(full); continue; }
      if (name !== 'run.json') continue;
      try {
        const record = JSON.parse(readFileSync(full, 'utf8'));
        runs.push({ agentId: record.agentId, state: record.state, agentDigest: record.agentDigest, runId: record.runId, attemptId: record.attemptId, error: record.error });
      } catch { /* ignore */ }
    }
  };
  walk(root);
  return runs;
}

class Rpc {
  constructor(child, logFile) {
    this.child = child; this.lines = []; this.pending = new Map(); this.events = []; this.notes = []; this.buffer = ''; this.stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      for (;;) {
        const index = this.buffer.indexOf('\n');
        if (index < 0) break;
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
        this.lines.push(line);
        let record; try { record = JSON.parse(line); } catch { continue; }
        this.events.push(record);
        if (record.type === 'response' && typeof record.id === 'string') { const resolve = this.pending.get(record.id); if (resolve) { this.pending.delete(record.id); resolve(record); } }
        if (record.type === 'extension_ui_request' && record.method === 'notify') this.notes.push(String(record.message ?? ''));
      }
    });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }
  write(value) { this.child.stdin.write(`${JSON.stringify(value)}\n`); }
  command(type, payload = {}, timeout = 120000) {
    return new Promise((resolve, reject) => {
      const id = `${type}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${type} timeout`)); }, timeout);
      this.pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
      this.write({ id, type, ...payload });
    });
  }
  async prompt(message, timeout = 300000, expectAgent = true, runDir = undefined, budgetCheck = undefined) {
    if (budgetCheck !== undefined) budgetCheck();
    const before = this.events.filter((event) => event.type === 'agent_settled').length;
    const response = await this.command('prompt', { message }, timeout);
    if (response?.success !== true) throw new Error(`proMPT_FAILED:${JSON.stringify(response)}`);
    if (expectAgent) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (this.events.filter((event) => event.type === 'agent_settled').length > before) break;
        if (runDir !== undefined && existsSync(runDir)) {
          try {
            const ids = readdirSync(runDir);
            for (const id of ids) {
              const state = JSON.parse(readFileSync(path.join(runDir, id, 'state.json'), 'utf8')).state;
              if (state?.status === 'completed' || state?.status === 'blocked' || state?.status === 'cancelled' || state?.cursor?.step === 'await-approval') {
                await this.command('abort', {}, 30000).catch(() => undefined);
                return response;
              }
            }
          } catch { /* state may be mid-write */ }
        }
        if (budgetCheck !== undefined) {
          try { budgetCheck(); } catch (error) {
            await this.command('abort', {}, 30000).catch(() => undefined);
            throw error;
          }
        }
        await sleep(50);
      }
      if (this.events.filter((event) => event.type === 'agent_settled').length === before) throw new Error('AGENT_SETTLE_TIMEOUT');
    }
    return response;
  }
  commandWithBudget(type, payload = {}, timeout = 120000, budgetCheck = undefined) {
    if (budgetCheck !== undefined) budgetCheck();
    let timer;
    let rejectBudget;
    const budgetPromise = new Promise((_, reject) => { rejectBudget = reject; });
    if (budgetCheck !== undefined) {
      timer = setInterval(() => {
        try { budgetCheck(); } catch (error) {
          if (timer !== undefined) { clearInterval(timer); timer = undefined; }
          this.command('abort', {}, 30000).catch(() => undefined);
          rejectBudget(error);
        }
      }, 50);
    }
    return Promise.race([this.command(type, payload, timeout), budgetPromise]).finally(() => {
      clearInterval(timer);
    });
  }
}

function scenarioDefinitions() {
  const managed = (name, workflow, opts = {}) => ({ name, workflow, risk: opts.risk ?? 'simple', target: opts.target ?? 'response', kind: opts.kind ?? 'code', goal: opts.goal });
  return [
    { name: 'native-zh', direct: true, prompt: '你好，请用中文简要解释：为什么离线恢复前必须先确认没有活跃写入者？只回答文字，不要调用工具。' },
    { name: 'native-en', direct: true, prompt: 'In two sentences explain why offline recovery must verify that no active writers remain before restoring state. Do not call tools.' },
    { name: 'custom-managed-selection', workflow: 'translate', risk: 'simple', kind: 'custom', goal: 'Translate this sentence into English: 本次变更已经通过验证。' },
    managed('feature-simple', 'feature', { kind: 'simple', goal: 'Fix add in calc.js. The failing test test/calc.mjs already exists; do not modify test/calc.mjs.' }),
    managed('feature-complex', 'feature', { kind: 'complex', risk: 'complex', goal: 'Fix add and add multiply in calc.js' }),
    managed('bug-fix', 'bug-fix', { kind: 'simple', goal: 'Fix the bug in calc.js so add(a,b) returns a+b. The regression test test/calc.mjs already exists; do not modify it.' }),
    managed('writing', 'writing', { risk: 'simple', kind: 'writing', goal: 'Write a concise README section titled Installation explaining that the package is installed from a frozen local tarball and verified with npm run test:packed.' }),
    managed('investigation', 'investigation', { risk: 'standard', kind: 'investigation', goal: 'Investigate README.md and calc.js and report the current behavior with evidence. When delivering the final report, your assistant message must contain exactly the submitted report body and nothing else.' }),
    managed('review', 'review', { risk: 'simple', kind: 'review', goal: 'Independently review the fixture repository for correctness and report your findings. When delivering the final report, your assistant message must contain exactly the submitted report body and nothing else.' }),
  ];
}

const scenarios = scenarioDefinitions().filter((entry) => only === undefined || only.split(',').includes(entry.name));

async function runScenario(scenario) {
  if (totalAssistantMessages >= maxRequests) throw new Error(`MODEL_REQUEST_BUDGET_EXHAUSTED:${totalAssistantMessages}/${maxRequests}`);
  const kind = scenario.kind ?? 'direct';
  const project = scenario.direct ? mkdtempSync(path.join(tmpdir(), `r6-real-direct-`)) : setupRepo(kind === 'complex' ? 'complex' : kind === 'writing' ? 'clean' : 'simple');
  const agentDir = prepareAgentDir(scenario.name);
  const budgetCheck = () => {
    const observed = totalAssistantMessages + countAssistantMessages(agentDir);
    if (observed >= maxRequests) throw new Error(`MODEL_REQUEST_BUDGET_EXHAUSTED:${observed}/${maxRequests}`);
  };
  const checks = kind === 'complex'
    ? { task1: checkDef('task1', 'red-green', 'task1 adds', 'task1 broken'), task2: checkDef('task2', 'red-green', 'task2 adds', 'task2 broken'), integration: integrationDef('integration', 'integration', 'integration adds') }
    : { unit: checkDef('unit', 'red-green', 'calc adds', 'calc broken'), integration: integrationDef('integration', 'integration', 'integration adds') };
  if (scenario.direct) prepareWorkflowSettings(agentDir, project, checks, 'complex');
  else prepareWorkflowSettings(agentDir, project, checks, scenario.risk === 'complex' ? 'complex' : scenario.risk === 'standard' ? 'standard' : 'simple');
  if (scenario.workflow === 'investigation') {
    writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: realpathSync(project), allowedPaths: ['calc.js', 'README.md', 'test/**', '.git/**'], maxRisk: scenario.risk === 'complex' ? 'complex' : scenario.risk === 'standard' ? 'standard' : 'simple' }] }, null, 2));
  }
  if (scenario.direct) writeFileSync(path.join(project, 'README.md'), 'direct fixture\n');
  const logFile = path.join(agentDir, 'r6-real-events.jsonl');
  const driverResult = path.join(agentDir, 'r6-real-driver.json');
  const child = spawn(piBin, [
    '--agent-dir', agentDir, '--session-dir', path.join(agentDir, 'sessions'), '--mode', 'rpc',
    '--no-extensions', '-e', driver, '-e', gateExtension, '-e', subagentsBundle, '-e', workflowBundle,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--tools', 'workflow,read,grep,find,ls,edit,write',
    '--model', model,
  ], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_APPROVAL_ACTIVITY: '1', R6_REAL_LOG: logFile, R6_REAL_RESULT: driverResult }, stdio: ['pipe', 'pipe', 'pipe'] });
  const rpc = new Rpc(child, logFile);
  await sleep(1200);
  const started = Date.now();
  let resultForFailure;
  let errorForFailure;
  let scenarioPassed = false;
  let scenarioAssistantMessages = 0;
  try {
    if (scenario.workflow !== undefined) await rpc.prompt(`/workflow use ${scenario.workflow}`, 60000, false);
    if (!scenario.direct) {
      if (scenario.risk !== undefined && scenario.risk !== 'simple') await rpc.prompt(`/workflow risk ${scenario.risk}`, 60000, false);
      if (scenario.target !== undefined && scenario.target !== 'response') await rpc.prompt(`/workflow target ${scenario.target}`, 60000, false);
    }
    const initialStage = scenario.workflow === 'investigation' ? 'analysis' : 'discover';
    const initial = scenario.direct ? scenario.prompt : scenarioPrompt(scenario, { stageId: initialStage, step: 'enter', risk: scenario.risk });
    const runsDir = path.join(agentDir, 'workflows', 'v3', 'runs');
    await rpc.prompt(initial, promptTimeout, true, runsDir, budgetCheck);
    let finalRun;
    if (!scenario.direct && readRuns(agentDir).length === 0) throw new Error('NO_WORKFLOW_RUN_CREATED');
    for (let step = 0; step < 8; step += 1) {
      await sleep(350);
      if (scenario.direct) break;
      const runs = readRuns(agentDir);
      finalRun = runs[0];
      if (finalRun === undefined) { await rpc.prompt('Continue the workflow. Call the workflow tool with the required action and JSON content.', promptTimeout, true, runsDir, budgetCheck); continue; }
      if (finalRun.status === 'completed') break;
      if (finalRun.status === 'blocked' || finalRun.status === 'cancelled') break;
      const stage = finalRun.stages.find((entry) => entry.id === finalRun.cursor.stageId);
      if (stage?.kind === 'approval' || finalRun.cursor.step === 'await-approval') {
        const challengeId = finalRun.approvalChallenge?.challengeId;
        const approvalCommand = `/workflow approve ${finalRun.cursor.stageId}${typeof challengeId === 'string' && challengeId.length > 0 ? ` ${challengeId}` : ''}`;
        const response = await rpc.commandWithBudget('prompt', { message: approvalCommand }, 600000, budgetCheck);
        if (response?.success !== true) throw new Error(`APPROVE_FAILED:${JSON.stringify(response)}`);
        await sleep(400);
        budgetCheck();
        continue;
      }
      if (scenario.kind === 'investigation' && finalRun.status === 'running' && stage?.kind === 'agent' && stage.agent !== 'main') {
        await sleep(500);
        continue;
      }
      const prompt = scenarioPrompt(scenario, { stageId: finalRun.cursor.stageId, step: finalRun.cursor.step, stageKind: stage?.kind, risk: finalRun.risk }, finalRun);
      await rpc.prompt(prompt, promptTimeout, true, runsDir, budgetCheck);
    }
    const runs = readRuns(agentDir);
    finalRun = runs[0];
    const driverState = existsSync(driverResult) ? JSON.parse(readFileSync(driverResult, 'utf8')) : { calls: [], toolResults: [], providerRequests: [], notifications: [] };
    const childRuns = collectChildRuns(agentDir);
    const flags = driverState.providerRequests ?? [];
    const checksResult = scenario.direct
      ? {
        realProviderRequest: flags.length > 0,
        expectedInjection: (scenario.expect ?? []).every((flag) => flags.some((entry) => entry.flags?.[flag] === true)),
        nativeNoWorkflowInjection: flags.length > 0 && flags.every((entry) => !entry.flags?.hasWorkflowInstruction && !entry.flags?.hasCatalog && !entry.flags?.hasStage),
        noWorkflowRun: runs.length === 0,
        noWriteCalls: !(driverState.calls ?? []).some((call) => ['write', 'edit', 'bash'].includes(call.toolName)),
        assistantSettled: countAssistantMessages(agentDir) > 0,
      }
      : {
        realProviderRequest: flags.length > 0,
        workflowInstructionInjected: flags.some((entry) => entry.flags?.hasWorkflowInstruction || entry.flags?.hasCatalog),
        runCompleted: finalRun?.status === 'completed',
        ...(scenario.kind === 'custom' ? {
          customWorkflowSelected: finalRun?.workflowId === 'translate',
          expectedCustomInjection: flags.some((entry) => entry.flags?.hasCustomTranslate && entry.flags?.hasTranslatePrompt),
          workflowToolCalled: (driverState.calls ?? []).some((call) => call.toolName === 'workflow'),
          originClean: git(project, 'status', '--porcelain') === '',
        } : {}),
        ...(scenario.kind === 'simple' && (scenario.workflow === 'feature' || scenario.workflow === 'bug-fix') ? {
          projectModified: git(project, 'status', '--porcelain') !== '',
          fixApplied: readFileSync(path.join(project, 'calc.js'), 'utf8').includes('a + b'),
          workflowToolCalled: (driverState.calls ?? []).some((call) => call.toolName === 'workflow'),
          writeToolCalled: (driverState.calls ?? []).some((call) => call.toolName === 'write' || call.toolName === 'edit'),
          redCheckRecorded: (finalRun?.checkRecords ?? []).some((record) => record.phase === 'red'),
          greenCheckRecorded: (finalRun?.checkRecords ?? []).some((record) => record.phase === 'green'),
          integrationCheckRecorded: (finalRun?.checkRecords ?? []).some((record) => record.phase === 'integration' && record.passed),
          reviewRecorded: (finalRun?.reviews ?? []).length >= 1,
        } : {
          originClean: git(project, 'status', '--porcelain') === '',
          workflowToolCalled: (driverState.calls ?? []).some((call) => call.toolName === 'workflow') || scenario.kind === 'writing' || scenario.kind === 'investigation' || scenario.kind === 'review',
        }),
        ...(scenario.name === 'feature-complex' ? {
          approvalsRecorded: (finalRun?.approvals ?? []).length >= 2,
          twoTasksBound: (finalRun?.taskBindings ?? []).length >= 2,
          redChecksRecorded: (finalRun?.checkRecords ?? []).filter((record) => record.phase === 'red').length >= 2,
          greenChecksRecorded: (finalRun?.checkRecords ?? []).filter((record) => record.phase === 'green').length >= 2,
          worktreeUsed: finalRun?.worktree !== undefined,
        } : {}),
        ...(scenario.kind === 'writing' ? { writerChildRun: finalRun?.strategy !== 'serial-sdd' ? true : childRuns.some((run) => run.agentId === 'writer') } : {}),
        ...(scenario.kind === 'investigation' ? { investigatorChildRun: childRuns.some((run) => run.agentId === 'investigator') } : {}),
        ...(scenario.kind === 'review' ? { reviewerChildRun: childRuns.some((run) => run.agentId === 'reviewer') && (finalRun?.reviews ?? []).length >= 1 } : {}),
      };
    const passed = Object.values(checksResult).every(Boolean);
    const assistantMessages = countAssistantMessages(agentDir);
    const result = {
      name: scenario.name, passed, startedAt: started, durationMs: Date.now() - started, assistantMessages,
      model, projectKind: kind, checks: checksResult,
      finalRun: finalRun === undefined ? null : {
        id: finalRun.id, workflowId: finalRun.workflowId, status: finalRun.status, risk: finalRun.risk, strategy: finalRun.strategy,
        blockReason: finalRun.blockReason ?? null, cursor: finalRun.cursor, approvals: finalRun.approvals?.length ?? 0,
        reviews: finalRun.reviews?.length ?? 0, checkRecords: finalRun.checkRecords?.length ?? 0, taskBindings: finalRun.taskBindings?.length ?? 0,
        artifacts: (finalRun.artifacts ?? []).map((artifact) => ({ id: artifact.id, type: artifact.type, stageId: artifact.stageId, content: JSON.stringify(artifact.content ?? null).slice(0, 3000) })), worktree: finalRun.worktree !== undefined, taskBindingsDetail: finalRun.taskBindings ?? [],
      },
      providerRequests: flags.slice(0, 20),
      toolCalls: (driverState.calls ?? []).map((call) => call.toolName),
      childRuns,
      notifications: driverState.notifications ?? [],
      stderrTail: rpc.stderr.slice(-1000),
    };
    resultForFailure = result;
    scenarioPassed = passed;
    scenarioAssistantMessages = assistantMessages;
    return result;
  } catch (error) {
    errorForFailure = error;
    try {
      const counted = countAssistantMessages(agentDir);
      scenarioAssistantMessages = counted;
      if (error instanceof Error) error.assistantMessages = counted;
    } catch { /* best effort count for failed case */ }
    throw error;
  } finally {
    try { child.stdin.end(); } catch { /* ignore */ }
    await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500); child.on('close', () => { clearTimeout(timer); resolve(); }); });
    if (!scenarioPassed) {
      try {
        const saved = preserveFailureScene(scenario, project, agentDir, {
          passed: scenarioPassed,
          assistantMessages: scenarioAssistantMessages,
          error: errorForFailure instanceof Error ? errorForFailure.message : undefined,
        });
        if (resultForFailure !== undefined) resultForFailure.failureScene = saved;
        if (errorForFailure instanceof Error) errorForFailure.failureScene = saved;
        console.error(`preserved failure scene: ${saved}`);
      } catch (preserveError) {
        console.error(`failure scene preservation failed: ${preserveError instanceof Error ? preserveError.message : String(preserveError)}`);
      }
    }
    rmSync(project, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  }
}

function scenarioPrompt(scenario, state, finalRun) {
  const base = scenario.goal ?? 'Continue the workflow.';
  const reportSubmit = (body) => `Call workflow tool action=submit with content ${JSON.stringify({ body, coverage: ['README.md'], evidenceRefs: ['README.md'] })}.`;
  if (scenario.kind === 'custom') {
    if (state.step === 'enter' || state.stageId === 'answer') return `${base} ${reportSubmit('This change has been verified.')}`;
    return 'Continue the current workflow stage. Follow the system prompt and call the workflow tool if submission is required.';
  }
  if (scenario.kind === 'simple' && state.stageId === 'discover') {
    return `${base} Call workflow tool action=submit with content {"goal":${JSON.stringify(base)},"acceptance":["test/calc.mjs passes"],"scopeProposal":["calc.js"]}.`;
  }
  if (scenario.kind === 'complex') {
    if (state.stageId === 'discover') {
      return `Fix calc.js: add(a,b) must return a+b and multiply(a,b) must be added returning a*b. The tests test/task1.mjs, test/task2.mjs and test/integration.mjs already exist. Call workflow tool action=submit with content {"goal":"Fix add and add multiply in calc.js using exactly two tasks t1 and t2; requirements acceptance ids are A1 and A2; spec acceptance must be exactly [A1,A2]; plan tasks must contain acceptance arrays with exact IDs only: t1 acceptance [A1], t2 acceptance [A2], never descriptive text. The spec design must explicitly instruct the planner to use only exact acceptance IDs.","acceptance":["A1","A2"],"scopeProposal":["calc.js"]}.`;
    }
    return 'Continue the current workflow stage. Follow the system prompt and call the workflow tool if submission is required.';
  }
  if (scenario.kind === 'writing') {
    if (state.stageId === 'research' || (state.stageId === 'discover' && state.step === 'enter')) return `Research the fixture repository for the requested README section. ${reportSubmit('Research notes: fixture README.md and package.json are the available sources; no external facts required.')}`;
    if (state.stageId === 'outline') return `Draft an outline for the Installation section. ${reportSubmit('Outline: explain installation from a frozen local tarball and verification with npm run test:packed.')}`;
    return 'Continue the current workflow stage. Follow the system prompt and call the workflow tool if submission is required.';
  }
  if (state.stageId === 'implement' && state.step === 'red') {
    return 'Call workflow tool action=submit with phase "red" and no content. The failing test test/calc.mjs already exists.';
  }
  if (state.stageId === 'implement' && state.step === 'green') {
    return 'Use the edit or write tool to fix calc.js so add(a,b) returns a + b. Do not modify test/calc.mjs. Then call workflow tool action=submit with phase "green".';
  }
  if (scenario.kind === 'review' && (state.stageId === 'reconcile' || state.step === 'enter')) {
    const reviews = (finalRun?.artifacts ?? []).filter((artifact) => artifact.type === 'review');
    const coverage = [...new Set([...reviews.map((artifact) => artifact.id), ...reviews.flatMap((artifact) => (Array.isArray(artifact.content?.findings) ? artifact.content.findings.map((finding) => finding?.id).filter((id) => typeof id === 'string') : []))])];
    if (coverage.length === 0) return `${base} After the automatic independent reviews complete, at the reconcile stage read the workflow stage prompt INPUTS, then call workflow tool action=submit with content {"body":"Reconciled review report; all findings retained with evidence.","coverage":["first","second", ...every finding id from INPUTS],"evidenceRefs":[]}. Coverage must contain every review artifact id and every finding id present in the stage INPUTS.`;
    return `Call workflow tool action=submit with content {"body":"Reconciled review report; all findings retained with evidence.","coverage":${JSON.stringify(coverage)},"evidenceRefs":[]}. Coverage must contain every review input id and every finding id.`;
  }
  if (scenario.kind === 'investigation') {
    if (state.stageId === 'analysis' && state.step === 'enter' && state.risk === 'standard') {
      return `${base} Call workflow tool action=submit with no content to run the delegated investigator stage.`;
    }
    const body = (finalRun?.artifacts ?? []).map((artifact) => artifact.content).find((content) => typeof content === 'object' && content !== null && typeof content.body === 'string')?.body;
    if (typeof body === 'string' && (finalRun?.status === 'finalizing' || finalRun?.status === 'running' || finalRun?.cursor?.stageId === 'done' || finalRun?.deliveryReceipt !== undefined)) {
      return `Reply with exactly the following text and nothing else:\n${body}`;
    }
    return base;
  }
  return 'Continue the current workflow stage. Follow the system prompt and call the workflow tool if submission is required.';
}

const cases = [];
if (typeof replayFile === 'string') {
  const replay = JSON.parse(readFileSync(replayFile, 'utf8'));
  for (const entry of replay.cases ?? []) cases.push(entry);
  totalAssistantMessages = Number(replay.requestBudget?.assistantMessagesObserved ?? 0);
  console.log(`replay ${cases.length} cases from ${replayFile}`);
} else {
for (const scenario of scenarios) {
  if (totalAssistantMessages >= maxRequests) {
    cases.push({ name: scenario.name, passed: false, skipped: true, error: `MODEL_REQUEST_BUDGET_EXHAUSTED:${totalAssistantMessages}/${maxRequests}`, checks: {} });
    console.log(`${scenario.name}: SKIP budget exhausted`);
    continue;
  }
  try {
    const result = await runScenario(scenario);
    totalAssistantMessages += result.assistantMessages ?? 0;
    if (totalAssistantMessages > maxRequests) {
      result.passed = false;
      result.error = `MODEL_REQUEST_BUDGET_EXHAUSTED:${totalAssistantMessages}/${maxRequests}`;
    }
    cases.push(result);
    console.log(`${scenario.name}: ${result.passed ? 'PASS' : 'FAIL'} ${JSON.stringify(result.checks)}`);
  } catch (error) {
    const counted = error instanceof Error && typeof error.assistantMessages === 'number' ? error.assistantMessages : 0;
    const failureScene = error instanceof Error && typeof error.failureScene === 'string' ? error.failureScene : undefined;
    totalAssistantMessages += counted;
    const failed = {
      name: scenario.name, passed: false, error: error instanceof Error ? error.message : String(error), checks: {},
      ...(counted === 0 ? {} : { assistantMessages: counted }),
      ...(failureScene === undefined ? {} : { failureScene }),
    };
    cases.push(failed);
    console.log(`${scenario.name}: FAIL ${failed.error}`);
  }
}
}
let mergedCases = cases;
let priorBudget = 0;
let priorReport;
if (typeof mergeFile === 'string' && existsSync(mergeFile)) {
  const prior = JSON.parse(readFileSync(mergeFile, 'utf8'));
  priorBudget = prior.requestBudget?.assistantMessagesObserved ?? 0;
  const byName = new Map((prior.cases ?? []).map((entry) => [entry.name, entry]));
  for (const entry of cases) byName.set(entry.name, entry);
  mergedCases = [...byName.values()].sort((left, right) => scenarioDefinitions().findIndex((item) => item.name === left.name) - scenarioDefinitions().findIndex((item) => item.name === right.name));
  priorReport = { path: path.relative(manifestDir, path.resolve(mergeFile)).split(path.sep).join('/'), sha256: sha256(path.resolve(mergeFile)) };
}
const report = {
  version: 1, testId: 'T19', generatedAt: new Date().toISOString(),
  providerMode: 'real', authorized: true, authorizedBy: value('--authorized-by', 'user'), authorizationNote: value('--authorization-note', 'explicit user approval in session'),
  model, models: [model],
  environment: {
    workflowBundleSha256: sha256(workflowBundle), subagentsBundleSha256: sha256(subagentsBundle),
    subagentsCommit: (() => { try { return git(path.join(repo, '..', 'pi-subagents'), 'rev-parse', 'HEAD'); } catch { return 'unknown'; } })(),
    gateCommit: (() => { try { return git(path.join(repo, '..', 'pi-approval-gate'), 'rev-parse', 'HEAD'); } catch { return 'unknown'; } })(),
    piWorkflowCommit: (() => { try { return git(repo, 'rev-parse', 'HEAD'); } catch { return 'unknown'; } })(),
  },
  cases: mergedCases,
  mergedPriorReport: mergeFile ?? null,
  ...(priorReport === undefined ? {} : { priorReport }),
  requestBudget: { maxRequests, hardCapEnforced: true, assistantMessagesObserved: totalAssistantMessages, priorEvidenceAssistantMessages: priorBudget },
  allPassed: mergedCases.length === 9 && mergedCases.every((entry) => entry.passed),
};
writeJson(outFile, report);
if (!report.allPassed) process.exitCode = 1;
