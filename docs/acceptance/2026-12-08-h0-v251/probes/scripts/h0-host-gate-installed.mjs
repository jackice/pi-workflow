// H0-03/H0-04 宿主探针运行器：在隔离 agentDir 中启动真实 Pi，收集原始事件与执行证据。
// 用法：node scripts/h0-host-probe.mjs [scenario...]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const evidenceRoot = path.join(repo, 'docs/acceptance/2026-12-08-h0-v251/probes/gate-installed');
const probe = path.join(repo, 'probes/h0-host-probe.mjs');
const gatePath = '/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-approval-gate/index.ts';
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const piBin = '/Users/jackice/.bun/bin/pi';

const now = () => Date.now();
function sh(value) {
  return value;
}

function makeWorkspace(name, settings = {}) {
  const root = path.join(tmpdir(), 'h0-probe', `${name}-${process.pid}-${now()}`);
  const agentDir = path.join(root, 'agent');
  const work = path.join(root, 'work');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(work, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify(settings, null, 2));
  const evidenceDir = path.join(evidenceRoot, name);
  rmSync(evidenceDir, { recursive: true, force: true });
  mkdirSync(evidenceDir, { recursive: true });
  return { root, agentDir, work, evidenceDir, log: path.join(evidenceDir, 'events.jsonl') };
}

function baseEnv(workspace, extra = {}) {
  return {
    ...process.env,
    H0_LOG: workspace.log,
    H0_T0: String(now()),
    H0_PI_AI: piAi,
    ...extra,
  };
}

function piArgs(workspace, { gate = false, extra = [] } = {}) {
  const args = [
    '--agent-dir', workspace.agentDir,
    '--no-extensions',
    '-e', probe,
    ...(gate ? ['-e', gatePath] : []),
    '--offline',
    '--no-session',
    '--no-skills',
    '--no-prompt-templates',
    '--no-themes',
    '--no-context-files',
    '--model', 'faux-h0/faux-1',
    ...extra,
  ];
  return args;
}

