import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const docsRoot = path.join(repo, 'docs/acceptance');
const candidate = JSON.parse(readFileSync(path.join(docsRoot, '2026-12-21-h7-convergence/candidate/result.json'), 'utf8'));
const production = '/Users/jackice/.pi/agent';
const evidenceRoot = path.join(docsRoot, '2026-12-23-h7-04/production-switch');
const piBin = '/Users/jackice/.bun/bin/pi';
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const model = process.env.H7_04_PARENT_MODEL ?? 'zkdn-ds-proxy/deepseek-v4.1-flash';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hashFile = (file) => sha(readFileSync(file));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: candidate.packages.workflow.files['bundle/index.js'],
  subagentsBundleSha256: candidate.packages.subagents.files['bundle/index.js'],
  gateSha256: candidate.packages.gate.files['index.ts'],
  workflowLoaded: true,
};
mkdirSync(evidenceRoot, { recursive: true });
const tempRoot = mkdtempSync(path.join(tmpdir(), 'h7-04-smoke-'));
const project = path.join(tempRoot, 'project');
mkdirSync(project, { recursive: true });
writeFileSync(path.join(project, 'README.md'), 'production smoke fixture\n');
writeFileSync(path.join(project, 'package.json'), '{"type":"module"}\n');
execFileSync('git', ['-C', project, 'init', '-q']);
execFileSync('git', ['-C', project, 'add', '.']);
execFileSync('git', ['-C', project, '-c', 'user.email=h7-04@example.com', '-c', 'user.name=H7-04', 'commit', '-qm', 'smoke base']);
const runsRoot = path.join(production, 'workflows/v2/runs');
const runsBefore = existsSync(runsRoot) ? readdirSync(runsRoot).sort() : [];
const sessionId = `h7-04-smoke-${Date.now()}`;
const sessionPrefPath = path.join(production, 'workflows/v2/sessions', `${sha(sessionId).slice(0, 32)}.json`);
const prefExistedBefore = existsSync(sessionPrefPath);

const packagePaths = {
  workflow: path.join(production, 'npm/node_modules/@jackice/pi-workflow/bundle/index.js'),
  subagents: path.join(production, 'npm/node_modules/@jackice/pi-subagents/bundle/index.js'),
  gate: path.join(production, 'npm/node_modules/@jackice/pi-approval-gate/index.ts'),
  todo: path.join(production, 'npm/node_modules/@jackice/pi-session-todo/index.ts'),
};
const productionHashes = {
  workflowBundleSha256: hashFile(packagePaths.workflow),
  subagentsBundleSha256: hashFile(packagePaths.subagents),
  gateSha256: hashFile(packagePaths.gate),
  todoSha256: hashFile(packagePaths.todo),
};
const loader = { errors: [], warnings: [], tools: [] };
process.env.PI_CODING_AGENT_DIR = production;
const { discoverAndLoadExtensions } = await import(piAi);
const inspectAgent = path.join(tempRoot, 'inspect-agent');
mkdirSync(inspectAgent, { recursive: true });
for (const [name, entry] of Object.entries(packagePaths)) {
  try {
    const result = await discoverAndLoadExtensions([entry], project, inspectAgent);
    const entryTools = result.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).entries()]);
    for (const [toolName, tool] of entryTools) {
      const schema = tool.definition?.parameters ?? tool.definition?.schema ?? tool.parameters;
      loader.tools.push({ package: name, name: toolName, properties: Object.keys(schema?.properties ?? {}).sort() });
    }
    for (const error of result.errors) loader.errors.push({ package: name, message: typeof error === 'string' ? error : (error?.message ?? JSON.stringify(error)) });
    for (const warning of result.warnings) loader.warnings.push({ package: name, message: typeof warning === 'string' ? warning : (warning?.message ?? JSON.stringify(warning)) });
  } catch (error) {
    loader.errors.push({ package: name, message: error instanceof Error ? error.message : String(error) });
  }
}
writeFileSync(path.join(evidenceRoot, 'loader-inspect.json'), `${JSON.stringify({ binding, productionHashes, loader, checks: { loaderClean: loader.errors.length === 0 && loader.warnings.length === 0, workflowToolPresent: loader.tools.some((tool) => tool.name === 'workflow'), taskToolPresent: loader.tools.some((tool) => tool.name === 'task'), todoToolPresent: loader.tools.some((tool) => tool.name === 'session_todo'), taskSchemaNoLegacy: !loader.tools.some((tool) => tool.name === 'task' && (tool.properties.includes('deliveryId') || tool.properties.includes('nodeId'))) } }, null, 2)}\n`);

