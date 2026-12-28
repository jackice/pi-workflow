import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync, symlinkSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-25-h7-v311/probes/production');
mkdirSync(evidenceDir, { recursive: true });
const production = path.join(homedir(), '.pi/agent');
const piBin = process.env.PI_BIN ?? 'pi';
const model = 'zkdn-ds-proxy/deepseek-v4.1-flash';
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const workflowBundle = path.join(production, 'npm/node_modules/@jackice/pi-workflow/bundle/index.js');
const subagentsBundle = path.join(production, 'npm/node_modules/@jackice/pi-subagents/bundle/index.js');
const gateExtension = path.join(production, 'npm/node_modules/@jackice/pi-approval-gate/index.ts');
const driver = path.join(repo, 'probes/r6-real-driver.mjs');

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
        if (record.type === 'response' && typeof record.id === 'string') { const r = this.pending.get(record.id); if (r) { this.pending.delete(record.id); r(record); } }
        if (record.type === 'extension_ui_request' && record.method === 'notify') this.notes.push(String(record.message ?? ''));
      }
    });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk) => { this.stderr += chunk; });
  }
  write(value) { this.child.stdin.write(`${JSON.stringify(value)}\n`); }
  command(type, payload = {}, timeout = 120000) {
    return new Promise((resolve, reject) => {
      const id = `${type}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${type}_TIMEOUT`)); }, timeout);
      this.pending.set(id, (record) => { clearTimeout(timer); resolve(record); });
      this.write({ id, type, ...payload });
    });
  }
  async prompt(message, timeout = 600000, runDir = undefined, expectAgent = true, ignoreRunIds = []) {
    const before = this.events.filter((e) => e.type === 'agent_settled').length;
    const response = await this.command('prompt', { message }, timeout);
    if (response?.success !== true) throw new Error(`PROMPT_FAILED:${JSON.stringify(response)}`);
    if (!expectAgent) return response;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (this.events.filter((e) => e.type === 'agent_settled').length > before) return response;
      if (runDir !== undefined && existsSync(runDir)) {
        try {
          for (const id of readdirSync(runDir)) {
            if (ignoreRunIds.includes(id)) continue;
            const state = JSON.parse(readFileSync(path.join(runDir, id, 'state.json'), 'utf8')).state;
            if (state?.status === 'completed' || state?.status === 'blocked' || state?.status === 'cancelled') { await this.command('abort', {}, 30000).catch(() => undefined); return response; }
          }
        } catch { /* mid-write */ }
      }
      await sleep(150);
    }
    throw new Error('AGENT_SETTLE_TIMEOUT');
  }
}

function setupProject() {
  const root = mkdtempSync(path.join(tmpdir(), 'r7-smoke-project-'));
  writeFileSync(path.join(root, 'README.md'), 'R7 production smoke fixture.\n');
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 'r7@example.test'); git(root, 'config', 'user.name', 'R7');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'smoke base');
  return root;
}

