// V3.2.0 H3 真实 Pi RPC 探针：隔离 agentDir/workspace，使用 faux provider，不调用付费模型。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const workspace = path.resolve(repo, '..');
const evidenceDir = path.join(repo, 'docs', 'v320', 'h3-evidence');
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.V320_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const workflowBundle = path.join(repo, 'bundle', 'index.js');
const subagentsBundle = path.join(workspace, 'pi-subagents', 'bundle', 'index.js');
const gateExtension = path.join(workspace, 'pi-approval-gate', 'index.ts');
const driver = path.join(repo, 'probes', 'v320-h0-driver.mjs');

mkdirSync(evidenceDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJsonl = (file) => !existsSync(file) ? [] : readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
  try { return JSON.parse(line); } catch { return { event: 'unparsable', line }; }
});

function gitFixture(project) {
  execFileSync('git', ['init', '-q'], { cwd: project });
  execFileSync('git', ['config', 'user.email', 'h3@example.test'], { cwd: project });
  execFileSync('git', ['config', 'user.name', 'H3'], { cwd: project });
  writeFileSync(path.join(project, 'README.md'), 'H3 fixture\n');
  execFileSync('git', ['add', '.'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: project });
}

function createEnv(name) {
  const root = mkdtempSync(path.join(tmpdir(), `v320-h3-${name}-`));
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  const sessions = path.join(root, 'sessions');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(project, { recursive: true });
  mkdirSync(sessions, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({
    subagents: { defaultModel: 'v320-faux/h0', defaultThinking: 'medium' },
    approvalGate: { activity: true },
  }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({
    projectRoots: [project],
    preauthorizedScopes: [{ root: project, allowedPaths: ['.'], maxRisk: 'complex' }],
  }, null, 2));
  gitFixture(project);
  return { root, agentDir, project, sessions };
}

class Rpc {
  constructor(child) {
    this.child = child;
    this.lines = [];
    this.responses = new Map();
    this.buffer = '';
    this.stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      for (;;) {
        const index = this.buffer.indexOf('\n');
        if (index < 0) break;
        const line = this.buffer.slice(0, index).replace(/\r$/, '');
        this.buffer = this.buffer.slice(index + 1);
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        this.lines.push(record);
        if (record.type === 'response' && typeof record.id === 'string' && this.responses.has(record.id)) {
          const resolve = this.responses.get(record.id);
          this.responses.delete(record.id);
          resolve(record);
        }
      }
    });
    child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }
  request(record, timeoutMs = 20000) {
    const id = `h3-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.responses.delete(id); reject(new Error(`timeout waiting for ${record.type}`)); }, timeoutMs);
      this.responses.set(id, (response) => { clearTimeout(timer); resolve(response); });
      this.child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
    });
  }
  settledCount() {
    return this.lines.filter((record) => record.type === 'agent_settled').length;
  }
  async prompt(message, { expectAgent = true, timeoutMs = 30000 } = {}) {
    const previous = this.settledCount();
    const response = await this.request({ type: 'prompt', message }, timeoutMs + 5000);
    if (expectAgent && response.success === true) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && this.settledCount() <= previous) await sleep(50);
    }
    return response;
  }
  close() {
    try { this.child.stdin.end(); } catch {}
    return new Promise((resolve) => {
      const timer = setTimeout(() => { try { this.child.kill('SIGKILL'); } catch {} resolve(); }, 2500);
      this.child.on('close', () => { clearTimeout(timer); resolve(); });
    });
  }
}

function startRpc(env, name, { extensions, responses }) {
  const logFile = path.join(env.root, `${name}.jsonl`);
  const args = [
    '--agent-dir', env.agentDir,
    '--session-dir', env.sessions,
    '--no-extensions',
    ...extensions.flatMap((entry) => ['-e', entry]),
    '--offline',
    '--no-skills',
    '--no-prompt-templates',
    '--no-themes',
    '--no-context-files',
    '--model', 'v320-faux/h0',
    '--mode', 'rpc',
  ];
  const child = spawn(piBin, args, {
    cwd: env.project,
    env: { ...process.env, PI_CODING_AGENT_DIR: env.agentDir, V320_LOG: logFile, V320_PI_AI: piAi, V320_RESPONSES: JSON.stringify(responses) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return { rpc: new Rpc(child), logFile };
}

function summarizeRuns(agentDir) {
  const dir = path.join(agentDir, 'workflows', 'v3', 'runs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((id) => {
    const stateFile = path.join(dir, id, 'state.json');
    if (!existsSync(stateFile)) return undefined;
    const state = JSON.parse(readFileSync(stateFile, 'utf8')).state;
    return { id, workflowId: state.workflowId, target: state.target, status: state.status, cursor: state.cursor, goal: state.goal, goalSnapshot: state.goalSnapshot, g0Receipt: state.g0Receipt };
  }).filter(Boolean);
}

async function runScenario(name, { extensions, responses, steps }) {
  const env = createEnv(name);
  const startedAt = Date.now();
  const { rpc, logFile } = startRpc(env, name, { extensions, responses });
  const outputs = [];
  const errors = [];
  console.error(`[h3] scenario ${name}`);
  try {
    await rpc.request({ type: 'get_state' }, 15000).catch((error) => { errors.push(`get_state: ${String(error)}`); });
    for (const step of steps) {
      try {
        outputs.push(await rpc.prompt(step.prompt, { expectAgent: step.expectAgent ?? true, timeoutMs: step.timeoutMs ?? 30000 }));
      } catch (error) {
        errors.push(`${step.prompt}: ${String(error)}`);
        break;
      }
      await sleep(150);
    }
  } finally {
    await rpc.close();
  }
  const events = readJsonl(logFile);
  const runs = summarizeRuns(env.agentDir);
  const summary = {
    name,
    durationMs: Date.now() - startedAt,
    errors,
    events: events.filter((event) => ['extension_load', 'session_start', 'input', 'before_agent_start', 'tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'projection_v2', 'agent_settled'].includes(event.event)),
    runs,
    responseSuccess: outputs.map((response) => response?.success ?? false),
    notifications: rpc.lines.filter((line) => line.type === 'extension_ui_request' && line.method === 'notify').map((line) => String(line.message ?? '')),
    stderrTail: rpc.stderr.slice(-1000),
    stdoutTail: rpc.lines.slice(0, 5),
  };
  rmSync(env.root, { recursive: true, force: true });
  return summary;
}

const installedExtensions = [driver, gateExtension, subagentsBundle, workflowBundle];
const results = {};

results.nativeInstalled = await runScenario('native-installed-100', {
  extensions: installedExtensions,
  responses: Array.from({ length: 130 }, () => 'NATIVE_OK'),
  steps: Array.from({ length: 100 }, (_, index) => ({ prompt: `native request ${index}` })),
});

results.nativePlain = await runScenario('native-plain', {
  extensions: [driver],
  responses: Array.from({ length: 130 }, () => 'NATIVE_PLAIN_OK'),
  steps: Array.from({ length: 100 }, (_, index) => ({ prompt: `native request ${index}` })),
});

results.useWriting = await runScenario('use-writing-project-file', {
  extensions: installedExtensions,
  responses: [
    { calls: [{ name: 'bash', args: { command: 'printf V320_H3_BASH_OK' } }] },
    { calls: [{ name: 'probe_unknown_tool', args: { value: 'h3' } }] },
    { text: 'RESEARCH_DONE' },
    { text: 'ACTIVE_FOLLOWUP_DONE' },
  ],
  steps: [
    { prompt: '/workflow use writing', expectAgent: false },
    { prompt: '请研究并撰写公众号文章，将 HTML 文件保存到 README.md' },
    { prompt: '请研究并撰写公众号文章，将 HTML 文件保存到 README.md' },
  ],
});

results.pin = await runScenario('pin-investigation', {
  extensions: installedExtensions,
  responses: ['INVESTIGATION_DONE', 'PIN_STATUS_DONE'],
  steps: [
    { prompt: '/workflow pin investigation', expectAgent: false },
    { prompt: 'investigate runtime facts' },
    { prompt: '/workflow status', expectAgent: false },
  ],
});

results.auto = await runScenario('auto-low-confidence-vs-routing', {
  extensions: installedExtensions,
  responses: [
    'NATIVE_LOW_CONFIDENCE_OK',
    { calls: [{ name: 'workflow', args: { action: 'select', workflowId: 'investigation', goal: 'fix login bug in calc.js' } }] },
    'AUTO_ROUTE_DONE',
  ],
  steps: [
    { prompt: '/workflow auto', expectAgent: false },
    { prompt: '/workflow status', expectAgent: false },
    { prompt: 'ordinary question' },
    { prompt: 'fix login bug in calc.js' },
  ],
});

results.plan = await runScenario('plan-mode', {
  extensions: installedExtensions,
  responses: ['PLAN_OK'],
  steps: [
    { prompt: '/workflow plan on', expectAgent: false },
    { prompt: '/workflow status', expectAgent: false },
    { prompt: 'hello' },
    { prompt: '/workflow plan off', expectAgent: false },
  ],
});

const nativeInjection = results.nativeInstalled.events.filter((event) => event.event === 'before_agent_start' && event.containsWorkflow);
const nativePlainInjection = results.nativePlain.events.filter((event) => event.event === 'before_agent_start' && event.containsWorkflow);
const useTools = results.useWriting.events.filter((event) => event.event === 'tool_execution_end' || event.event === 'tool_result');
const autoBefore = results.auto.events.filter((event) => event.event === 'before_agent_start');
const pinRuns = results.pin.runs;

results.assertions = {
  native100NoWorkflowInjection: results.nativeInstalled.events.filter((event) => event.event === 'before_agent_start').length >= 100
    && results.nativePlain.events.filter((event) => event.event === 'before_agent_start').length >= 100
    && nativeInjection.length === 0 && nativePlainInjection.length === 0
    && results.nativeInstalled.responseSuccess.every(Boolean) && results.nativePlain.responseSuccess.every(Boolean),
  nativeNoRuns: results.nativeInstalled.runs.length === 0 && results.nativePlain.runs.length === 0,
  writingTargetProjectFile: results.useWriting.runs.length === 1 && results.useWriting.runs[0]?.target === 'project-file',
  writingG0Receipt: results.useWriting.runs[0]?.g0Receipt?.source === 'settings-preauthorized' && /^[a-f0-9]{64}$/u.test(results.useWriting.runs[0]?.g0Receipt?.planDigest ?? ''),
  writingNativeBashAndUnknownTool: useTools.some((event) => String(event.contentText ?? '').includes('V320_H3_BASH_OK')) && useTools.some((event) => String(event.contentText ?? '').includes('PROBE_TOOL_OK:h3')),
  activeFollowupNoDuplicateRun: results.useWriting.runs.length === 1 && results.useWriting.responseSuccess.length === 3,
  pinPersistentRun: pinRuns.length === 1 && pinRuns[0]?.workflowId === 'investigation',
  autoStatusAndLowConfidenceNative: results.auto.notifications.some((message) => message.includes('mode=auto')) && results.auto.responseSuccess.length === 4,
  autoHighConfidenceRouting: results.auto.runs.length === 1 && results.auto.runs[0]?.workflowId === 'investigation' && autoBefore.length >= 2,
  planStatusAndNoRun: results.plan.notifications.some((message) => message.includes('plan: on')) && results.plan.notifications.some((message) => message.includes('plan=plan')) && results.plan.runs.length === 0,
};

writeFileSync(path.join(evidenceDir, 'real-probe.json'), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results.assertions, null, 2));
if (Object.values(results.assertions).some((value) => value !== true)) process.exit(1);
