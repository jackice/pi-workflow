// V3.2.0 H0-03 本地无外部依赖 provider 探针：用 localhost OpenAI-compatible SSE 驱动真实 Pi + pi-subagents 子任务。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const workspace = path.resolve(repo, '..');
const driver = path.join(repo, 'probes', 'v320-h0-driver.mjs');
const subagentsBundle = path.join(workspace, 'pi-subagents', 'bundle', 'index.js');
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.V320_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const evidenceDir = path.join(repo, 'docs', 'v320', 'h0');

function sse(res, chunks) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}
function textChunks(id, text) {
  return [
    { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'h0', choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] },
    { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'h0', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ];
}
function toolChunks(id, callId, name, args) {
  const payload = JSON.stringify(args);
  return [
    { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'h0', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: callId, type: 'function', function: { name, arguments: '' } }] }, finish_reason: null }] },
    { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'h0', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: payload } }] }, finish_reason: null }] },
    { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'h0', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
  ];
}

let initialSuccessRef = undefined;
let followupIssued = false;
let followupDone = false;
const server = createServer((req, res) => {
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
    res.writeHead(404); res.end(); return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let request;
    try { request = JSON.parse(body); } catch { res.writeHead(400); res.end(); return; }
    const messages = Array.isArray(request.messages) ? request.messages : [];
    const last = messages.at(-1);
    const lastContent = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
    const serialized = JSON.stringify(messages);
    const id = `v320-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const log = { ts: Date.now(), messageCount: messages.length, lastRole: last?.role, lastContent: lastContent.slice(0, 200) };
    requestLog.push(log);
    const refOf = (text) => {
      const runId = /"runId"\s*:\s*"([^"]+)"/u.exec(text)?.[1];
      const attemptId = /"attemptId"\s*:\s*"([^"]+)"/u.exec(text)?.[1];
      return runId !== undefined && attemptId !== undefined ? { runId, attemptId } : undefined;
    };
    if (last?.role === 'user' && lastContent.includes('Reply V320_TASK_OK')) {
      sse(res, textChunks(id, 'V320_TASK_OK'));
      return;
    }
    if (last?.role === 'user' && lastContent.includes('Reply V320_FOLLOWUP_OK')) {
      sse(res, textChunks(id, JSON.stringify({ output: 'V320_FOLLOWUP_OK', result: 'V320_FOLLOWUP_OK' })));
      return;
    }
    if (lastContent.includes('V320_FOLLOWUP_OK') && !lastContent.includes('"delegationId"')) {
      followupDone = true;
      sse(res, textChunks(id, 'V320_FOLLOWUP_DONE'));
      return;
    }
    if (last?.role === 'user' && lastContent.includes('Reply V320_TASK_FAIL')) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'V320_PROVIDER_FAIL' } }));
      return;
    }
    if (last?.role === 'user' && lastContent.includes('V320_TASK_DELAY')) {
      setTimeout(() => {
        if (!res.writableEnded) sse(res, textChunks(id, 'V320_TASK_DELAY_OK'));
      }, 8000);
      return;
    }
    if (lastContent.includes('V320_TASK_FAIL') && !lastContent.includes('H0 error probe')) {
      sse(res, textChunks(id, 'V320_ERROR_DONE'));
      return;
    }
    if (lastContent.includes('"action": "cancel"') || lastContent.includes('"action":"cancel"') || lastContent.includes('V320_CANCEL_DONE')) {
      sse(res, textChunks(id, 'V320_CANCEL_DONE'));
      return;
    }
    if (lastContent.includes('H0 followup probe') && initialSuccessRef !== undefined) {
      followupIssued = true;
      sse(res, toolChunks(id, `call-task-followup-${Date.now()}`, 'task', {
        action: 'follow_up', runId: initialSuccessRef.runId, attemptId: initialSuccessRef.attemptId, task: 'Reply V320_FOLLOWUP_OK',
      }));
      return;
    }
    if (lastContent.includes('H0 error probe')) {
      sse(res, toolChunks(id, `call-task-fail-${Date.now()}`, 'task', {
        action: 'run', goal: 'H0 task fail', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Reply V320_TASK_FAIL' }],
      }));
      return;
    }
    if (lastContent.includes('H0 cancel probe')) {
      sse(res, toolChunks(id, `call-task-cancel-run-${Date.now()}`, 'task', {
        action: 'run', goal: 'H0 task cancel', mode: 'background', tasks: [{ agent: 'reviewer', task: 'Reply V320_TASK_DELAY' }],
      }));
      return;
    }
    if (lastContent.includes('"agents"')) {
      sse(res, toolChunks(id, `call-task-run-${Date.now()}`, 'task', {
        action: 'run', goal: 'H0 task probe', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Reply V320_TASK_OK' }],
      }));
      return;
    }
    if (initialSuccessRef === undefined && lastContent.includes('"delegationId"')) {
      initialSuccessRef = refOf(lastContent);
      sse(res, textChunks(id, 'V320_TASK_DONE'));
      return;
    }
    if (followupIssued && !followupDone && lastContent.includes('"runId"')) {
      followupDone = true;
      sse(res, textChunks(id, 'V320_FOLLOWUP_DONE'));
      return;
    }
    if (lastContent.includes('"delegationId"') && (lastContent.includes('"mode": "background"') || lastContent.includes('"kind": "admitted"') || lastContent.includes('"state": "queued"') || lastContent.includes('"state": "running"') || lastContent.includes('"state":"queued"') || lastContent.includes('"state":"running"'))) {
      const ref = refOf(lastContent);
      if (ref !== undefined) {
        sse(res, toolChunks(id, `call-task-cancel-${Date.now()}`, 'task', { action: 'cancel', ...ref }));
        return;
      }
    }
    if (lastContent.includes('"delegationId"') || lastContent.includes('"terminal"')) {
      if (lastContent.includes('"task": "Reply V320_FOLLOWUP_OK"')) {
        followupDone = true;
        sse(res, textChunks(id, 'V320_FOLLOWUP_DONE'));
        return;
      }
      sse(res, textChunks(id, 'V320_TASK_DONE'));
      return;
    }
    sse(res, toolChunks(id, `call-task-list-${Date.now()}`, 'task', { action: 'list' }));
  });
});
const requestLog = [];
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const root = mkdtempSync(path.join(tmpdir(), 'v320-h0-local-task-'));
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
const sessions = path.join(root, 'sessions');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
mkdirSync(project, { recursive: true });
mkdirSync(sessions, { recursive: true });
writeFileSync(path.join(agentDir, 'models.json'), JSON.stringify({
  providers: {
    'v320-local': {
      baseUrl: `http://127.0.0.1:${port}/v1`,
      api: 'openai-completions',
      apiKey: 'local-key',
      models: [{ id: 'h0', name: 'H0 Local', reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 8192 }],
    },
  },
}, null, 2));
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({
  subagents: { defaultModel: 'v320-local/h0', defaultThinking: 'medium' },
  approvalGate: { activity: true },
}, null, 2));
const logFile = path.join(root, 'events.jsonl');
const child = spawn(piBin, [
  '--agent-dir', agentDir,
  '--session-dir', sessions,
  '--no-extensions',
  '-e', driver,
  '-e', subagentsBundle,
  '--offline',
  '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'v320-local/h0',
  '--mode', 'rpc',
], {
  cwd: project,
  env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, V320_LOG: logFile, V320_PI_AI: piAi, V320_RESPONSES: JSON.stringify(['DONE']) },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let buffer = '';
let stdout = '';
let stderr = '';
const lines = [];
const pending = new Map();
child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  stdout += chunk; buffer += chunk;
  for (;;) {
    const index = buffer.indexOf('\n'); if (index < 0) break;
    const line = buffer.slice(0, index).replace(/\r$/, ''); buffer = buffer.slice(index + 1);
    let record; try { record = JSON.parse(line); } catch { continue; }
    lines.push(record);
    if (record.type === 'response' && record.id && pending.has(record.id)) { const resolve = pending.get(record.id); pending.delete(record.id); resolve(record); }
  }
});
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let seq = 0;
function request(record, timeoutMs = 45000) {
  const id = `local-${++seq}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout ${record.type}`)); }, timeoutMs);
    pending.set(id, (response) => { clearTimeout(timer); resolve(response); });
    child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
}
const result = { generatedAt: new Date().toISOString(), provider: 'localhost-openai-completions', model: 'v320-local/h0', ok: false };
try {
  await sleep(500);
  const waitSettled = async (previous, timeoutMs = 45000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (lines.filter((line) => line.type === 'agent_settled').length > previous) return true;
      await sleep(100);
    }
    return false;
  };
  const initial = await request({ type: 'prompt', message: 'H0 subagents role and task probe' }, 45000);
  await waitSettled(0, 45000);
  await sleep(300);
  const followupPrompt = await request({ type: 'prompt', message: 'H0 followup probe' }, 45000);
  await waitSettled(1, 45000);
  await sleep(300);
  const errorPrompt = await request({ type: 'prompt', message: 'H0 error probe' }, 45000);
  await waitSettled(2, 45000);
  await sleep(300);
  const cancelPrompt = await request({ type: 'prompt', message: 'H0 cancel probe' }, 45000);
  await waitSettled(3, 45000);
  await sleep(300);
  result.promptResponse = initial;
  result.lifecyclePrompts = { initial, followupPrompt, errorPrompt, cancelPrompt };
  result.events = (readFileSync(logFile, 'utf8').split('\n').filter(Boolean)).map((line) => JSON.parse(line)).filter((event) => ['tool_call', 'tool_result', 'tool_execution_start', 'tool_execution_end', 'agent_settled'].includes(event.event));
  result.requestLog = requestLog;
  result.notifications = lines.filter((line) => line.type === 'extension_ui_request' && line.method === 'notify').map((line) => String(line.message ?? ''));
  result.stderrTail = stderr.slice(-1000);
  const taskResults = result.events.filter((event) => event.event === 'tool_result' && event.toolName === 'task');
  const contents = taskResults.map((event) => String(event.contentText ?? ''));
  const followUpResult = taskResults.find((event) => event.input?.action === 'follow_up');
  result.lifecycle = {
    initialSuccess: contents.some((text) => text.includes('V320_TASK_OK') || text.includes('"task": "Reply V320_TASK_OK"')),
    followUp: followUpResult !== undefined,
    followUpSucceeded: followUpResult?.isError === false,
    error: contents.some((text) => text.includes('V320_PROVIDER_FAIL') || text.includes('V320_TASK_FAIL') || text.includes('"state": "failed"')),
    cancel: contents.some((text) => text.includes('"action": "cancel"') || text.includes('"action":"cancel"') || text.includes('"state": "cancelled"') || text.includes('"state":"cancelled')),
    taskResultCount: taskResults.length,
  };
  result.ok = result.lifecycle.initialSuccess && result.lifecycle.followUp && result.lifecycle.error && result.lifecycle.cancel;
} catch (error) {
  result.error = String(error);
  result.stderrTail = stderr.slice(-2000);
  result.stdoutTail = stdout.slice(-1000);
} finally {
  try { child.stdin.end(); } catch {}
  await new Promise((resolve) => { const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  server.close();
  rmSync(root, { recursive: true, force: true });
}
writeFileSync(path.join(evidenceDir, 'h0-03-local-summary.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2).slice(0, 8000));
process.exit(result.ok ? 0 : 1);