async function runWorkflowSmoke() {
  const project = setupProject();
  const sessions = mkdtempSync(path.join(tmpdir(), 'r7-smoke-sessions-'));
  const workflowSettings = path.join(production, 'workflows/settings.json');
  const priorSettings = existsSync(workflowSettings) ? readFileSync(workflowSettings, 'utf8') : undefined;
  const runsRoot = path.join(production, 'workflows/v3/runs');
  const runsBefore = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
  const workflowConfig = priorSettings === undefined ? {} : JSON.parse(priorSettings);
  workflowConfig.preauthorizedScopes = [...(Array.isArray(workflowConfig.preauthorizedScopes) ? workflowConfig.preauthorizedScopes : []), { root: project, allowedPaths: ['.'], maxRisk: 'simple' }];
  mkdirSync(path.dirname(workflowSettings), { recursive: true });
  writeFileSync(workflowSettings, JSON.stringify(workflowConfig, null, 2));
  const child = spawn(piBin, [
    '--mode', 'rpc', '--agent-dir', production, '--session-dir', sessions,
    '--no-extensions', '-e', driver, '-e', gateExtension, '-e', subagentsBundle, '-e', workflowBundle,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--tools', 'workflow,read,grep,find,ls',
    '--model', model,
  ], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: production, PI_APPROVAL_ACTIVITY: '1', R6_REAL_LOG: path.join(evidenceDir, 'workflow-real-events.jsonl'), R6_REAL_RESULT: path.join(evidenceDir, 'workflow-real-driver.json') }, stdio: ['pipe', 'pipe', 'pipe'] });
  const rpc = new Rpc(child);
  await sleep(1200);
  try {
    await rpc.prompt('/workflow inspect no-such-workflow', 30000, undefined, false);
    await sleep(200);
    const invalidInspectRejected = rpc.notes.some((n) => n.includes('unavailable: no-such-workflow'));
    await rpc.prompt('/workflow use investigation', 30000, undefined, false);
    await rpc.prompt('/workflow risk simple', 30000, undefined, false);
    await rpc.prompt('Investigate README.md and report the fixture content. Call workflow tool action=submit with content {"body":"Production smoke investigation report","coverage":["README.md"],"evidenceRefs":["README.md"]}.', 600000, runsRoot, true, runsBefore);
    let finalRun;
    for (let i = 0; i < 6; i += 1) {
      await sleep(300);
      const ids = existsSync(runsRoot) ? readdirSync(runsRoot).filter((id) => !runsBefore.includes(id)) : [];
      if (ids.length > 0) {
        finalRun = JSON.parse(readFileSync(path.join(runsRoot, ids[0], 'state.json'), 'utf8')).state;
        if (finalRun.status === 'completed' || finalRun.status === 'blocked' || finalRun.status === 'cancelled') break;
      }
      await rpc.prompt('Continue the workflow stage; call workflow tool action=submit with the required JSON content.', 600000, runsRoot, true, runsBefore);
    }
    const children = [];
    const sr = path.join(production, 'subagents/runs');
    if (existsSync(sr)) {
      const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, e.name); if (e.isDirectory()) walk(full); else if (e.name === 'run.json') { try { const r = JSON.parse(readFileSync(full, 'utf8')); if (r.runId === finalRun?.id || true) children.push({ agentId: r.agentId, state: r.state, runId: r.runId }); } catch {} } } };
      // only children created during this smoke are inspected via newly created sessions not needed
      void walk;
    }
    const workflowResult = {
      project, runId: finalRun?.id ?? null, status: finalRun?.status ?? null,
      cursor: finalRun?.cursor ?? null, artifacts: (finalRun?.artifacts ?? []).map((a) => a.id),
      invalidInspectRejected, newRun: finalRun !== undefined && !runsBefore.includes(finalRun.id),
      notifications: rpc.notes.slice(-10), stderrTail: rpc.stderr.slice(-800),
    };
    if (!(workflowResult.newRun && workflowResult.status === 'completed' && workflowResult.artifacts.includes('report') && workflowResult.invalidInspectRejected === true)) {
      const failureDir = path.join(evidenceDir, 'workflow-failure-sessions');
      rmSync(failureDir, { recursive: true, force: true });
      cpSync(sessions, failureDir, { recursive: true, dereference: false });
      writeFileSync(path.join(evidenceDir, 'workflow-failure.json'), JSON.stringify({ result: workflowResult, events: rpc.events.slice(-200) }, null, 2) + '\n');
    }
    return workflowResult;
  } finally {
    try { child.stdin.end(); } catch {}
    await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500); child.on('close', () => { clearTimeout(timer); resolve(); }); });
    if (priorSettings === undefined) rmSync(workflowSettings, { force: true }); else writeFileSync(workflowSettings, priorSettings);
    rmSync(project, { recursive: true, force: true });
    rmSync(sessions, { recursive: true, force: true });
  }
}

