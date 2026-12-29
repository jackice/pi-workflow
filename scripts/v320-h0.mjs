// V3.2.0 H0 实机取证运行器：隔离 agentDir/workspace，不修改生产配置，不调用付费模型。
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const workspace = path.resolve(repo, '..');
const evidenceDir = path.join(repo, 'docs', 'v320', 'h0');
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.V320_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const workflowBundle = path.join(repo, 'bundle', 'index.js');
const subagentsBundle = path.join(workspace, 'pi-subagents', 'bundle', 'index.js');
const gateExtension = path.join(workspace, 'pi-approval-gate', 'index.ts');
const driver = path.join(repo, 'probes', 'v320-h0-driver.mjs');
const tuiDriver = path.join(repo, 'probes', 'v320-tui-driver.mjs');
const prodNpm = path.join(homedir(), '.pi', 'agent', 'npm', 'node_modules');

mkdirSync(evidenceDir, { recursive: true });
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const writeJson = (name, value) => writeFileSync(path.join(evidenceDir, name), `${JSON.stringify(value, null, 2)}\n`);
const readJsonl = (file) => {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return { event: 'unparsable', line }; }
  });
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function gitFixture(project) {
  execFileSync('git', ['init', '-q'], { cwd: project });
  execFileSync('git', ['config', 'user.email', 'h0@example.test'], { cwd: project });
  execFileSync('git', ['config', 'user.name', 'H0'], { cwd: project });
  writeFileSync(path.join(project, 'README.md'), 'H0 fixture\n');
  execFileSync('git', ['add', '.'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: project });
}

function createEnv(name, { git = true, skills = false, settings = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), `v320-h0-${name}-`));
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  const sessions = path.join(root, 'sessions');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(project, { recursive: true });
  mkdirSync(sessions, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({
    subagents: { defaultModel: 'v320-faux/h0', defaultThinking: 'medium' },
    approvalGate: { activity: true },
    ...settings,
  }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({
    projectRoots: [project],
    preauthorizedScopes: [{ root: project, allowedPaths: ['.'], maxRisk: 'complex' }],
  }, null, 2));
  if (git) gitFixture(project);
  if (skills) {
    mkdirSync(path.join(agentDir, 'skills', 'v320-local'), { recursive: true });
    writeFileSync(path.join(agentDir, 'skills', 'v320-local', 'SKILL.md'), '---\nname: v320-local\ndescription: V320 H0 local Bash-backed skill fixture\n---\n\nUse Bash to echo V320_LOCAL_SKILL_OK.\n');
    const last30days = path.join(homedir(), '.pi', 'agent', 'skills', 'last30days');
    if (existsSync(last30days)) symlinkSync(last30days, path.join(agentDir, 'skills', 'last30days'), 'dir');
  }
  return { root, agentDir, project, sessions };
}