const events = [];
const notes = [];
const uiRequests = [];
let stderr = '';
let buffer = '';
const pending = new Map();
const child = spawn(piBin, [
  '--mode', 'rpc',
  '--agent-dir', production,
  '--session-id', sessionId,
  '--session-dir', path.join(tempRoot, 'sessions'),
  '--offline', '--no-approve', '--no-mcp',
  '--no-skills', '--no-prompt-templates', '--no-context-files', '--no-themes',
  '--model', model,
  '--thinking', 'off',
  '--tools', 'task,workflow',
  '--system-prompt', 'You are a strict production smoke automation harness. Call tools exactly as instructed and never modify files.',
], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: production, PI_WORKFLOW_ANNOTATE: 'off' }, stdio: ['pipe', 'pipe', 'pipe'] });
const write = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
const onLine = (line) => {
  if (!line.trim()) return;
  let record;
  try { record = JSON.parse(line); } catch { return; }
  events.push(record);
  if (record.type === 'response' && typeof record.id === 'string') {
    const resolver = pending.get(record.id);
    if (resolver) { pending.delete(record.id); resolver(record); }
  }
  if (record.type === 'extension_ui_request') {
    uiRequests.push(record);
    if (record.method === 'confirm') write({ type: 'extension_ui_response', id: record.id, confirmed: false });
    else if (record.method === 'select') write({ type: 'extension_ui_response', id: record.id, value: record.options?.[0] });
    else if (record.method === 'input' || record.method === 'editor') write({ type: 'extension_ui_response', id: record.id, value: '' });
    if (record.method === 'notify') notes.push(String(record.message ?? ''));
  }
};
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  for (;;) {
    const index = buffer.indexOf('\n');
    if (index < 0) break;
    onLine(buffer.slice(0, index));
    buffer = buffer.slice(index + 1);
  }
});
child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => { stderr += chunk; });
const command = (type, payload = {}, timeout = 30000) => new Promise((resolve, reject) => {
  const id = `${type}-${Math.random().toString(36).slice(2)}`;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type}_TIMEOUT`)); }, timeout);
  pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
  write({ id, type, ...payload });
});
const prompt = (message, timeout = 60000) => command('prompt', { message }, timeout);
const waitFor = async (label, predicate, timeout = 180000, interval = 200) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = predicate();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`WAIT_TIMEOUT:${label}`);
};
const result = { version: 1, schema: 'h7-04-production-smoke@1', generatedAt: new Date().toISOString(), authorizedBy: 'real user 2026-12-23: A1, A3-A7 approved', binding, production, model, sessionId, packages: productionHashes, loader, task: { started: false, ended: false, error: false }, workflow: { started: false, runId: null, status: null, cancelled: false }, checks: {}, notes, uiRequestCount: 0, cleanup: {}, allPassed: false };
try {
  await waitFor('startup', () => events.length > 0, 15000);
  await sleep(800);
  const commandsResponse = await command('get_commands');
  const commands = commandsResponse?.data?.commands ?? [];
  result.commands = { workflow: commands.some((entry) => entry.name === 'workflow'), count: commands.length };
  const stateResponse = await command('get_state');
  result.piState = stateResponse?.data ?? null;

  await prompt('/workflow off');
  await sleep(500);

  const beforeTaskSettled = events.filter((event) => event.type === 'agent_settled').length;
  const taskMessage = [
    'Call the task tool exactly once with this JSON argument:',
    JSON.stringify({ action: 'run', goal: 'production smoke', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Reply exactly H7_04_TASK_OK and nothing else.' }] }),
    'Do not call any other tool. After the task tool returns, reply with exactly H7_04_TASK_DONE.',
  ].join('\n');
  const taskPromptResponse = await prompt(taskMessage, 60000);
  await waitFor('task-agent-settled', () => events.filter((event) => event.type === 'agent_settled').length > beforeTaskSettled, 240000);
  await sleep(600);
  const taskEvents = events.filter((event) => event.type.startsWith('tool_execution_') || event.type === 'agent_settled');
  const taskStarts = taskEvents.filter((event) => event.type === 'tool_execution_start' && event.toolName === 'task');
  const taskEnds = taskEvents.filter((event) => event.type === 'tool_execution_end' && event.toolName === 'task');
  const taskEnd = taskEnds.at(-1);
  const taskText = taskEnd === undefined ? '' : JSON.stringify(taskEnd.result ?? taskEnd);
  result.task = {
    started: taskStarts.length === 1,
    ended: taskEnds.length === 1,
    error: taskEnd?.isError === true,
    promptSuccess: taskPromptResponse?.success === true,
    startArgs: taskStarts[0]?.args,
    resultContainsExpected: taskText.includes('H7_04_TASK_OK'),
    resultExcerpt: taskText.slice(0, 2000),
  };
  result.checks.taskSmokePassed = result.task.started && result.task.ended && !result.task.error && result.task.resultContainsExpected;
  writeFileSync(path.join(evidenceRoot, 'task-smoke.json'), `${JSON.stringify(result.task, null, 2)}\n`);

  const startPromptResponse = await prompt('/workflow start production smoke', 30000);
  const newRunId = await waitFor('workflow-run-created', () => {
    const current = existsSync(runsRoot) ? readdirSync(runsRoot).sort() : [];
    const added = current.filter((id) => !runsBefore.includes(id));
    if (added.length === 0) return undefined;
    const stateFile = path.join(runsRoot, added[0], 'state.json');
    if (!existsSync(stateFile)) return undefined;
    const body = readJson(stateFile);
    return body?.state?.id === added[0] ? added[0] : undefined;
  }, 30000);
  await sleep(500);
  const runState = () => readJson(path.join(runsRoot, newRunId, 'state.json')).state;
  const startedState = runState();
  const statusPromptResponse = await prompt('/workflow status', 15000);
  await sleep(300);
  await prompt('/workflow cancel', 15000);
  await waitFor('workflow-cancelled', () => runState().status === 'cancelled', 30000);
  const cancelledState = runState();
  result.workflow = {
    started: startPromptResponse?.success === true,
    runId: newRunId,
    playbookId: startedState.playbookId,
    initialStatus: startedState.status,
    status: cancelledState.status,
    cancelled: cancelledState.status === 'cancelled',
    statusCommandSuccess: statusPromptResponse?.success === true,
    runDirFiles: readdirSync(path.join(runsRoot, newRunId)).sort(),
  };
  result.checks.workflowSmokePassed = result.workflow.started && result.workflow.initialStatus === 'ready' && result.workflow.cancelled;
  writeFileSync(path.join(evidenceRoot, 'workflow-smoke.json'), `${JSON.stringify(result.workflow, null, 2)}\n`);

  try { child.stdin.end(); } catch { /* ignore */ }
  await Promise.race([new Promise((resolve) => child.on('close', resolve)), sleep(5000)]);
  if (child.exitCode === null) child.kill('SIGTERM');
  await sleep(1200);
  if (child.exitCode === null) child.kill('SIGKILL');
  await sleep(300);

  const runtimeRoot = path.join(production, 'subagents/runtime-v2');
  const related = [];
  for (const sub of ['owners', 'workspaces']) {
    const dir = path.join(runtimeRoot, sub);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir)) {
      const absolute = path.join(dir, file);
      try { const body = readJson(absolute); const text = JSON.stringify(body); if (text.includes(newRunId) || text.includes(sessionId)) related.push({ kind: sub, file, body }); } catch { /* ignore */ }
    }
  }
  const activeRelated = related.filter((entry) => /active|unknown|pending|running/u.test(String(entry.body.state ?? entry.body.status ?? '')));
  const ownerRelated = related.filter((entry) => entry.kind === 'owners');
  const workspaceRelated = related.filter((entry) => entry.kind === 'workspaces');
  result.cleanup = {
    relatedRuntimeRecords: related.map((entry) => ({ kind: entry.kind, file: entry.file, state: entry.body.state, cleanup: entry.body.cleanup })),
    ownersClosed: ownerRelated.every((entry) => entry.body.state === 'closed'),
    workspacesClosed: workspaceRelated.every((entry) => entry.body.state === 'closed'),
    activeRelated: activeRelated.length,
    runDirFiles: readdirSync(path.join(runsRoot, newRunId)).sort(),
    controllerLockAbsent: !readdirSync(path.join(runsRoot, newRunId)).some((name) => /lock/u.test(name)),
    sessionPreferenceCreated: existsSync(sessionPrefPath),
  };
  if (!prefExistedBefore && existsSync(sessionPrefPath)) rmSync(sessionPrefPath, { force: true });
  result.cleanup.sessionPreferenceRemoved = !prefExistedBefore && !existsSync(sessionPrefPath);
  result.checks.cleanupConfirmed = result.cleanup.activeRelated === 0 && result.cleanup.ownersClosed && result.cleanup.workspacesClosed && result.cleanup.controllerLockAbsent && result.cleanup.sessionPreferenceRemoved;
  result.checks.workflowRunCancelled = runState().status === 'cancelled';
  result.checks.noActiveRunAdded = existsSync(runsRoot) ? readdirSync(runsRoot).every((id) => { try { const s = readJson(path.join(runsRoot, id, 'state.json')).state; return !/^(running|waiting_approval|waiting_subagent|verifying|ready)$/u.test(String(s.status)); } catch { return true; } }) : true;
  result.checks.packagesMatchCandidate = productionHashes.workflowBundleSha256 === binding.workflowBundleSha256 && productionHashes.subagentsBundleSha256 === binding.subagentsBundleSha256 && productionHashes.gateSha256 === binding.gateSha256;
  result.checks.loaderClean = loader.errors.length === 0 && loader.warnings.length === 0;
  result.checks.workflowToolPresent = loader.tools.some((tool) => tool.name === 'workflow');
  result.checks.taskToolPresent = loader.tools.some((tool) => tool.name === 'task');
  result.checks.todoToolPresent = loader.tools.some((tool) => tool.name === 'session_todo');
  result.checks.taskSchemaNoLegacy = !loader.tools.some((tool) => tool.name === 'task' && (tool.properties.includes('deliveryId') || tool.properties.includes('nodeId')));
  result.checks.workflowCommandPresent = result.commands.workflow === true;
  result.uiRequestCount = uiRequests.length;
  result.stderrTail = stderr.slice(-4000);
  result.commandNotes = notes.slice(-100);
  result.allPassed = Object.values(result.checks).every(Boolean);
  writeFileSync(path.join(evidenceRoot, 'smoke-events.jsonl'), `${events.map((event) => JSON.stringify(event)).join('\n')}\n`);
  writeFileSync(path.join(evidenceRoot, 'smoke-stderr.txt'), stderr);
  writeFileSync(path.join(evidenceRoot, 'smoke-result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks: result.checks, task: result.task, workflow: result.workflow, cleanup: result.cleanup, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
  result.stderrTail = stderr.slice(-4000);
  result.checks.smokeCompleted = false;
  try { writeFileSync(path.join(evidenceRoot, 'smoke-events.jsonl'), `${events.map((event) => JSON.stringify(event)).join('\n')}\n`); } catch { /* ignore */ }
  try { writeFileSync(path.join(evidenceRoot, 'smoke-result.json'), `${JSON.stringify(result, null, 2)}\n`); } catch { /* ignore */ }
  try { child.kill('SIGTERM'); } catch { /* ignore */ }
  console.error(result.error);
  process.exitCode = 1;
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  if (!prefExistedBefore && existsSync(sessionPrefPath)) rmSync(sessionPrefPath, { force: true });
}