async function runTaskSmoke() {
  const project = setupProject();
  const smokeAgent = mkdtempSync(path.join(tmpdir(), 'r7-smoke-agent-'));
  for (const name of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, name))) cpSync(path.join(production, name), path.join(smokeAgent, name));
  if (existsSync(path.join(production, 'npm/node_modules'))) { mkdirSync(path.join(smokeAgent, 'npm'), { recursive: true }); symlinkSync(path.join(production, 'npm/node_modules'), path.join(smokeAgent, 'npm/node_modules'), 'dir'); }
  mkdirSync(path.join(smokeAgent, 'agents'), { recursive: true });
  writeFileSync(path.join(smokeAgent, 'settings.json'), JSON.stringify({ theme: 'catppuccin-mocha', quietStartup: true, packages: [], subagents: { defaultModel: model, defaultThinking: 'medium' }, approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  const sessions = mkdtempSync(path.join(tmpdir(), 'r7-smoke-task-sessions-'));
  const child = spawn(piBin, [
    '--mode', 'rpc', '--agent-dir', smokeAgent, '--session-dir', sessions,
    '--no-extensions', '-e', driver, '-e', gateExtension, '-e', subagentsBundle, '-e', workflowBundle,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--tools', 'task,read,grep,find,ls',
    '--model', model,
  ], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: smokeAgent, R6_REAL_LOG: path.join(evidenceDir, 'task-real-events.jsonl'), R6_REAL_RESULT: path.join(evidenceDir, 'task-real-driver.json') }, stdio: ['pipe', 'pipe', 'pipe'] });
  const rpc = new Rpc(child);
  await sleep(1200);
  try {
    await rpc.prompt('/workflow off', 30000, undefined, false);
    const message = [
      'Call the task tool exactly once with this JSON argument:',
      JSON.stringify({ action: 'run', goal: 'production smoke', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Reply exactly R7_TASK_OK and nothing else.' }] }),
      'Do not call any other tool. After the task tool returns, reply with exactly R7_TASK_DONE.',
    ].join('\n');
    const response = await rpc.prompt(message, 600000);
    await sleep(500);
    const toolStarts = rpc.events.filter((e) => e.type === 'tool_execution_start' && e.toolName === 'task');
    const toolEnds = rpc.events.filter((e) => e.type === 'tool_execution_end' && e.toolName === 'task');
    const text = JSON.stringify(toolEnds.at(-1) ?? '');
    let activeOwners = 0; let activeWorkspaces = 0;
    const runtime = path.join(smokeAgent, 'subagents/runtime-v2');
    for (const sub of ['owners', 'workspaces']) {
      const dir = path.join(runtime, sub); if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) { try { const b = JSON.parse(readFileSync(path.join(dir, name), 'utf8')); if (b.state === 'active') { if (sub === 'owners') activeOwners += 1; else activeWorkspaces += 1; } } catch {} }
    }
    const runRoot = path.join(smokeAgent, 'subagents/runs');
    const childRuns = [];
    if (existsSync(runRoot)) for (const id of readdirSync(runRoot)) { const attempts = path.join(runRoot, id, 'attempts'); if (!existsSync(attempts)) continue; for (const a of readdirSync(attempts)) { const f = path.join(attempts, a, 'run.json'); if (existsSync(f)) { try { const r = JSON.parse(readFileSync(f, 'utf8')); childRuns.push({ agentId: r.agentId, state: r.state, agentDigest: r.agentDigest }); } catch {} } } }
    return { promptSuccess: response.success === true, started: toolStarts.length === 1, ended: toolEnds.length === 1, error: toolEnds.at(-1)?.isError === true, matched: text.includes('R7_TASK_OK'), resultExcerpt: text.slice(0, 2000), activeOwners, activeWorkspaces, childRuns, stderrTail: rpc.stderr.slice(-800) };
  } finally {
    try { child.stdin.end(); } catch {}
    await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500); child.on('close', () => { clearTimeout(timer); resolve(); }); });
    rmSync(project, { recursive: true, force: true }); rmSync(smokeAgent, { recursive: true, force: true }); rmSync(sessions, { recursive: true, force: true });
  }
}