function runPrint(workspace, { prompt, env = {}, gate = false, timeoutMs = 60000 }) {
  return new Promise((resolve) => {
    const args = piArgs(workspace, { gate });
    args.push('-p', prompt);
    const child = spawn(piBin, args, { cwd: workspace.work, env: baseEnv(workspace, { H0_FAUX: '1', ...env }), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      writeFileSync(path.join(workspace.evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

class Rpc {
  constructor(workspace, { gate = false, env = {} } = {}) {
    this.workspace = workspace;
    this.pending = new Map();
    this.lines = [];
    this.stdout = '';
    this.stderr = '';
    this.child = spawn(piBin, piArgs(workspace, { gate, extra: ['--mode', 'rpc'] }), {
      cwd: workspace.work,
      env: baseEnv(workspace, env),
    });
    let buffer = '';
    this.child.stdout.on('data', (chunk) => {
      this.stdout += chunk;
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        this.lines.push(line);
        let record;
        try { record = JSON.parse(line); } catch { record = null; }
        if (record && record.type === 'response' && record.id && this.pending.has(record.id)) {
          this.pending.get(record.id)(record);
          this.pending.delete(record.id);
        }
        index = buffer.indexOf('\n');
      }
    });
    this.child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }

  request(record, timeoutMs = 60000) {
    const id = record.id ?? `req-${now()}`;
    const message = { ...record, id };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`timeout waiting for ${record.type}`)); }, timeoutMs);
      this.pending.set(id, (response) => { clearTimeout(timer); resolve(response); });
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    });
  }

  async waitSettled(timeoutMs = 60000) {
    const start = now();
    while (now() - start < timeoutMs) {
      if (this.lines.some((line) => line.includes('"agent_settled"'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return false;
  }

  async close() {
    try { this.child.stdin.end(); } catch {}
    await new Promise((resolve) => {
      const timer = setTimeout(() => { this.child.kill('SIGKILL'); resolve(); }, 5000);
      this.child.on('close', () => { clearTimeout(timer); resolve(); });
    });
    writeFileSync(path.join(this.workspace.evidenceDir, 'stdout.txt'), `${this.stdout}\n---STDERR---\n${this.stderr}`);
  }
}

function readEvents(workspace) {
  if (!existsSync(workspace.log)) return [];
  return readFileSync(workspace.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function summarize(workspace, extra = {}) {
  const events = readEvents(workspace).map((event) => ({ ms: event.ms, event: event.event, toolName: event.toolName ?? undefined }));
  const result = { workspace: workspace.root, ...extra, events };
  writeFileSync(path.join(workspace.evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${extra.name}: ${extra.ok === false ? 'FAIL' : 'OK'} ${workspace.evidenceDir}`);
  return result;
}

const scenarios = {};

scenarios['guard-block-edit-write-bash'] = async () => {
  const workspace = makeWorkspace('guard-block-edit-write-bash');
  const target = path.join(workspace.work, 'blocked.txt');
  await runPrint(workspace, {
    prompt: 'Try the tools.',
    env: {
      H0_BLOCK_TOOLS: 'edit,write,bash,task,debug',
      H0_FAUX_RESPONSES: JSON.stringify([
        { calls: [
          { name: 'write', args: { path: target, content: 'SHOULD_NOT_EXIST' } },
          { name: 'bash', args: { command: 'echo SHOULD_NOT_EXIST > marker' } },
          { name: 'h0_probe_tool', args: { value: 'allowed' } },
        ] },
        'H0_GUARD_DONE',
      ]),
    },
  });
  const events = readEvents(workspace);
  const blocked = events.filter((event) => event.event === 'tool_call_blocked').map((event) => event.toolName);
  const ok = !existsSync(target)
    && !existsSync(path.join(workspace.work, 'marker'))
    && blocked.includes('write') && blocked.includes('bash')
    && events.some((event) => event.event === 'h0_probe_tool_execute');
  return summarize(workspace, { name: 'guard-block-edit-write-bash', ok, blocked, targetExists: existsSync(target) });
};

scenarios['parallel-siblings'] = async () => {
  const workspace = makeWorkspace('parallel-siblings');
  await runPrint(workspace, {
    prompt: 'Run both probes.',
    env: {
      H0_FAUX_RESPONSES: JSON.stringify([
        { calls: [
          { name: 'h0_slow_tool', args: { tag: 'slow' } },
          { name: 'h0_fast_tool', args: { tag: 'fast' } },
        ] },
        'H0_PARALLEL_DONE',
      ]),
    },
  });
  const events = readEvents(workspace);
  const callIndex = ['slow', 'fast'].map((tag) => events.findIndex((event) => event.event === 'h0_probe_tool_execute' || event.event === `h0_${tag}_tool_start`));
  const slowStart = events.findIndex((event) => event.event === 'h0_slow_tool_start');
  const fastEnd = events.findIndex((event) => event.event === 'h0_fast_tool_end');
  const slowEnd = events.findIndex((event) => event.event === 'h0_slow_tool_end');
  const toolCalls = events.filter((event) => event.event === 'tool_call').map((event) => event.toolName);
  const ok = slowStart >= 0 && fastEnd >= 0 && slowEnd >= 0
    && fastEnd < slowEnd // 并发：快任务在慢任务结束前结束
    && toolCalls.filter((name) => name === 'h0_slow_tool').length === 1
    && toolCalls.filter((name) => name === 'h0_fast_tool').length === 1;
  void callIndex;
  return summarize(workspace, { name: 'parallel-siblings', ok, toolCalls, order: ['h0_slow_tool_start', 'h0_fast_tool_end', 'h0_slow_tool_end'].map((name) => events.findIndex((event) => event.event === name)) });
};

scenarios['settle-continue'] = async () => {
  const workspace = makeWorkspace('settle-continue');
  await runPrint(workspace, {
    prompt: 'First answer.',
    env: {
      H0_SETTLE_CONTINUE: '1',
      H0_FAUX_RESPONSES: JSON.stringify(['H0_FIRST', 'H0_SECOND']),
    },
  });
  const events = readEvents(workspace);
  const calls = events.filter((event) => event.event === 'provider_call').length;
  const settles = events.filter((event) => event.event === 'agent_before_settle').length;
  const ok = calls === 2 && settles === 2;
  return summarize(workspace, { name: 'settle-continue', ok, providerCalls: calls, settleEvents: settles });
};

scenarios['settle-continue-invalid'] = async () => {
  const workspace = makeWorkspace('settle-continue-invalid');
  await runPrint(workspace, {
    prompt: 'First answer.',
    env: {
      H0_SETTLE_CONTINUE_ONLY: '1',
      H0_FAUX_RESPONSES: JSON.stringify(['H0_FIRST', 'H0_SECOND']),
    },
  });
  const events = readEvents(workspace);
  const calls = events.filter((event) => event.event === 'provider_call').length;
  const stdout = readFileSync(path.join(workspace.evidenceDir, 'stdout.txt'), 'utf8');
  const rejected = stdout.includes('requested continuation without runnable model context');
  const ok = calls === 1 && rejected;
  return summarize(workspace, { name: 'settle-continue-invalid', ok, providerCalls: calls, rejected });
};

scenarios['auto-continue-after-settled'] = async () => {
  const workspace = makeWorkspace('auto-continue-after-settled');
  await runPrint(workspace, {
    prompt: 'First answer.',
    env: {
      H0_AUTO_CONTINUE: '1',
      H0_FAUX_RESPONSES: JSON.stringify(['H0_FIRST', 'H0_SECOND']),
    },
  });
  const events = readEvents(workspace);
  const calls = events.filter((event) => event.event === 'provider_call').length;
  const ok = calls === 2 && events.some((event) => event.event === 'settled_send_trigger_turn');
  return summarize(workspace, { name: 'auto-continue-after-settled', ok, providerCalls: calls });
};

scenarios['no-turn-after-settled'] = async () => {
  const workspace = makeWorkspace('no-turn-after-settled');
  await runPrint(workspace, {
    prompt: 'First answer.',
    env: {
      H0_SEND_NO_TURN: '1',
      H0_FAUX_RESPONSES: JSON.stringify(['H0_FIRST', 'H0_SECOND']),
    },
  });
  const events = readEvents(workspace);
  const calls = events.filter((event) => event.event === 'provider_call').length;
  const ok = calls === 1 && events.some((event) => event.event === 'settled_send_no_turn');
  return summarize(workspace, { name: 'no-turn-after-settled', ok, providerCalls: calls });
};

scenarios['input-block'] = async () => {
  const workspace = makeWorkspace('input-block');
  await runPrint(workspace, {
    prompt: 'H0_BLOCK_INPUT this must never reach the model',
    env: {
      H0_BLOCK_INPUT: '1',
      H0_FAUX_RESPONSES: JSON.stringify(['H0_INPUT_SHOULD_NOT_APPEAR']),
    },
  });
  const events = readEvents(workspace);
  const calls = events.filter((event) => event.event === 'provider_call').length;
  const ok = calls === 0 && events.some((event) => event.event === 'input_blocked');
  return summarize(workspace, { name: 'input-block', ok, providerCalls: calls });
};

scenarios['command-waitforidle'] = async () => {
  const workspace = makeWorkspace('command-waitforidle');
  const rpc = new Rpc(workspace, { env: { H0_FAUX: '1', H0_CMD_WAIT_IDLE: '1', H0_FAUX_RESPONSES: JSON.stringify(['H0_FIRST']) } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const response = await rpc.request({ type: 'prompt', message: '/h0-probe-command', id: 'cmd-1' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const events = readEvents(workspace);
    const ok = response.success === true && events.some((event) => event.event === 'command_start') && events.some((event) => event.event === 'command_after_wait_idle');
    return summarize(workspace, { name: 'command-waitforidle', ok, response, commandEvents: events.filter((event) => event.event?.startsWith('command_')).map((event) => event.event) });
  } finally {
    await rpc.close();
  }
};

scenarios['user-bash-fallthrough'] = async () => {
  const workspace = makeWorkspace('user-bash-fallthrough', {});
  const rpc = new Rpc(workspace, { gate: true, env: { H0_FAUX: '1' } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const marker = path.join(workspace.work, 'rpc-bash-marker');
    const response = await rpc.request({ type: 'bash', command: `echo H0_RPC_BASH > ${marker}`, id: 'bash-1' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const events = readEvents(workspace);
    const sawUserBash = events.some((event) => event.event === 'user_bash');
    const ok = response.success === true && existsSync(marker) && sawUserBash;
    return summarize(workspace, { name: 'user-bash-fallthrough', ok, response, sawUserBash, markerExists: existsSync(marker) });
  } finally {
    await rpc.close();
  }
};

scenarios['user-bash-operations-intercept'] = async () => {
  const workspace = makeWorkspace('user-bash-operations-intercept', {});
  const rpc = new Rpc(workspace, { env: { H0_FAUX: '1', H0_USER_BASH_OPERATIONS: '1' } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const response = await rpc.request({ type: 'bash', command: 'echo H0_INTERCEPTED', id: 'bash-2' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const events = readEvents(workspace);
    const ok = response.success === true && events.some((event) => event.event === 'user_bash_ops_exec_start') && events.some((event) => event.event === 'user_bash_ops_exec_end');
    return summarize(workspace, { name: 'user-bash-operations-intercept', ok, response, opsEvents: events.filter((event) => event.event?.startsWith('user_bash_ops')).map((event) => event.event) });
  } finally {
    await rpc.close();
  }
};

scenarios['tool-bash-gate-allow'] = async () => {
  const workspace = makeWorkspace('tool-bash-gate-allow', {});
  const marker = path.join(workspace.work, 'tool-bash-marker');
  await runPrint(workspace, {
    gate: true,
    prompt: 'Run the command.',
    env: {
      H0_FAUX_RESPONSES: JSON.stringify([
        { calls: [{ name: 'bash', args: { command: `echo H0_TOOL_BASH > ${marker}` } }] },
        'H0_TOOL_DONE',
      ]),
    },
  });
  const events = readEvents(workspace);
  const ok = existsSync(marker) && events.some((event) => event.event === 'tool_call' && event.toolName === 'bash');
  return summarize(workspace, { name: 'tool-bash-gate-allow', ok, markerExists: existsSync(marker) });
};

scenarios['tool-bash-gate-deny'] = async () => {
  const workspace = makeWorkspace('tool-bash-gate-deny', {});
  const marker = path.join(workspace.work, 'danger-marker');
  await runPrint(workspace, {
    gate: true,
    prompt: 'Run the dangerous command.',
    env: {
      H0_FAUX_RESPONSES: JSON.stringify([
        { calls: [{ name: 'bash', args: { command: `rm -rf /tmp/h0-should-not-exist; echo H0_DANGER > ${marker}` } }] },
        'H0_DENY_DONE',
      ]),
    },
  });
  const events = readEvents(workspace);
  const results = events.filter((event) => event.event === 'tool_result' && event.toolName === 'bash');
  const ok = !existsSync(marker) && results.some((event) => event.isError === true);
  return summarize(workspace, { name: 'tool-bash-gate-deny', ok, markerExists: existsSync(marker), bashResults: results });
};

scenarios['plan-command-zero-main-turn'] = async () => {
  const workspace = makeWorkspace('plan-command-zero-main-turn');
  const rpc = new Rpc(workspace, { env: { H0_FAUX: '1', H0_CMD_SEND: '1' } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const response = await rpc.request({ type: 'prompt', message: '/h0-probe-command', id: 'plan-1' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const events = readEvents(workspace);
    const providerCalls = events.filter((event) => event.event === 'provider_call').length;
    const beforeAgentStart = events.filter((event) => event.event === 'before_agent_start').length;
    const commandSent = events.some((event) => event.event === 'command_sent_message');
    const ok = response.success === true && providerCalls === 0 && beforeAgentStart === 0 && commandSent;
    return summarize(workspace, { name: 'plan-command-zero-main-turn', ok, providerCalls, beforeAgentStart, commandSent });
  } finally {
    await rpc.close();
  }
};

scenarios['session-clone'] = async () => {
  const workspace = makeWorkspace('session-clone');
  const rpc = new Rpc(workspace, { env: { H0_FAUX: '1', H0_FAUX_RESPONSES: JSON.stringify(['H0_CLONE_SOURCE']) } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await rpc.request({ type: 'prompt', message: 'clone source', id: 'p-1' });
    await rpc.waitSettled(10000);
    const response = await rpc.request({ type: 'clone', id: 'clone-1' }, 30000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const events = readEvents(workspace);
    const ok = response.success === true
      && events.some((event) => event.event === 'session_before_fork')
      && events.some((event) => event.event === 'session_shutdown' && event.reason === 'fork')
      && events.filter((event) => event.event === 'session_start').length >= 2;
    return summarize(workspace, { name: 'session-clone', ok, response, forkEvents: events.filter((event) => event.event === 'session_before_fork').length, shutdownReasons: events.filter((event) => event.event === 'session_shutdown').map((event) => event.reason) });
  } finally {
    await rpc.close();
  }
};

scenarios['extension-reload'] = async () => {
  const workspace = makeWorkspace('extension-reload', {});
  const rpc = new Rpc(workspace, { env: { H0_FAUX: '1' } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const response = await rpc.request({ type: 'prompt', message: '/h0-reload-command', id: 'reload-1' }, 30000);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const events = readEvents(workspace);
    const loads = events.filter((event) => event.event === 'extension_load').length;
    const ok = response.success === true
      && events.some((event) => event.event === 'command_reload_start')
      && events.some((event) => event.event === 'session_shutdown' && event.reason === 'reload')
      && loads >= 2;
    return summarize(workspace, { name: 'extension-reload', ok, response, loads, shutdownReasons: events.filter((event) => event.event === 'session_shutdown').map((event) => event.reason) });
  } finally {
    await rpc.close();
  }
};

scenarios['session-new'] = async () => {
  const workspace = makeWorkspace('session-new');
  const rpc = new Rpc(workspace, { env: { H0_FAUX: '1' } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const response = await rpc.request({ type: 'new_session', id: 'new-1' }, 30000);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const events = readEvents(workspace);
    const ok = response.success === true && events.some((event) => event.event === 'session_shutdown' && event.reason === 'new') && events.filter((event) => event.event === 'session_start').length >= 2;
    return summarize(workspace, { name: 'session-new', ok, response, starts: events.filter((event) => event.event === 'session_start').length, shutdownReasons: events.filter((event) => event.event === 'session_shutdown').map((event) => event.reason) });
  } finally {
    await rpc.close();
  }
};


function writeLease(workspace) {
  const dir = path.join(workspace.agentDir, 'approval-gate', 'activity');
  mkdirSync(dir, { recursive: true });
  const t = Date.now();
  writeFileSync(path.join(dir, 'activity.json'), JSON.stringify({
    version: 1,
    executions: [],
    leases: [{
      leaseId: 'h0-lease', ownerRef: 'h0-owner', requestId: 'h0-request',
      generation: 1, state: 'active', tokenHash: '0'.repeat(64), executions: [],
      createdAt: t, updatedAt: t,
    }],
  }, null, 2));
}

scenarios['user-bash-lease-blocked'] = async () => {
  const workspace = makeWorkspace('user-bash-lease-blocked', { approvalGate: { activity: true } });
  writeLease(workspace);
  const rpc = new Rpc(workspace, { gate: true, env: { H0_FAUX: '1', PI_APPROVAL_ACTIVITY: '1' } });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const marker = path.join(workspace.work, 'lease-bash-marker');
    const response = await rpc.request({ type: 'bash', command: `echo SHOULD_NOT_RUN > ${marker}`, id: 'lease-bash-1' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const events = readEvents(workspace);
    const text = JSON.stringify(response);
    const blocked = text.includes('quiescence lease is active') || text.includes('execution activity state is unreadable');
    const ok = blocked && !existsSync(marker) && events.some((event) => event.event === 'user_bash');
    return summarize(workspace, { name: 'user-bash-lease-blocked', ok, blocked, markerExists: existsSync(marker), response });
  } finally {
    await rpc.close();
  }
};

scenarios['tool-bash-lease-blocked'] = async () => {
  const workspace = makeWorkspace('tool-bash-lease-blocked', { approvalGate: { activity: true } });
  writeLease(workspace);
  const marker = path.join(workspace.work, 'lease-tool-marker');
  await runPrint(workspace, {
    gate: true,
    prompt: 'Run the command.',
    env: {
      PI_APPROVAL_ACTIVITY: '1',
      H0_FAUX_RESPONSES: JSON.stringify([
        { calls: [{ name: 'bash', args: { command: `echo SHOULD_NOT_RUN > ${marker}` } }] },
        'H0_LEASE_DONE',
      ]),
    },
  });
  const events = readEvents(workspace);
  const results = events.filter((event) => event.event === 'tool_result' && event.toolName === 'bash');
  const ok = !existsSync(marker) && results.some((event) => event.isError === true);
  return summarize(workspace, { name: 'tool-bash-lease-blocked', ok, markerExists: existsSync(marker), bashResults: results.length });
};

const wanted = process.argv.slice(2);
const names = wanted.length > 0 ? wanted : Object.keys(scenarios);
const results = [];
for (const name of names) {
  const scenario = scenarios[name];
  if (scenario === undefined) {
    console.error(`unknown scenario: ${name}`);
    process.exitCode = 2;
    continue;
  }
  try {
    results.push(await scenario());
  } catch (error) {
    results.push({ name, ok: false, error: String(error) });
    console.error(`${name}: ${String(error)}`);
  }
}
writeFileSync(path.join(evidenceRoot, 'summary.json'), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results.map((result) => ({ name: result.name, ok: result.ok, error: result.error })), null, 2));
