#!/usr/bin/env node
// H7-02 真实模型 fixture：每个 fixture 在独立 repo/session 中执行并记录 usage provenance。
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
if (!args.includes('--model-authorized')) {
  console.error('MODEL_AUTHORIZATION_REQUIRED: pass --model-authorized after user approval for real model spend');
  process.exit(3);
}
const model = value('--model') ?? 'opencode-go/deepseek-v4.1-flash';
const sourceAgent = path.resolve(value('--source-agent-dir') ?? path.join(homedir(), '.pi', 'agent'));
const outDir = path.resolve(value('--out') ?? 'docs/acceptance/2026-12-08-h7/probes/real-model');
const workflowRepo = process.cwd();
const subagentsEntry = path.resolve('../pi-subagents/bundle/index.js');
mkdirSync(outDir, { recursive: true });
const root = mkdtempSync(path.join(tmpdir(), 'h7-real-model-'));
const agentDir = path.join(root, 'agent');
mkdirSync(path.join(agentDir, 'npm'), { recursive: true });
for (const file of ['auth.json', 'models.json']) if (existsSync(path.join(sourceAgent, file))) cpSync(path.join(sourceAgent, file), path.join(agentDir, file));
if (existsSync(path.join(sourceAgent, 'agents'))) cpSync(path.join(sourceAgent, 'agents'), path.join(agentDir, 'agents'), { recursive: true });
symlinkSync(path.join(sourceAgent, 'npm', 'node_modules'), path.join(agentDir, 'npm', 'node_modules'));

function repo(name, initial = {}) {
  let files = { ...initial };
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  if (Object.keys(files).length === 0) files = { '.gitkeep': '' };
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'h7@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'H7'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
  return dir;
}

function run(name, cwd, prompt, extensions = [], extraEnv = {}) {
  const sessionDir = path.join(root, `sessions-${name}`);
  const extensionArgs = extensions.flatMap((entry) => ['-e', entry]);
  const argv = ['--agent-dir', agentDir, '--session-dir', sessionDir, '--no-extensions', ...extensionArgs,
    '--no-context-files', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-mcp', '--offline',
    '--model', model, '--mode', 'json', '-p', prompt];
  const started = Date.now();
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  try {
    stdout = execFileSync('pi', argv, { cwd, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: '1', ...extraEnv }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    exitCode = typeof error.status === 'number' ? error.status : 1;
    stdout = error.stdout?.toString?.() ?? String(error.stdout ?? '');
    stderr = error.stderr?.toString?.() ?? String(error.stderr ?? '');
  }
  writeFileSync(path.join(outDir, `${name}.jsonl`), stdout);
  writeFileSync(path.join(outDir, `${name}.stderr.log`), stderr);
  let usage = { input: 0, output: 0, totalTokens: 0, cost: 0 };
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const event = JSON.parse(line);
      if (event?.type !== 'message_end' || event?.message?.role !== 'assistant' || event.message.usage === undefined) continue;
      const value = event.message.usage;
      usage.input += value.input ?? 0; usage.output += value.output ?? 0;
      usage.cacheRead += value.cacheRead ?? 0; usage.cacheWrite += value.cacheWrite ?? 0;
      usage.totalTokens += value.totalTokens ?? 0; usage.cost += value.cost?.total ?? 0;
    } catch { /* ignore non-JSON lines */ }
  }
  return { name, exitCode, durationMs: Date.now() - started, usage, usedTask: stdout.includes('"toolName":"task"'), stdout, stderr };
}

