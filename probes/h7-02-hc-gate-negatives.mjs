import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'hc-gate-negatives');
rmSync(evidence, { recursive: true, force: true });
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
const root = mkdtempSync(path.join(tmpdir(), 'h7-hc-gate-'));
const sourceNodeModules = {
  workflow: path.join(repo, 'node_modules'),
  subagents: path.resolve(repo, '../pi-subagents/node_modules'),
  gate: path.resolve(repo, '../pi-approval-gate/node_modules'),
};
const extractPackage = (name) => {
  const pkg = candidate.packages[name];
  const tarball = path.join(packagesDir, pkg.tarball);
  if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${name}`);
  const dest = path.join(root, name);
  mkdirSync(dest, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', dest]);
  const packageDir = path.join(dest, 'package');
  if (existsSync(sourceNodeModules[name])) {
    try { symlinkSync(sourceNodeModules[name], path.join(packageDir, 'node_modules')); } catch { /* best effort */ }
  }
  return packageDir;
};
const workflowDir = extractPackage('workflow');
const subagentsDir = extractPackage('subagents');
const gateDir = extractPackage('gate');
const workflowBundle = path.join(workflowDir, 'bundle/index.js');
const subagentsBundle = path.join(subagentsDir, 'bundle/index.js');
 const gateEntry = path.join(gateDir, 'index.ts');
 const driver = path.join(repo, 'probes/h2-gate-lease-driver.mjs');
const pi = '/Users/jackice/.bun/bin/pi';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const loaded = {
  workflow: { path: workflowBundle, sha256: sha256File(workflowBundle) },
  subagents: { path: subagentsBundle, sha256: sha256File(subagentsBundle) },
  gate: { path: gateEntry, sha256: sha256File(gateEntry) },
};

async function runScenario(scenario) {
  const dir = path.join(root, scenario);
  const agentDir = path.join(dir, 'agent');
  const work = path.join(dir, 'work');
  const scenarioEvidence = path.join(evidence, 'scenarios', scenario);
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(work, { recursive: true });
  mkdirSync(scenarioEvidence, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: work });
  execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: work });
  execFileSync('git', ['config', 'user.name', 'h7'], { cwd: work });
  writeFileSync(path.join(work, 'README.md'), '# fixture\n');
  execFileSync('git', ['add', '-A'], { cwd: work });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: work });
  const log = path.join(scenarioEvidence, 'events.jsonl');
  const child = spawn(pi, [
    '--agent-dir', agentDir, '--no-session', '--no-extensions',
    '-e', driver, '-e', gateEntry, '-e', workflowBundle, '-e', subagentsBundle,
    '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'h2-faux/h2-1', '--mode', 'rpc',
  ], {
    cwd: work,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      H2_LOG: log,
      H2_T0: String(Date.now()),
      H2_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js',
      H2_TOOL_MARKER: path.join(work, 'tool-bash-marker'),
      H2_SCENARIO: scenario,
      H2_STATE_FILE: path.join(dir, 'lease-state.txt'),
      PI_APPROVAL_ACTIVITY: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const events = () => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const waitFor = async (name, timeout = 15000, count = 1) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const hits = events().filter((entry) => entry.event === name);
      if (hits.length >= count) return hits[count - 1];
      await sleep(50);
    }
    throw new Error(`timeout waiting for ${name}`);
  };
  let next = 0;
  const rpc = (record, timeout = 15000) => new Promise((resolve, reject) => {
    const id = record.id ?? `h7-gate-${++next}`;
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        try {
          const parsed = JSON.parse(line);
          if (parsed?.type === 'response' && parsed.id === id) {
            child.stdout.off('data', onData);
            clearTimeout(timer);
            resolve(parsed);
            return;
          }
        } catch { /* partial line */ }
      }
    };
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error(`rpc timeout ${id}`)); }, timeout);
    child.stdout.on('data', onData);
    child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
  try {
    const granted = await waitFor('lease_granted', 15000);
    let checks;
    if (scenario === 'recover') {
      const recovered = await waitFor('recover_completed', 15000);
      checks = {
        leaseGranted: granted.grant?.granted === true,
        querySawActive: recovered.before?.busy === true && recovered.before?.leases?.some((lease) => lease.state === 'active'),
        recoverReleased: recovered.recovered?.state === 'released',
        queryAfterClean: recovered.after?.busy === false && recovered.after?.leases?.every((lease) => lease.state === 'released'),
      };
    } else if (scenario === 'stale') {
      const stale = await waitFor('stale_completed', 15000);
      checks = {
        leaseGranted: granted.grant?.granted === true,
        released: stale.released?.released === true,
        secondGranted: stale.secondGranted === true,
        oldTokenAfterReleaseRejected: stale.oldTokenAfterReleaseRejected === true,
        wrongTokenRejected: stale.wrongTokenRejected === true,
        oldRecoveredTokenRejected: stale.oldRecoveredTokenRejected === true,
        queryAfterClean: stale.after?.busy === false && stale.after?.leases?.every((lease) => lease.state === 'released'),
      };
    } else if (scenario === 'reload') {
      const reload = await rpc({ type: 'prompt', message: '/h2-reload' });
      const visible = await waitFor('reload_lease_visible', 20000);
      const shutdown = events().some((entry) => entry.event === 'session_shutdown' && entry.reason === 'reload');
      checks = {
        leaseGranted: granted.grant?.granted === true,
        reloadCommandAccepted: reload.success === true,
        reloaded: shutdown,
        leasePersisted: visible.query?.busy === true && Array.isArray(visible.query?.leases) && visible.query.leases.some((lease) => lease.state === 'active'),
      };
    } else {
      const toolMarker = path.join(work, 'tool-bash-marker');
      const marker = path.join(work, 'user-bash-marker');
      await rpc({ type: 'prompt', message: 'run tool bash under lease' });
      await waitFor('agent_settled', 10000, 1);
      const toolBlocked = existsSync(toolMarker) === false;
      const blocked = await rpc({ type: 'bash', command: `echo H7_BASH > ${marker}` });
      const blockedMarker = existsSync(marker);
      const released = await waitFor('lease_released');
      const allowed = await rpc({ type: 'bash', command: `echo H7_BASH > ${marker}` });
      await sleep(300);
      const allowedMarker = existsSync(marker);
      await rpc({ type: 'prompt', message: 'run tool bash after release' });
      await waitFor('agent_settled', 10000, 2);
      const toolAllowed = existsSync(toolMarker);
      checks = {
        leaseGranted: granted.grant?.granted === true,
        blockedWhileLeased: blockedMarker === false && blocked.data?.cancelled === true && String(blocked.data?.output ?? '').includes('quiescence lease'),
        toolBlockedWhileLeased: toolBlocked,
        toolAllowedAfterRelease: toolAllowed,
        releaseVisible: released.released?.released === true,
        allowedAfterRelease: allowedMarker === true,
        userBashSuccess: allowed.success === true,
      };
    }
    writeFileSync(path.join(scenarioEvidence, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
    return { scenario, checks, allPassed: Object.values(checks).every(Boolean), stderr: stderr.slice(-2000) };
  } finally {
    child.stdin.end();
    await new Promise((done) => { const timer = setTimeout(() => { child.kill('SIGKILL'); done(); }, 2000); child.on('close', () => { clearTimeout(timer); done(); }); });
  }
}

try {
  const results = [];
  for (const scenario of ['lease', 'recover', 'stale', 'reload']) results.push(await runScenario(scenario));
  const artifacts = [];
  const collect = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else artifacts.push({ path: path.relative(evidence, full), sha256: sha256File(full) });
    }
  };
  collect(path.join(evidence, 'scenarios'));
  artifacts.sort((left, right) => left.path.localeCompare(right.path));
  const checks = {
    lease: results.find((entry) => entry.scenario === 'lease')?.allPassed === true,
    recover: results.find((entry) => entry.scenario === 'recover')?.allPassed === true,
    reload: results.find((entry) => entry.scenario === 'reload')?.allPassed === true,
    stale: results.find((entry) => entry.scenario === 'stale')?.allPassed === true,
  };
  const report = {
    version: 1,
    schema: 'h7-hc-gate-negatives@1',
    generatedAt: new Date().toISOString(),
    binding: candidateBinding(repo, { loaded }),
    gate: { tarballSha256: candidate.packages.gate.sha256, gitHead: candidate.packages.gate.gitHead },
    scenarios: results,
    artifacts,
    checks,
    allPassed: Object.values(checks).every(Boolean),
    stderr: results.map((entry) => entry.stderr ?? '').join('\n').slice(-4000),
  };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: report.allPassed }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
