import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..', '..', '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-25-h6-v311/probes/packed-simple');
const bundle = path.join(repo, 'bundle/index.js');
const subagentsBundle = path.resolve(repo, '..', 'pi-subagents', 'bundle', 'index.js');
const gateExtension = path.resolve(repo, '..', 'pi-approval-gate', 'index.ts');
const driver = path.join(repo, 'probes/r3-packed-driver.mjs');
const providerModule = path.join(repo, 'tests/fixtures/r3-review-provider.mjs');
const piBin = process.env.PI_BIN ?? 'pi';
const piAi = process.env.PI_AI_MODULE ?? path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js');
const subagentsCommit = (() => { try { return process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', path.resolve(repo, '..', 'pi-subagents'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
const sha256 = (file) => process.getBuiltinModule('node:crypto').createHash('sha256').update(readFileSync(file)).digest('hex');
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r3-packed-${process.pid}-${Date.now()}`);
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
mkdirSync(path.join(project, 'test'), { recursive: true });
const git = (...args) => { const { execFileSync } = process.getBuiltinModule('node:child_process'); return execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }); };
git('init', '-q'); git('config', 'user.email', 'r3@example.test'); git('config', 'user.name', 'R3');
writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
writeFileSync(path.join(project, 'test', 'calc.mjs'), 'process.exit(1);\n');
git('add', '.'); git('commit', '-q', '-m', 'fixture');
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['calc.js', 'test/**'], maxRisk: 'simple' }] }, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
  unit: { id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' }, regression: { id: 'calc-add', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] } },
  integration: { id: 'integration', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' } },
}, null, 2));
const log = path.join(evidenceDir, 'events.jsonl');
const driverResultFile = path.join(evidenceDir, 'driver-result.json');
const resultPath = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, [
  '--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc',
  '--offline', '--no-extensions', '-e', driver, '-e', gateExtension, '-e', subagentsBundle, '-e', bundle,
  '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'r3-faux/r3-1',
], { cwd: project, env: { ...process.env, R3_LOG: log, R3_RESULT: driverResultFile, R3_PROJECT: project, R3_PI_AI: piAi, PI_CODING_AGENT_DIR: agentDir, PI_APPROVAL_ACTIVITY: '1', PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: providerModule, R3_REVIEW_LOG: path.join(evidenceDir, 'review-provider.jsonl'), R3_PI_AI: piAi }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = ''; let buffer = ''; const lines = [];
child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitSettled(count, timeout = 45000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (lines.filter((l) => l.includes('"agent_settled"')).length >= count) return; if (lines.some((l) => l.includes('R3_DONE'))) return; await sleep(100); } }
try {
  await sleep(1000);
  child.stdin.write(`${JSON.stringify({ id: 'use', type: 'prompt', message: '/workflow use feature' })}\n`);
  await sleep(400);
  child.stdin.write(`${JSON.stringify({ id: 'goal', type: 'prompt', message: 'fix add(1,2) to return 3 with a real test' })}\n`);
  const waitTerminal = async (timeout = 60000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const dir = path.join(agentDir, 'workflows', 'v3', 'runs');
      if (existsSync(dir)) {
        for (const id of (await import('node:fs')).readdirSync(dir)) {
          try {
            const state = JSON.parse(readFileSync(path.join(dir, id, 'state.json'), 'utf8')).state;
            if (state?.status === 'completed' || state?.status === 'blocked') return;
          } catch { /* ignore */ }
        }
      }
      if (lines.some((l) => l.includes('R3_DONE'))) return;
      await sleep(150);
    }
  };
  await waitTerminal(60000);
  await sleep(500);
  const notifications = [];
  for (const line of lines) { try { const r = JSON.parse(line); if (r?.type === 'extension_ui_request' && r?.method === 'notify') notifications.push(r.message); if (r?.type === 'response' && r?.command === 'prompt') notifications.push(JSON.stringify(r.data)); } catch {} }
  const driver = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { calls: [], started: [], ended: [], providerContexts: [] };
  const calc = readFileSync(path.join(project, 'calc.js'), 'utf8');
  const testFile = readFileSync(path.join(project, 'test', 'calc.mjs'), 'utf8');
  const stateFiles = existsSync(path.join(agentDir, 'workflows', 'v3', 'runs')) ? (await import('node:fs')).readdirSync(path.join(agentDir, 'workflows', 'v3', 'runs')) : [];
  const states = stateFiles.map((id) => JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'v3', 'runs', id, 'state.json'), 'utf8')));
  const finalRun = states.map((s) => s.state).find(Boolean);
  const activityFile = path.join(agentDir, 'approval-gate', 'activity', 'activity.json');
  const gateActivity = existsSync(activityFile) ? JSON.parse(readFileSync(activityFile, 'utf8')) : undefined;
  const results = {
    workflowToolCalled: driver.calls.some((c) => c.toolName === 'workflow'),
    nativeWriteCalled: driver.calls.some((c) => c.toolName === 'write'),
    calcFixed: calc.includes('return a + b;'),
    testWritten: testFile.includes('.test-output/unit.tap'),
    runCompleted: finalRun?.status === 'completed',
    redEvidence: finalRun?.checkRecords?.some((c) => c.phase === 'red'),
    greenEvidence: finalRun?.checkRecords?.some((c) => c.phase === 'green'),
    integrationEvidence: finalRun?.checkRecords?.some((c) => c.phase === 'integration'),
    reviewsRecorded: (finalRun?.reviews?.length ?? 0) >= 2,
    gateLeaseUsed: Array.isArray(gateActivity?.leases) && gateActivity.leases.length >= 1,
    gateLeaseReleased: Array.isArray(gateActivity?.leases) && gateActivity.leases.length >= 1 && gateActivity.leases.every((lease) => lease.state === 'released'),
  };
  const result = { version: 1, generatedAt: new Date().toISOString(), environment: { workflowBundleSha256: sha256(bundle), subagentsCommit, subagentsBundleSha256: sha256(subagentsBundle), gateExtensionSha256: sha256(gateExtension), piBin }, checks: results, notifications, stdoutTail: stdout.slice(-1000), stderr, finalRun: finalRun ? { id: finalRun.id, status: finalRun.status, cursor: finalRun.cursor, checkRecords: finalRun.checkRecords?.map((c) => ({ checkId: c.checkId, phase: c.phase, exitCode: c.evidence.exitCode })), reviews: finalRun.reviews?.length } : null, gateActivity, driver: { calls: driver.calls, started: driver.started, ended: driver.ended, providerContexts: driver.providerContexts } };
  const allPassed = Object.values(results).every(Boolean);
  result.allPassed = allPassed;
  writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (!allPassed) process.exitCode = 1;
} catch (error) {
  writeFileSync(path.join(evidenceDir, 'error.txt'), `${String(error)}\n---STDOUT---\n${stdout}\n---STDERR---\n${stderr}\n`);
  console.error(String(error)); process.exitCode = 1;
} finally {
  try { child.stdin.end(); } catch {}
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  writeFileSync(path.join(evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
}
