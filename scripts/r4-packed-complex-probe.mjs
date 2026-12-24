import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-24-r4/probes/packed-complex');
const bundle = path.join(repo, 'bundle/index.js'); const subagentsBundle = path.resolve(repo, '..', 'pi-subagents', 'bundle', 'index.js');
const driver = path.join(repo, 'probes/r4-packed-complex-driver.mjs'); const providerModule = path.join(repo, 'tests/fixtures/r4-complex-child-provider.mjs');
const piBin = process.env.PI_BIN ?? 'pi'; const piAi = process.env.PI_AI_MODULE ?? path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js');
rmSync(evidenceDir, { recursive: true, force: true }); mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r4c-packed-${process.pid}-${Date.now()}`); const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true }); mkdirSync(path.join(agentDir, 'agents'), { recursive: true }); mkdirSync(path.join(project, 'test'), { recursive: true });
const git = (...args) => process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
git('init', '-q'); git('config', 'user.email', 'r4@example.test'); git('config', 'user.name', 'R4');
writeFileSync(path.join(project, 'README.md'), 'r4 complex fixture\n'); git('add', '.'); git('commit', '-q', '-m', 'fixture');
const baseHead = git('rev-parse', 'HEAD').trim();
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] }, null, 2));
const scriptCheck = (id, phase, expectedCase, expectedFailure) => ({ id, argv: ['node', `test/${id}.mjs`], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure, testInputs: [`test/${id}.mjs`] } } : {}), purpose: 'local-test', phase, dispatchInputs: [`test/${id}.mjs`], report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase } });
writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ task1: scriptCheck('task1', 'red-green', 'task1 adds', 'task1 adds broken'), task2: scriptCheck('task2', 'red-green', 'task2 adds', 'task2 adds broken'), integration: scriptCheck('integration', 'integration', 'integration adds') }, null, 2));
for (const [id, desc] of [['architect', 'Architect'], ['planner', 'Planner'], ['design-reviewer', 'Design reviewer']]) writeFileSync(path.join(agentDir, 'agents', `${id}.md`), `---\nname: ${id}\ndescription: ${desc}\ntools: read\n---\n${desc}.\n`);
writeFileSync(path.join(agentDir, 'agents', 'implementer.md'), '---\nname: implementer\ndescription: Implementer\ntools: read, grep, find, ls, edit, write\n---\nImplement task.\n');
const log = path.join(evidenceDir, 'events.jsonl'); const driverResultFile = path.join(evidenceDir, 'driver-result.json'); const resultPath = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, ['--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc', '--offline', '--no-extensions', '-e', driver, '-e', subagentsBundle, '-e', bundle, '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'r4c-faux/r4c-1'], { cwd: project, env: { ...process.env, R4_LOG: log, R4_RESULT: driverResultFile, R4_PI_AI: piAi, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: providerModule, R4_WORKSPACE_DEBUG: path.join(evidenceDir, 'workspace-debug.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = ''; let buffer = ''; const lines = [];
child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, timeout = 45000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (pred()) return true; await sleep(100); } return false; }
try {
  await sleep(1000);
  child.stdin.write(`${JSON.stringify({ id: 'use', type: 'prompt', message: '/workflow use feature' })}\n`); await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'risk', type: 'prompt', message: '/workflow risk complex' })}\n`); await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'goal', type: 'prompt', message: 'implement two tasks' })}\n`); await waitFor(() => lines.some((l) => l.includes('WAITING_SPEC_APPROVAL'))); await sleep(500);
  child.stdin.write(`${JSON.stringify({ id: 'approve-spec', type: 'prompt', message: '/workflow approve spec-approve' })}\n`); await sleep(1500);
  child.stdin.write(`${JSON.stringify({ id: 'approve-plan', type: 'prompt', message: '/workflow approve plan-approve' })}\n`); await sleep(3000);
  const stateDir = path.join(agentDir, 'workflows', 'v3', 'runs');
  const runDirs = existsSync(stateDir) ? readdirSync(stateDir) : [];
  const states = runDirs.map((id) => JSON.parse(readFileSync(path.join(stateDir, id, 'state.json'), 'utf8')).state);
  const finalRun = states[0];
  let worktreeHead = ''; let worktreeFiles = [];
  if (finalRun?.worktree?.path && existsSync(finalRun.worktree.path)) {
    worktreeHead = process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', finalRun.worktree.path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    worktreeFiles = existsSync(path.join(finalRun.worktree.path, 'test')) ? readdirSync(path.join(finalRun.worktree.path, 'test')).sort() : [];
  }
  const originStatus = git('status', '--porcelain');
  const originHead = git('rev-parse', 'HEAD').trim();
  const notifications = []; for (const line of lines) { try { const r = JSON.parse(line); if (r?.type === 'extension_ui_request' && r?.method === 'notify') notifications.push(r.message); } catch {} }
  const checks = {
    runCompleted: finalRun?.status === 'completed',
    approvals: (finalRun?.approvals?.length ?? 0) >= 2,
    worktreeIsolated: finalRun?.worktree?.path !== undefined && finalRun.worktree.path !== project,
    originClean: originStatus === '' && originHead === baseHead,
    childWritesInWorktree: worktreeFiles.includes('task1.mjs') && worktreeFiles.includes('task2.mjs'),
    checksRecorded: (finalRun?.checkRecords?.filter((c) => c.passed).length ?? 0) >= 5,
    reviewsAtLeast4: (finalRun?.reviews?.length ?? 0) >= 4,
  };
  const environment = { workflowBundleSha256: process.getBuiltinModule('node:crypto').createHash('sha256').update(readFileSync(bundle)).digest('hex'), subagentsCommit: (() => { try { return process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', path.resolve(repo, '..', 'pi-subagents'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })(), subagentsBundleSha256: process.getBuiltinModule('node:crypto').createHash('sha256').update(readFileSync(subagentsBundle)).digest('hex'), piWorkflowCommit: (() => { try { return process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })() };
  if (finalRun) writeFileSync(path.join(evidenceDir, 'state.json'), JSON.stringify(finalRun, null, 2) + '\n');
  const result = { version: 1, generatedAt: new Date().toISOString(), environment, checks, allPassed: Object.values(checks).every(Boolean), notifications, finalRun: finalRun ? { id: finalRun.id, status: finalRun.status, blockReason: finalRun.blockReason, cursor: finalRun.cursor, worktree: finalRun.worktree, approvals: finalRun.approvals?.length, checkRecords: finalRun.checkRecords?.map((c) => ({ checkId: c.checkId, phase: c.phase, passed: c.passed })), reviews: finalRun.reviews?.length, artifacts: finalRun.artifacts?.map((a) => a.type) } : null, worktreeFiles, originStatus, originHead, baseHead, stdoutTail: stdout.slice(-1000), stderr };
  writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result, null, 2)); if (!result.allPassed) process.exitCode = 1;
} catch (e) { writeFileSync(path.join(evidenceDir, 'error.txt'), `${String(e)}\n${stdout}\n${stderr}`); console.error(String(e)); process.exitCode = 1; }
finally { try { child.stdin.end(); } catch {} await new Promise((r) => { const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 2000); child.on('close', () => { clearTimeout(t); r(); }); }); writeFileSync(path.join(evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`); }