const preflight = JSON.parse(readFileSync(path.join(repo, 'docs/acceptance/2026-12-25-h7-v311/preflight.json'), 'utf8'));
const candidate = JSON.parse(readFileSync(path.join(repo, 'docs/acceptance/2026-12-25-h7-v311/candidate.json'), 'utf8'));
const expectedDeps = Object.fromEntries(preflight.source.dependencies.map((d) => [d.name, d.hash]));
const beforeProductionRuns = existsSync(path.join(production, 'workflows/v3/runs')) ? readdirSync(path.join(production, 'workflows/v3/runs')) : [];
const installedPackage = JSON.parse(readFileSync(path.join(production, 'npm/node_modules/@jackice/pi-workflow/package.json'), 'utf8'));
const result = { version: 1, generatedAt: new Date().toISOString(), authorizedBy: 'user 2026-12-28: release @jackice/pi-workflow@3.1.1 and production install/smoke', model, production, installedVersion: installedPackage.version, packageHashes: { workflowBundle: sha(workflowBundle), subagentsBundle: sha(subagentsBundle), gate: sha(gateExtension) }, workflowBefore: beforeProductionRuns, task: undefined, workflow: undefined, productionState: undefined, checks: {}, allPassed: false };
try {
  result.task = await runTaskSmoke();
  result.workflow = await runWorkflowSmoke();
  let prodActiveOwners = 0; let prodActiveWorkspaces = 0;
  for (const [sub, key] of [['owners', 'owners'], ['workspaces', 'workspaces']]) {
    const dir = path.join(production, 'subagents/runtime-v2', sub);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) { try { const b = JSON.parse(readFileSync(path.join(dir, name), 'utf8')); if (b.state === 'active') { if (key === 'owners') prodActiveOwners += 1; else prodActiveWorkspaces += 1; } } catch {} }
  }
  let prodActiveGate = 0;
  const activityFile = path.join(production, 'approval-gate/activity/activity.json');
  if (existsSync(activityFile)) { try { const a = JSON.parse(readFileSync(activityFile, 'utf8')); prodActiveGate = (a.leases ?? []).filter((x) => x.state === 'active').length + (a.executions ?? []).filter((x) => x.cleanup !== 'confirmed').length; } catch {} }
  result.productionState = { activeOwners: prodActiveOwners, activeWorkspaces: prodActiveWorkspaces, activeGate: prodActiveGate };
  result.checks = {
    taskSmokePassed: result.task.started && result.task.ended && !result.task.error && result.task.matched && result.task.activeOwners === 0 && result.task.activeWorkspaces === 0,
    workflowSmokePassed: result.workflow.newRun && result.workflow.status === 'completed' && result.workflow.artifacts.includes('report') && result.workflow.invalidInspectRejected === true,
    invalidInspectRejected: result.workflow.invalidInspectRejected === true,
    ownershipClosed: prodActiveOwners === 0 && prodActiveWorkspaces === 0 && prodActiveGate === 0,
    versionMatches: installedPackage.version === '3.1.1' && candidate.pack.tarball.path.endsWith('3.1.1.tgz'),
    packageHashesMatch: result.packageHashes.workflowBundle === preflight.pack.bundle.sha256 && result.packageHashes.gate === expectedDeps['pi-approval-gate'] && (result.packageHashes.subagentsBundle === expectedDeps['pi-subagents'] || Object.values(expectedDeps).includes(result.packageHashes.subagentsBundle)),
  };
  result.allPassed = Object.values(result.checks).every(Boolean);
  writeFileSync(path.join(evidenceDir, 'production-smoke.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  result.error = error instanceof Error ? error.stack ?? error.message : String(error);
  writeFileSync(path.join(evidenceDir, 'production-smoke.json'), JSON.stringify(result, null, 2) + '\n');
  console.error(result.error);
  process.exitCode = 1;
}
