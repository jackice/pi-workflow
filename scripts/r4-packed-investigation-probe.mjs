import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-24-r4/probes/packed-investigation');
const bundle = path.join(repo, 'bundle/index.js'); const subagentsBundle = path.resolve(repo, '..', 'pi-subagents', 'bundle', 'index.js');
const driver = path.join(repo, 'probes/r4-packed-investigation-driver.mjs'); const providerModule = path.join(repo, 'tests/fixtures/r4-child-provider.mjs');
const piBin = process.env.PI_BIN ?? 'pi'; const piAi = process.env.PI_AI_MODULE ?? path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js');
rmSync(evidenceDir, { recursive: true, force: true }); mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r4-packed-${process.pid}-${Date.now()}`); const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true }); mkdirSync(path.join(agentDir, 'agents'), { recursive: true }); mkdirSync(project, { recursive: true });
writeFileSync(path.join(project, 'README.md'), 'r4 investigation fixture\n');
const git = (...args) => process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
git('init', '-q'); git('config', 'user.email', 'r4@example.test'); git('config', 'user.name', 'R4'); git('add', '.'); git('commit', '-q', '-m', 'fixture');
const baseHead = git('rev-parse', 'HEAD').trim();
const canonicalProject = process.getBuiltinModule('node:fs').realpathSync(project);
writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: canonicalProject, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, null, 2));
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: canonicalProject, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, null, 2));
writeFileSync(path.join(agentDir, 'agents', 'investigator.md'), '---\nname: investigator\ndescription: Investigate evidence\ntools: read\n---\nInvestigate evidence.\n');
writeFileSync(path.join(agentDir, 'agents', 'evidence-verifier.md'), '---\nname: evidence-verifier\ndescription: Verify evidence\ntools: read\n---\nVerify findings.\n');
const log = path.join(evidenceDir, 'events.jsonl'); const driverResultFile = path.join(evidenceDir, 'driver-result.json'); const resultPath = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, ['--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc', '--offline', '--no-extensions', '-e', driver, '-e', subagentsBundle, '-e', bundle, '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'r4-faux/r4-1'], { cwd: project, env: { ...process.env, R4_LOG: log, R4_RESULT: driverResultFile, R4_PI_AI: piAi, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: providerModule, R4_PI_AI_CHILD: piAi }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = ''; let buffer = ''; const lines = [];
child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  await sleep(1000);
  child.stdin.write(`${JSON.stringify({ id: 'use', type: 'prompt', message: '/workflow use investigation' })}\n`); await sleep(400);
  child.stdin.write(`${JSON.stringify({ id: 'risk', type: 'prompt', message: '/workflow risk complex' })}\n`); await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'goal', type: 'prompt', message: 'investigate README evidence' })}\n`);
  const deadline = Date.now() + 45000; while (Date.now() < deadline && !lines.some((l) => l.includes('R4_DONE'))) await sleep(100);
  await sleep(500);
  const notifications = []; for (const line of lines) { try { const r = JSON.parse(line); if (r?.type === 'extension_ui_request' && r?.method === 'notify') notifications.push(r.message); } catch {} }
  const stateDir = path.join(agentDir, 'workflows', 'v3', 'runs');
  const states = existsSync(stateDir) ? (await import('node:fs')).readdirSync(stateDir).map((id) => JSON.parse(readFileSync(path.join(stateDir, id, 'state.json'), 'utf8')).state) : [];
  const finalRun = states[0];
  const originStatus = git('status', '--porcelain'); const originHead = git('rev-parse', 'HEAD').trim();
  const childRuns = existsSync(path.join(agentDir, 'subagents', 'runs')) ? (await import('node:fs')).readdirSync(path.join(agentDir, 'subagents', 'runs')).length : 0;
  const result = { version: 1, generatedAt: new Date().toISOString(), environment: { workflowBundleSha256: (await import('node:crypto')).createHash('sha256').update(readFileSync(bundle)).digest('hex'), subagentsCommit: (() => { try { return process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', path.resolve(repo, '..', 'pi-subagents'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })(), subagentsBundleSha256: (await import('node:crypto')).createHash('sha256').update(readFileSync(subagentsBundle)).digest('hex'), piWorkflowCommit: (() => { try { return process.getBuiltinModule('node:child_process').execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })() }, checks: { workflowToolCalled: lines.some((l) => l.includes('"toolName":"workflow"') || l.includes('"toolName": "workflow"')), runCompleted: finalRun?.status === 'completed', fanoutRecorded: finalRun?.artifacts?.some((a) => a.type === 'findings'), reportRecorded: finalRun?.artifacts?.some((a) => a.type === 'report'), originUnchanged: originStatus === '' && originHead === baseHead, childRunsAtLeast3: childRuns >= 3, readonlyNoWorkspace: finalRun?.workspaceRef === undefined && finalRun?.worktree === undefined }, notifications, finalRun: finalRun ? { id: finalRun.id, status: finalRun.status, artifacts: finalRun.artifacts?.map((a) => a.type), reviews: finalRun.reviews?.length } : null, stdoutTail: stdout.slice(-500), stderr };
  if (finalRun) writeFileSync(path.join(evidenceDir, 'state.json'), JSON.stringify(finalRun, null, 2) + '\n');
  result.allPassed = Object.values(result.checks).every(Boolean); writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result, null, 2)); if (!result.allPassed) process.exitCode = 1;
} catch (e) { writeFileSync(path.join(evidenceDir, 'error.txt'), `${String(e)}\n${stdout}\n${stderr}`); console.error(String(e)); process.exitCode = 1; }
finally { try { child.stdin.end(); } catch {} await new Promise((r) => { const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 2000); child.on('close', () => { clearTimeout(t); r(); }); }); writeFileSync(path.join(evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`); }