const results = [];
try {
  {
    const dir = repo('feature-simple');
    const runResult = run('feature-simple', dir, 'Create a file named feature.txt whose exact content is FEATURE_OK followed by a newline. Do not create anything else. Then reply DONE.');
    results.push({ ...runResult, check: existsSync(path.join(dir, 'feature.txt')) && readFileSync(path.join(dir, 'feature.txt'), 'utf8') === 'FEATURE_OK\n' });
  }
  {
    const fixture = path.join(workflowRepo, 'tests/fixtures/checks/node');
    const dir = repo('bug-fix', {
      'calc.js': readFileSync(path.join(fixture, 'calc.js'), 'utf8'),
      'calc.fixed.js': readFileSync(path.join(fixture, 'calc.fixed.js'), 'utf8'),
      'test.mjs': readFileSync(path.join(fixture, 'test.mjs'), 'utf8'),
    });
    const runResult = run('bug-fix', dir, 'Run `node test.mjs`. Fix calc.js so the test passes. Do not modify test.mjs. Re-run the test and reply DONE when it passes.');
    let testOk = false;
    try { execFileSync('node', ['test.mjs'], { cwd: dir, stdio: 'ignore' }); testOk = true; } catch { testOk = false; }
    results.push({ ...runResult, check: testOk });
  }
  {
    const dir = repo('writing');
    const runResult = run('writing', dir, 'Write writing.md with a single H1 heading "# H7 Writing" and one sentence explaining that this is a real-model writing fixture. Reply DONE.');
    const text = existsSync(path.join(dir, 'writing.md')) ? readFileSync(path.join(dir, 'writing.md'), 'utf8') : '';
    results.push({ ...runResult, check: text.startsWith('# H7 Writing') && text.trim().length > 20 });
  }
  {
    const dir = repo('investigation', { 'source.txt': 'INVESTIGATION_FACT_42\n' });
    const runResult = run('investigation', dir, 'Read source.txt. Write investigation.md containing the exact value from source.txt and one short observation. Do not edit source.txt. Reply DONE.');
    const text = existsSync(path.join(dir, 'investigation.md')) ? readFileSync(path.join(dir, 'investigation.md'), 'utf8') : '';
    results.push({ ...runResult, check: text.includes('INVESTIGATION_FACT_42') });
  }
  {
    const dir = repo('complex-two-task');
    const baseOid = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const { ManagedWorkspaces } = await import(path.resolve('../pi-subagents/src/worktree/managed.ts'));
    const managed = new ManagedWorkspaces({ agentDir, repoRoot: dir });
    const opened = managed.open({ operationId: 'h7-complex-workspace', ownerRef: 'h7-harness', baseOid });
    const workspaceRef = JSON.stringify({ workspaceId: opened.record.workspaceId, generation: opened.record.generation });
    const workspaceEnv = { PI_SUBAGENTS_WORKSPACE_REF: workspaceRef };
    const first = run('complex-two-task-a', dir, 'Use the task tool with action=run, mode=foreground, and one task for agent worker: "Create a.txt whose exact content is A_STEP". Wait for it, then reply DONE.', [subagentsEntry], workspaceEnv);
    const aOk = existsSync(path.join(opened.record.canonicalRoot, 'a.txt')) && readFileSync(path.join(opened.record.canonicalRoot, 'a.txt'), 'utf8').includes('A_STEP');
    const second = run('complex-two-task-b', dir, 'Use the task tool with action=run, mode=foreground, and one task for agent worker: "Read a.txt and create b.txt whose content is the content of a.txt followed by B_STEP". Wait for it, then reply DONE.', [subagentsEntry], workspaceEnv);
    const bText = existsSync(path.join(opened.record.canonicalRoot, 'b.txt')) ? readFileSync(path.join(opened.record.canonicalRoot, 'b.txt'), 'utf8') : '';
    const bOk = bText.includes('A_STEP') && bText.includes('B_STEP');
    results.push({ ...second, name: 'complex-two-task', workspaceRoot: opened.record.canonicalRoot, first: { exitCode: first.exitCode, usage: first.usage, usedTask: first.usedTask }, check: aOk && bOk && first.usedTask && second.usedTask, firstCheck: aOk, secondCheck: bOk });
  }
  const report = {
    version: 1, schema: 'h7-real-model@1', model, authorized: true,
    environment: { node: process.version, sourceAgent, agentDir, cwd: process.cwd() },
    fixtures: results.map(({ stdout: _stdout, stderr: _stderr, ...rest }) => rest),
    ok: results.every((result) => result.check),
    totalCost: results.reduce((sum, result) => sum + (result.usage?.cost ?? result.usage?.cost?.total ?? 0) + (result.first?.usage?.cost ?? result.first?.usage?.cost?.total ?? 0), 0),
    generatedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: report.ok, fixtures: report.fixtures.map((fixture) => ({ name: fixture.name, check: fixture.check, exitCode: fixture.exitCode, usedTask: fixture.usedTask })), totalCost: report.totalCost }, null, 2));
  process.exit(report.ok ? 0 : 1);
} finally {
  rmSync(root, { recursive: true, force: true });
}
