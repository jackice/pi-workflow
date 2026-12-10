// H2-02 packed Gate user_bash lease probe.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const workflow = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidenceRoot = process.env.H2_EVIDENCE ?? path.join(workflow, 'docs/acceptance/2026-12-10-h2/gate-lease');
const scenario = process.env.H2_SCENARIO ?? 'lease';
const root = path.join('/tmp', `h2-gate-lease-${process.pid}-${Date.now()}`);
const agentDir = path.join(root, 'agent');
const work = path.join(root, 'work');
const log = path.join(evidenceRoot, 'events.jsonl');
rmSync(evidenceRoot, { recursive: true, force: true });
rmSync(root, { recursive: true, force: true });
mkdirSync(evidenceRoot, { recursive: true });
mkdirSync(agentDir, { recursive: true });
mkdirSync(work, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
const packDir = path.join(root, 'gate-pack');
mkdirSync(packDir, { recursive: true });
const nameLine = execFileSync('npm', ['pack', '--pack-destination', packDir], { cwd: gateRepo, encoding: 'utf8' }).trim().split('\n').pop();
const tarball = path.join(packDir, nameLine);
const tarballSha256 = createHash('sha256').update(readFileSync(tarball)).digest('hex');
const extract = path.join(root, 'gate-extract');
mkdirSync(extract, { recursive: true });
execFileSync('tar', ['-xzf', tarball, '-C', extract], { encoding: 'utf8' });
const gate = path.join(extract, 'package');
symlinkSync(path.join(gateRepo, 'node_modules'), path.join(gate, 'node_modules'), 'dir');
const pi = '/Users/jackice/.bun/bin/pi';
const child = spawn(pi, [
  '--agent-dir', agentDir, '--no-session', '--no-extensions',
  '-e', path.join(workflow, 'probes/h2-gate-lease-driver.mjs'),
  '-e', path.join(gate, 'index.ts'),
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'h2-faux/h2-1',
  '--mode', 'rpc',
], {
  cwd: work,
  env: { ...process.env, H2_LOG: log, H2_T0: String(Date.now()), H2_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H2_TOOL_MARKER: path.join(work, 'tool-bash-marker'), H2_SCENARIO: scenario, H2_STATE_FILE: path.join(root, 'lease-state.txt'), PI_APPROVAL_ACTIVITY: '1' },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => { stdout += chunk; });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const events = () => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
async function waitFor(name, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const hit = events().find((entry) => entry.event === name);
    if (hit !== undefined) return hit;
    await sleep(50);
  }
  throw new Error(`timeout waiting for ${name}`);
}
async function waitForCount(name, count, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const hits = events().filter((entry) => entry.event === name);
    if (hits.length >= count) return hits[count - 1];
    await sleep(50);
  }
  throw new Error(`timeout waiting for ${name} #${count}`);
}
let next = 0;
function rpc(record, timeout = 15000) {
  const id = record.id ?? `h2-${++next}`;
  return new Promise((resolve, reject) => {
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
}
let result;
try {
  const granted = await waitFor('lease_granted', 15000);
  let checks;
  let blocked;
  let allowed;
  if (scenario === 'recover') {
    const recovered = await waitFor('recover_completed', 15000);
    checks = {
      leaseGranted: granted.grant?.granted === true,
      querySawActive: recovered.before?.busy === true && recovered.before?.leases?.some((lease) => lease.state === 'active'),
      recoverReleased: recovered.recovered?.state === 'released',
      queryAfterClean: recovered.after?.busy === false && recovered.after?.leases?.every((lease) => lease.state === 'released'),
    };
  } else if (scenario === 'reload') {
    const reload = await rpc({ type: 'prompt', message: '/h2-reload' });
    const visible = await waitFor('reload_lease_visible', 20000);
    const shutdown = (await import('node:fs')).readFileSync(log, 'utf8').includes('"reason":"reload"');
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
    await waitForCount('agent_settled', 1, 10000);
    const toolBlocked = existsSync(toolMarker) === false;
    blocked = await rpc({ type: 'bash', command: `echo H2_BASH > ${marker}` });
    const blockedMarker = existsSync(marker);
    const released = await waitFor('lease_released');
    allowed = await rpc({ type: 'bash', command: `echo H2_BASH > ${marker}` });
    await sleep(300);
    const allowedMarker = existsSync(marker);
    await rpc({ type: 'prompt', message: 'run tool bash after release' });
    await waitForCount('agent_settled', 2, 10000);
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
  result = {
    generatedAt: new Date().toISOString(),
    scenario,
    gate: { source: gateRepo, tarballSha256 },
    checks,
    allPassed: Object.values(checks).every(Boolean),
    ...(blocked === undefined ? {} : { blocked }),
    ...(allowed === undefined ? {} : { allowed }),
    evidence: { log, stdout: path.join(evidenceRoot, 'stdout.txt') },
  };
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}\n---ERROR---\n${String(error)}`);
  throw error;
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  rmSync(root, { recursive: true, force: true });
}