class Rpc {
  constructor(child, logFile) {
    this.child = child;
    this.logFile = logFile;
    this.lines = [];
    this.responses = new Map();
    this.notifications = [];
    this.buffer = '';
    this.stdout = '';
    this.stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      this.stdout += chunk;
      this.buffer += chunk;
      for (;;) {
        const index = this.buffer.indexOf('\n');
        if (index < 0) break;
        const line = this.buffer.slice(0, index).replace(/\r$/, '');
        this.buffer = this.buffer.slice(index + 1);
        let record;
        try { record = JSON.parse(line); } catch { record = undefined; }
        if (record === undefined) continue;
        this.lines.push(record);
        if (record.type === 'response' && typeof record.id === 'string' && this.responses.has(record.id)) {
          const resolve = this.responses.get(record.id);
          this.responses.delete(record.id);
          resolve(record);
        }
        if (record.type === 'extension_ui_request' && record.method === 'notify') this.notifications.push(String(record.message ?? ''));
      }
    });
    child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }
  request(record, timeoutMs = 30000) {
    const id = `h0-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.responses.delete(id);
        reject(new Error(`timeout waiting for ${record.type}`));
      }, timeoutMs);
      this.responses.set(id, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      this.child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
    });
  }
  settledCount() {
    return this.lines.filter((record) => record.type === 'agent_settled').length;
  }
  async waitSettled(previous, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.settledCount() > previous) return true;
      await sleep(50);
    }
    return false;
  }
  async prompt(message, { expectAgent = true, timeoutMs = 30000 } = {}) {
    const previous = this.settledCount();
    const response = await this.request({ type: 'prompt', message }, timeoutMs + 5000);
    if (expectAgent && response.success === true && response.data?.disposition !== 'handled') {
      await this.waitSettled(previous, timeoutMs);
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

function startRpc(env, name, { extensions, responses, envExtra = {}, skills = false, extraArgs = [] }) {
  const logFile = path.join(env.root, `${name}.jsonl`);
  const args = [
    '--agent-dir', env.agentDir,
    '--session-dir', env.sessions,
    '--no-extensions',
    ...extensions.flatMap((entry) => ['-e', entry]),
    '--offline',
    ...(skills ? [] : ['--no-skills']),
    '--no-prompt-templates',
    '--no-themes',
    '--no-context-files',
    '--model', 'v320-faux/h0',
    '--mode', 'rpc',
    ...extraArgs,
  ];
  const child = spawn(piBin, args, {
    cwd: env.project,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: env.agentDir,
      V320_LOG: logFile,
      V320_PI_AI: piAi,
      V320_RESPONSES: JSON.stringify(responses),
      ...envExtra,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rpc = new Rpc(child, logFile);
  return { child, rpc, logFile };
}

async function runRpcScenario(name, scenario) {
  const env = createEnv(name, { git: scenario.git ?? true, skills: scenario.skills ?? false, settings: scenario.settings ?? {} });
  const { rpc, logFile } = startRpc(env, name, scenario);
  const outputs = {};
  try {
    await rpc.request({ type: 'get_state' }, 15000).catch((error) => { outputs.initialStateError = String(error); });
    for (const step of scenario.steps ?? []) {
      try {
        if (typeof step === 'string') outputs[`step_${Object.keys(outputs).length}`] = await rpc.prompt(step, { expectAgent: step.startsWith('/') ? false : true, timeoutMs: scenario.timeoutMs ?? 30000 });
        else if (step.request !== undefined) outputs[`request_${Object.keys(outputs).length}`] = await rpc.request(step.request, step.timeoutMs ?? 15000);
        else if (step.prompt !== undefined) outputs[`prompt_${Object.keys(outputs).length}`] = await rpc.prompt(step.prompt, { expectAgent: step.expectAgent ?? true, timeoutMs: step.timeoutMs ?? scenario.timeoutMs ?? 30000 });
        else if (step.type === 'fork') {
          const entriesResponse = await rpc.request({ type: 'get_entries' }, 15000);
          const entries = entriesResponse?.data?.entries ?? [];
          const userEntry = [...entries].reverse().find((entry) => entry.type === 'message' && entry.message?.role === 'user');
          const assistantEntry = [...entries].reverse().find((entry) => entry.type === 'message' && entry.message?.role === 'assistant');
          outputs.forkSource = { userEntryId: userEntry?.id, assistantEntryId: assistantEntry?.id, recent: entries.slice(-4) };
          if (userEntry?.id !== undefined) outputs.fork = await rpc.request({ type: 'fork', entryId: userEntry.id }, 15000);
        }
        else if (step.type === 'longPrompts') {
          const count = step.count ?? 4;
          const text = step.text ?? `H0 long context ${'x'.repeat(3000)}`;
          outputs.longPromptResults = [];
          for (let index = 0; index < count; index += 1) {
            outputs.longPromptResults.push(await rpc.prompt(`${text}-${index}`, { expectAgent: true, timeoutMs: 15000 }));
          }
        }
      } catch (error) {
        outputs[`error_${Object.keys(outputs).length}`] = String(error);
      }
    }
    await sleep(300);
  } finally {
    await rpc.close();
  }
  const result = {
    name,
    ok: outputs.error_1 === undefined && outputs.error_2 === undefined,
    env: { root: env.root, agentDir: env.agentDir, project: env.project },
    outputs,
    responses: rpc.lines,
    notifications: rpc.notifications,
    events: readJsonl(logFile),
    stderrTail: rpc.stderr.slice(-2000),
    stdoutTail: rpc.stdout.slice(-2000),
  };
  writeJson(`${name}.json`, result);
  return { result, env };
}

function summarizeRun(agentDir) {
  const runsDir = path.join(agentDir, 'workflows', 'v3', 'runs');
  if (!existsSync(runsDir)) return { exists: false, runs: [] };
  const runs = [];
  for (const id of readdirSync(runsDir)) {
    const stateFile = path.join(runsDir, id, 'state.json');
    if (!existsSync(stateFile)) continue;
    try {
      const state = JSON.parse(readFileSync(stateFile, 'utf8')).state;
      runs.push({ id, workflowId: state.workflowId, target: state.target, status: state.status, cursor: state.cursor, goal: state.goal, blockReason: state.blockReason });
    } catch {}
  }
  return { exists: true, runs };
}

async function main() {
  if (!existsSync(workflowBundle)) throw new Error('workflow bundle missing; run npm run build first');

  const toolResponses = [
    { calls: [{ name: 'bash', args: { command: 'printf V320_BASH_OK' } }, { name: 'probe_unknown_tool', args: { value: 'h0' } }] },
    { text: 'V320_DONE' },
  ];

  const native = await runRpcScenario('h0-02-native', {
    git: true,
    extensions: [driver],
    responses: toolResponses,
    steps: [
      { prompt: 'Native H0 baseline', expectAgent: true },
      { prompt: '/v320-dump', expectAgent: false },
    ],
  });
  writeJson('h0-02-native-summary.json', {
    events: native.result.events.filter((event) => ['extension_load', 'session_start', 'input', 'before_agent_start', 'tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'agent_settled', 'v320_dump'].includes(event.event)),
    runs: summarizeRun(native.env.agentDir),
    notifications: native.result.notifications,
  });
  rmSync(native.env.root, { recursive: true, force: true });

  const idle = await runRpcScenario('h0-02-idle-installed', {
    git: true,
    extensions: [driver, gateExtension, subagentsBundle, workflowBundle],
    responses: toolResponses,
    steps: [
      { prompt: 'Installed idle baseline', expectAgent: true },
      { prompt: '/v320-dump', expectAgent: false },
    ],
  });
  writeJson('h0-02-idle-summary.json', {
    events: idle.result.events.filter((event) => ['session_start', 'input', 'before_agent_start', 'tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'agent_settled', 'v320_dump'].includes(event.event)),
    runs: summarizeRun(idle.env.agentDir),
    notifications: idle.result.notifications,
  });
  rmSync(idle.env.root, { recursive: true, force: true });

  const useWriting = await runRpcScenario('h0-02-use-writing', {
    git: true,
    extensions: [driver, workflowBundle],
    responses: toolResponses,
    steps: [
      { prompt: '/workflow use writing', expectAgent: false },
      { prompt: '请研究并撰写一篇公众号文章，将 HTML 文件保存到 docs/article.html', expectAgent: true, timeoutMs: 30000 },
    ],
  });
  writeJson('h0-02-use-writing-summary.json', {
    events: useWriting.result.events.filter((event) => ['input', 'before_agent_start', 'tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'projection_v2', 'agent_settled'].includes(event.event)),
    runs: summarizeRun(useWriting.env.agentDir),
    notifications: useWriting.result.notifications,
  });
  rmSync(useWriting.env.root, { recursive: true, force: true });

  const targetProject = await runRpcScenario('h0-02-target-project-file', {
    git: true,
    extensions: [driver, workflowBundle],
    responses: toolResponses,
    steps: [
      { prompt: '/workflow target project-file', expectAgent: false },
      { prompt: '/workflow use writing', expectAgent: false },
      { prompt: '请撰写文章并保存为 docs/article.html', expectAgent: true, timeoutMs: 20000 },
    ],
  });
  writeJson('h0-02-target-project-summary.json', {
    events: targetProject.result.events.filter((event) => ['input', 'before_agent_start', 'tool_call', 'tool_result', 'projection_v2', 'agent_settled'].includes(event.event)),
    runs: summarizeRun(targetProject.env.agentDir),
    notifications: targetProject.result.notifications,
  });
  rmSync(targetProject.env.root, { recursive: true, force: true });

  const identity = await runRpcScenario('h0-06-identity-receipt', {
    git: true,
    extensions: [driver],
    settings: { compaction: { keepRecentTokens: 500 } },
    responses: ['RECEIPT_ONE', 'RECEIPT_TWO'],
    steps: [
      { prompt: 'same request text', expectAgent: true },
      { prompt: 'same request text', expectAgent: true },
      { request: { type: 'get_last_assistant_text' } },
      { request: { type: 'get_entries' } },
      { request: { type: 'get_messages' } },
      { type: 'fork' },
      { type: 'longPrompts', count: 4, text: `H0 long context ${'x'.repeat(5000)}` },
      { request: { type: 'compact' } },
      { request: { type: 'clone' } },
      { prompt: '/v320-dump', expectAgent: false },
    ],
  });
  writeJson('h0-06-summary.json', {
    events: identity.result.events.filter((event) => ['input', 'message_end', 'agent_settled', 'session_compact', 'session_before_compact', 'v320_dump'].includes(event.event)),
    notifications: identity.result.notifications,
    requestResponses: {
      ...Object.fromEntries(Object.entries(identity.result.outputs).filter(([key]) => key.startsWith('request_'))),
      forkSource: identity.result.outputs.forkSource,
      fork: identity.result.outputs.fork,
      longPromptResults: identity.result.outputs.longPromptResults,
    },
  });
  rmSync(identity.env.root, { recursive: true, force: true });

  const skills = await runRpcScenario('h0-05-skills', {
    git: true,
    skills: true,
    extensions: [driver],
    responses: ['SKILL_PROBE_DONE'],
    steps: [
      { request: { type: 'get_commands' } },
      { prompt: '/v320-dump', expectAgent: false },
    ],
  });
  const commands = Object.values(skills.result.outputs).find((entry) => entry?.type === 'response' && entry.command === 'get_commands')?.data?.commands ?? [];
  const last30daysScript = path.join(homedir(), '.pi', 'agent', 'skills', 'last30days', 'scripts', 'last30days.py');
  let last30daysHelp = null;
  try {
    last30daysHelp = {
      exitCode: 0,
      output: execFileSync('python3', [last30daysScript, '--help'], { encoding: 'utf8', timeout: 10000 }).slice(0, 800),
    };
  } catch (error) {
    last30daysHelp = { exitCode: 1, error: String(error?.stderr ?? error?.message ?? error) };
  }
  const skillSummary = {
    commandCount: commands.length,
    skillCommands: commands.filter((entry) => entry?.source === 'skill').map((entry) => ({ name: entry.name, description: entry.description })),
    hasLocalFixtureSkill: commands.some((entry) => String(entry?.name ?? '').includes('v320-local')),
    hasLast30daysSkill: commands.some((entry) => String(entry?.name ?? '').includes('last30days')),
    last30daysPath: path.join(homedir(), '.pi', 'agent', 'skills', 'last30days'),
    last30daysExists: existsSync(path.join(homedir(), '.pi', 'agent', 'skills', 'last30days', 'SKILL.md')),
    last30daysScripts: existsSync(path.join(homedir(), '.pi', 'agent', 'skills', 'last30days', 'scripts')) ? readdirSync(path.join(homedir(), '.pi', 'agent', 'skills', 'last30days', 'scripts')).slice(0, 20) : [],
    last30daysHelp,
    surfWrapperExists: existsSync(path.join(homedir(), '.pi', 'agent', 'npm', 'node_modules', '@jackice', 'pi-sources', 'bin', 'pi-sources-surf.mjs')),
    pythonVersion: execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim(),
    notifications: skills.result.notifications,
  };
  writeJson('h0-05-summary.json', skillSummary);
  rmSync(skills.env.root, { recursive: true, force: true });

  const subagentsFixed = await runRpcScenario('h0-03-subagents', {
    git: true,
    extensions: [driver, subagentsBundle],
    responses: [
      { calls: [{ name: 'task', args: { action: 'list' } }] },
      { calls: [{ name: 'task', args: { action: 'run', goal: 'H0 task probe', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Reply V320_TASK_OK' }] } }] },
      { text: 'V320_TASK_DONE' },
    ],
    steps: [
      { prompt: 'H0 subagents role and task probe', expectAgent: true, timeoutMs: 45000 },
      { prompt: '/subagents list', expectAgent: false },
    ],
  });
  writeJson('h0-03-summary.json', {
    events: subagentsFixed.result.events.filter((event) => ['tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'agent_settled', 'extension_ui_request'].includes(event.event)).slice(0, 120),
    notifications: subagentsFixed.result.notifications,
  });
  rmSync(subagentsFixed.env.root, { recursive: true, force: true });

  const gate = await runRpcScenario('h0-04-gate', {
    git: true,
    extensions: [driver, gateExtension],
    responses: [{ calls: [{ name: 'bash', args: { command: 'printf V320_GATE_BASH_OK' } }] }, { text: 'V320_GATE_DONE' }],
    envExtra: { PI_APPROVAL_ACTIVITY: '1' },
    steps: [
      { prompt: 'H0 gate policy probe', expectAgent: true, timeoutMs: 30000 },
      { prompt: '/v320-gate-probe', expectAgent: false },
    ],
  });
  const activityFile = path.join(gate.env.agentDir, 'approval-gate', 'activity', 'activity.json');
  writeJson('h0-04-summary.json', {
    events: gate.result.events.filter((event) => ['tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'gate_probe_reply'].includes(event.event)),
    notifications: gate.result.notifications,
    activity: existsSync(activityFile) ? JSON.parse(readFileSync(activityFile, 'utf8')) : null,
  });
  rmSync(gate.env.root, { recursive: true, force: true });

  const gatePrompt = await runRpcScenario('h0-04-gate-prompt', {
    git: true,
    extensions: [driver, gateExtension],
    responses: [{ calls: [{ name: 'bash', args: { command: 'rm -rf /tmp/v320-h0-nonexistent-path' } }] }, { text: 'V320_GATE_PROMPT_DONE' }],
    envExtra: { PI_APPROVAL_ACTIVITY: '1' },
    settings: { approvalGate: { activity: true, mode: 'strict' } },
    steps: [{ prompt: 'H0 gate strict no-UI prompt probe', expectAgent: true, timeoutMs: 30000 }],
  });
  const promptActivityFile = path.join(gatePrompt.env.agentDir, 'approval-gate', 'activity', 'activity.json');
  writeJson('h0-04-prompt-summary.json', {
    events: gatePrompt.result.events.filter((event) => ['tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end'].includes(event.event)),
    notifications: gatePrompt.result.notifications,
    activity: existsSync(promptActivityFile) ? JSON.parse(readFileSync(promptActivityFile, 'utf8')) : null,
  });
  rmSync(gatePrompt.env.root, { recursive: true, force: true });

  const gateLease = await runRpcScenario('h0-04-gate-lease', {
    git: true,
    extensions: [driver, gateExtension],
    responses: [
      { calls: [{ name: 'bash', args: { command: 'printf V320_LEASE_BLOCKED' } }] },
      { text: 'V320_LEASE_DONE' },
    ],
    envExtra: { PI_APPROVAL_ACTIVITY: '1' },
    settings: { approvalGate: { activity: true } },
    steps: [
      { prompt: '/v320-gate-hold', expectAgent: false },
      { prompt: 'H0 lease contention probe', expectAgent: true, timeoutMs: 30000 },
      { prompt: '/v320-gate-release', expectAgent: false },
    ],
  });
  writeJson('h0-04-lease-summary.json', {
    events: gateLease.result.events.filter((event) => ['gate_hold', 'gate_release', 'tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end'].includes(event.event)),
    notifications: gateLease.result.notifications,
  });
  rmSync(gateLease.env.root, { recursive: true, force: true });

  // H0-09：直接验证当前 scope / check runner / HTML parser 可用性
  const h09 = (() => {
    const scopeUrl = pathToFileURL(path.join(repo, 'src/workflow/scope.ts')).href;
    const runnerUrl = pathToFileURL(path.join(repo, 'src/workflow/check-runner.ts')).href;
    const script = `
      import { captureGitBaseline, scopeDrift, validateScope } from ${JSON.stringify(scopeUrl)};
      import { runCheck } from ${JSON.stringify(runnerUrl)};
      import { execFileSync } from 'node:child_process';
      import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs';
      import { tmpdir } from 'node:os';
      import path from 'node:path';
      const root = mkdtempSync(path.join(tmpdir(), 'v320-h09-'));
      const result = {};
      try { captureGitBaseline(root); result.nonGitBaseline = { ok: true }; }
      catch (error) { result.nonGitBaseline = { ok: false, error: String(error?.message ?? error) }; }
      mkdirSync(path.join(root, 'docs'), { recursive: true });
      writeFileSync(path.join(root, 'docs/file.txt'), 'hello');
      const check = await runCheck({ definition: { id: 'h0-echo', argv: ['node', '-e', 'console.log("H0_CHECK_OK")'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], purpose: 'smoke', phase: 'integration', dispatchInputs: ['docs/file.txt'] }, root });
      result.checkRunner = { exitCode: check.exitCode, cleanup: check.cleanup, stdout: check.stdout.trim() };
      const repoRoot = path.join(root, 'repo');
      mkdirSync(repoRoot, { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: repoRoot });
      execFileSync('git', ['config', 'user.email', 'h0@example.test'], { cwd: repoRoot });
      execFileSync('git', ['config', 'user.name', 'H0'], { cwd: repoRoot });
      writeFileSync(path.join(repoRoot, 'README.md'), 'base\\n');
      execFileSync('git', ['add', '.'], { cwd: repoRoot });
      execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: repoRoot });
      const baseline = captureGitBaseline(repoRoot);
      writeFileSync(path.join(repoRoot, 'README.md'), 'dirty\\n');
      const dirty = scopeDrift(baseline, repoRoot);
      symlinkSync('/tmp/v320-h0-outside-target', path.join(repoRoot, 'escape-link'));
      const withSymlink = captureGitBaseline(repoRoot);
      result.scopeProbe = {
        baselineHead: baseline.head !== null,
        dirtyDetected: dirty.drift === true,
        changedPaths: dirty.changedPaths,
        symlinkSeenAsPath: withSymlink.changedPaths.includes('escape-link'),
        outOfScope: validateScope({ allowedPaths: ['README.md'], changedPaths: ['README.md', 'src/a.ts'] }),
      };
      rmSync(root, { recursive: true, force: true });
      console.log(JSON.stringify(result));
    `;
    try {
      return JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], { cwd: repo, encoding: 'utf8' }).trim());
    } catch (error) {
      return { error: String(error?.stderr ?? error?.message ?? error) };
    }
  })();
  const parserChecks = {};
  for (const name of ['parse5', 'jsdom', 'htmlparser2', 'node-html-parser']) {
    try {
      parserChecks[name] = require.resolve(name, { paths: [repo, prodNpm] });
    } catch {
      parserChecks[name] = null;
    }
  }
  writeJson('h0-09-summary.json', { ...h09, htmlParsers: parserChecks });

  // H0-07：静态 pi-ui/Pi API 清单 + 真实 tmux widget/overlay 探针
  const piUiRoot = path.join(prodNpm, '@jackice', 'pi-ui');
  const piUiModule = existsSync(piUiRoot) ? await import(path.join(piUiRoot, 'dist/index.js')) : {};
  const piTypesPath = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts';
  const typesText = existsSync(piTypesPath) ? readFileSync(piTypesPath, 'utf8') : '';
  const piUiExports = Object.keys(piUiModule).sort();
  const h07Static = {
    piUiVersion: existsSync(path.join(piUiRoot, 'package.json')) ? JSON.parse(readFileSync(path.join(piUiRoot, 'package.json'), 'utf8')).version : null,
    piUiExports,
    requiredPrimitives: Object.fromEntries(['StatusLine', 'Panel', 'TreeList', 'SegmentBar', 'SplitPane', 'ScrollViewport', 'MarkdownView', 'ApprovalView', 'fromPiTheme', 'displayWidth', 'truncate', 'pad'].map((name) => [name, typeof piUiModule[name]])),
    piApi: {
      setWidget: typesText.includes('setWidget('),
      custom: typesText.includes('custom<T>'),
      overlay: typesText.includes('overlay?: boolean'),
      overlayOptions: typesText.includes('overlayOptions?:'),
      registerShortcut: typesText.includes('registerShortcut('),
      onTerminalInput: typesText.includes('onTerminalInput('),
    },
  };
  let tuiResult = { available: false, error: 'tmux missing' };
  try {
    const tmuxBin = execFileSync('which', ['tmux'], { encoding: 'utf8' }).trim();
    const env = createEnv('h0-07-tui', { git: true });
    const session = `v320-h0-ui-${process.pid}`;
    const logFile = path.join(env.root, 'tui.jsonl');
    const command = [
      'env',
      `PI_CODING_AGENT_DIR=${env.agentDir}`,
      `V320_LOG=${logFile}`,
      `V320_PI_AI=${piAi}`,
      `V320_RESPONSES=${JSON.stringify(['TUI_DONE'])}`,
      'PI_OFFLINE=1',
      'TERM=xterm-256color',
      piBin,
      '--agent-dir', env.agentDir,
      '--session-dir', env.sessions,
      '--no-extensions',
      '-e', driver,
      '-e', tuiDriver,
      '--offline',
      '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
      '--tui-mode', 'regular',
      '--model', 'v320-faux/h0',
    ].map((part) => `'${String(part).replace(/'/g, `'\\''`)}'`).join(' ');
    execFileSync(tmuxBin, ['new-session', '-d', '-s', session, '-x', '120', '-y', '30', '-c', env.project, 'bash', '-lc', command]);
    const capture = () => {
      try { return execFileSync(tmuxBin, ['capture-pane', '-p', '-t', session, '-S', '-200'], { encoding: 'utf8' }); } catch { return ''; }
    };
    const waitFor = async (text, timeoutMs = 12000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (capture().includes(text)) return true;
        await sleep(200);
      }
      return false;
    };
    await waitFor('h0', 15000);
    execFileSync(tmuxBin, ['send-keys', '-t', session, '/v320-ui-widget']);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
    const widgetVisible = await waitFor('V320_WIDGET_LINE_1', 10000);
    const widgetPane = capture();
    execFileSync(tmuxBin, ['send-keys', '-t', session, '/v320-ui-overlay']);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
    const overlayVisible = await waitFor('V320_OVERLAY_ROW', 10000);
    const overlayPane = capture();
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'q']);
    await sleep(500);
    const afterClose = capture();
    try { execFileSync(tmuxBin, ['kill-session', '-t', session]); } catch {}
    tuiResult = { available: true, widgetVisible, overlayVisible, widgetPaneTail: widgetPane.slice(-2000), overlayPaneTail: overlayPane.slice(-2000), afterCloseTail: afterClose.slice(-1000), logEvents: readJsonl(logFile).map((event) => event.event) };
    rmSync(env.root, { recursive: true, force: true });
  } catch (error) {
    tuiResult = { available: false, error: String(error?.stderr ?? error?.message ?? error) };
  }
  let gateTui = { available: false, error: 'tmux missing' };
  try {
    const tmuxBin = execFileSync('which', ['tmux'], { encoding: 'utf8' }).trim();
    const runGateSession = async (name, mode) => {
      const env = createEnv(name, { git: true, settings: { approvalGate: { activity: true, mode: 'strict' } } });
      const session = `v320-h0-gate-${name}-${process.pid}`;
      const logFile = path.join(env.root, 'gate-tui.jsonl');
      const command = [
        'env',
        `PI_CODING_AGENT_DIR=${env.agentDir}`,
        `V320_LOG=${logFile}`,
        `V320_PI_AI=${piAi}`,
        `V320_RESPONSES=${JSON.stringify([{ calls: [{ name: 'bash', args: { command: 'rm -rf /tmp/v320-h0-nonexistent-path' } }] }, { text: 'GATE_TUI_DONE' }])}`,
        'PI_APPROVAL_ACTIVITY=1',
        'PI_OFFLINE=1',
        'TERM=xterm-256color',
        piBin,
        '--agent-dir', env.agentDir,
        '--session-dir', env.sessions,
        '--no-extensions',
        '-e', driver,
        '-e', gateExtension,
        '--offline',
        '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
        '--tui-mode', 'regular',
        '--model', 'v320-faux/h0',
      ].map((part) => `'${String(part).replace(/'/g, `'\\''`)}'`).join(' ');
      execFileSync(tmuxBin, ['new-session', '-d', '-s', session, '-x', '120', '-y', '30', '-c', env.project, 'bash', '-lc', command]);
      const capture = () => {
        try { return execFileSync(tmuxBin, ['capture-pane', '-p', '-t', session, '-S', '-200'], { encoding: 'utf8' }); } catch { return ''; }
      };
      const waitFor = async (text, timeoutMs = 15000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (capture().includes(text)) return true;
          await sleep(200);
        }
        return false;
      };
      await waitFor('h0', 15000);
      execFileSync(tmuxBin, ['send-keys', '-t', session, 'H0 gate tui probe']);
      execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
      const promptVisible = await waitFor('Allow?', 15000);
      const promptPane = capture();
      if (mode === 'deny') {
        execFileSync(tmuxBin, ['send-keys', '-t', session, 'Escape']);
      } else {
        await sleep(800);
        execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
      }
      await sleep(1500);
      const afterPane = capture();
      const activityFile = path.join(env.agentDir, 'approval-gate', 'activity', 'activity.json');
      const result = {
        mode,
        promptVisible,
        promptTail: promptPane.slice(-1500),
        afterTail: afterPane.slice(-1500),
        blockedVisible: afterPane.includes('Blocked by approval gate'),
        activity: existsSync(activityFile) ? JSON.parse(readFileSync(activityFile, 'utf8')) : null,
        events: readJsonl(logFile).filter((event) => ['tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end'].includes(event.event)).map((event) => ({ event: event.event, toolName: event.toolName, isError: event.isError, contentText: event.contentText?.slice?.(0, 500) })),
      };
      try { execFileSync(tmuxBin, ['kill-session', '-t', session]); } catch {}
      rmSync(env.root, { recursive: true, force: true });
      return result;
    };
    const deny = await runGateSession('h0-04-gate-tui-deny', 'deny');
    const approve = await runGateSession('h0-04-gate-tui-approve', 'approve');
    gateTui = { available: true, deny, approve };
  } catch (error) {
    gateTui = { available: false, error: String(error?.stderr ?? error?.message ?? error) };
  }
  writeJson('h0-04-tui-summary.json', gateTui);

  let activeTui = { available: false, error: 'tmux missing' };
  try {
    const tmuxBin = execFileSync('which', ['tmux'], { encoding: 'utf8' }).trim();
    const env = createEnv('h0-07-active', { git: true });
    const session = `v320-h0-active-${process.pid}`;
    const logFile = path.join(env.root, 'active-tui.jsonl');
    const command = [
      'env',
      `PI_CODING_AGENT_DIR=${env.agentDir}`,
      `V320_LOG=${logFile}`,
      `V320_PI_AI=${piAi}`,
      `V320_RESPONSES=${JSON.stringify(['TUI_WORKFLOW_RESPONSE', 'TUI_WORKFLOW_RESPONSE_2'])}`,
      'PI_OFFLINE=1',
      'TERM=xterm-256color',
      piBin,
      '--agent-dir', env.agentDir,
      '--session-dir', env.sessions,
      '--no-extensions',
      '-e', driver,
      '-e', tuiDriver,
      '-e', workflowBundle,
      '--offline',
      '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
      '--tui-mode', 'regular',
      '--model', 'v320-faux/h0',
    ].map((part) => `'${String(part).replace(/'/g, `'\\''`)}'`).join(' ');
    execFileSync(tmuxBin, ['new-session', '-d', '-s', session, '-x', '120', '-y', '30', '-c', env.project, 'bash', '-lc', command]);
    const capture = () => {
      try { return execFileSync(tmuxBin, ['capture-pane', '-p', '-t', session, '-S', '-200'], { encoding: 'utf8' }); } catch { return ''; }
    };
    const waitFor = async (text, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (capture().includes(text)) return true;
        await sleep(200);
      }
      return false;
    };
    await waitFor('h0', 15000);
    execFileSync(tmuxBin, ['send-keys', '-t', session, '/workflow use writing']);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
    await sleep(600);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'research and write an article']);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
    await sleep(2500);
    const activeBefore = summarizeRun(env.agentDir);
    execFileSync(tmuxBin, ['send-keys', '-t', session, '/v320-ui-widget']);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
    const widgetWhileActive = await waitFor('V320_WIDGET_LINE_1', 10000);
    const widgetPane = capture();
    execFileSync(tmuxBin, ['send-keys', '-t', session, '/v320-ui-overlay']);
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
    const overlayWhileActive = await waitFor('V320_OVERLAY_ROW', 10000);
    const overlayPane = capture();
    execFileSync(tmuxBin, ['send-keys', '-t', session, 'q']);
    await sleep(500);
    const afterClose = capture();
    const activeAfter = summarizeRun(env.agentDir);
    const logEvents = readJsonl(logFile);
    try { execFileSync(tmuxBin, ['kill-session', '-t', session]); } catch {}
    activeTui = {
      available: true,
      widgetWhileActive,
      overlayWhileActive,
      activeBefore,
      activeAfter,
      widgetPaneTail: widgetPane.slice(-2000),
      overlayPaneTail: overlayPane.slice(-2000),
      afterCloseTail: afterClose.slice(-1000),
      projectionEvents: logEvents.filter((event) => event.event === 'projection_v2'),
    };
    rmSync(env.root, { recursive: true, force: true });
  } catch (error) {
    activeTui = { available: false, error: String(error?.stderr ?? error?.message ?? error) };
  }
  writeJson('h0-07-summary.json', { ...h07Static, tui: tuiResult, activeTui });

  writeJson('h0-probe-run.json', { generatedAt: new Date().toISOString(), evidenceDir, piBin, piAi, bundles: { workflowBundle: sha256(workflowBundle), subagentsBundle: sha256(subagentsBundle), gateExtension: sha256(gateExtension) } });
}

await main();
