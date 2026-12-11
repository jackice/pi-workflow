import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h5/crash/combined');
const work = `/tmp/h5-02-combined-${process.pid}-${Date.now()}`;
const run = (cmd, args, cwdOrOptions = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...(typeof cwdOrOptions === 'string' ? { cwd: cwdOrOptions } : cwdOrOptions) });
const runAllow = (cmd, args, cwdOrOptions = {}) => { try { return { status: 0, stdout: run(cmd, args, cwdOrOptions), stderr: '' }; } catch (error) { return { status: error.status ?? 1, stdout: error.stdout ?? '', stderr: error.stderr ?? String(error) }; } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
rmSync(evidence, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
function pack(name, dir) {
  const out = path.join(work, name); mkdirSync(out, { recursive: true });
  const line = run('npm', ['pack', '--pack-destination', out], dir).trim().split('\n').pop();
  const extract = path.join(work, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', path.join(out, line), '-C', extract], out);
  const packageDir = path.join(extract, 'package'); symlinkSync(path.join(dir, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, tarball: path.join(out, line) };
}
run('bun', ['run', 'build'], subagents);
const sa = pack('subagents', subagents);
const wf = pack('workflow', repo);
const crashEvidence = path.join(evidence, 'h1');
const crashWork = path.join(work, 'h1');
run('node', [path.join(repo, 'probes/h1-crash-probe-v251.mjs')], { cwd: repo, env: { ...process.env, H1_CRASH_EVIDENCE: crashEvidence, H1_CRASH_WORK: crashWork, H1_CRASH_NO_RECOVER: '1' }, timeout: 120000 });
const state = JSON.parse(readFileSync(path.join(crashEvidence, 'crash-state.json'), 'utf8'));
const agentDir = state.agentDir;
await sleep(5000);
const runId = `h5-journal-${Date.now()}`;
const writer = spawn('bun', [path.join(repo, 'probes/h5-02-journal-writer.mjs'), wf.packageDir, agentDir, runId], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
let writerOut = ''; let writerErr = ''; writer.stdout.on('data', (chunk) => { writerOut += chunk; }); writer.stderr.on('data', (chunk) => { writerErr += chunk; });
await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('writer timeout')), 20000); const check = setInterval(() => { if (writerOut.includes('READY')) { clearInterval(check); clearTimeout(timer); resolve(); } }, 20); });
await sleep(120); writer.kill('SIGKILL'); await new Promise((resolve) => writer.on('close', resolve));
writeFileSync(path.join(evidence, 'journal-writer-stdout.txt'), `${writerOut}\n---STDERR---\n${writerErr}`);
const repair = path.join(sa.packageDir, 'bundle/repair-cli.js');
const dry = run('node', [repair, '--agent-dir', agentDir, '--dry-run']);
writeFileSync(path.join(evidence, 'repair-dry-run.json'), dry);
const dryJson = JSON.parse(dry); const plan = dryJson.plan;
const slot = plan.slots.find((entry) => entry.ref !== null && (entry.action === 'keep-unknown' || entry.action === 'keep-live'));
let repairApply;
if (slot !== undefined) {
  const [slotRun, slotAttempt] = slot.ref.split('/');
  const claimFile = path.join(agentDir, 'subagents/runs', slotRun, 'attempts', slotAttempt, 'launch/claim.json');
  const claim = JSON.parse(readFileSync(claimFile, 'utf8'));
  const evidenceFile = path.join(evidence, 'cleanup-evidence.json');
  writeFileSync(evidenceFile, JSON.stringify({ runId: slotRun, attemptId: slotAttempt, pid: claim.pid, start: claim.start, checkedAt: new Date().toISOString(), scope: 'combined offline recovery' }, null, 2));
  repairApply = run('node', [repair, '--agent-dir', agentDir, '--apply', '--offline-confirm', '--confirm-cleanup', slot.ref, '--evidence-file', evidenceFile]);
  writeFileSync(path.join(evidence, 'repair-apply.json'), repairApply);
}
const recoveryCli = path.join(wf.packageDir, 'src/recovery-cli.ts');
const recoverDryResult = runAllow('node', ['--experimental-strip-types', recoveryCli, '--agent-dir', agentDir, '--run', runId, '--dry-run']);
const recoverDry = recoverDryResult.stdout;
writeFileSync(path.join(evidence, 'workflow-recover-dry-run.json'), recoverDry);
const recoverApplyResult = runAllow('node', ['--experimental-strip-types', recoveryCli, '--agent-dir', agentDir, '--run', runId, '--apply', '--offline-confirm']);
const recoverApply = recoverApplyResult.stdout;
writeFileSync(path.join(evidence, 'workflow-recover-apply.json'), recoverApply);
if (recoverApplyResult.status !== 0) writeFileSync(path.join(evidence, 'workflow-recover-apply.stderr.txt'), recoverApplyResult.stderr);
const recoverTwiceResult = runAllow('node', ['--experimental-strip-types', recoveryCli, '--agent-dir', agentDir, '--run', runId, '--apply', '--offline-confirm']);
const recoverTwice = recoverTwiceResult.stdout;
writeFileSync(path.join(evidence, 'workflow-recover-second.json'), recoverTwice);
const dryResult = JSON.parse(recoverDry); const applyResult = JSON.parse(recoverApply); const second = JSON.parse(recoverTwice);
const checks = {
  parentCrashLeftState: typeof state.ref?.runId === 'string',
  journalTailRepaired: recoverApplyResult.status === 0 && applyResult.result !== undefined,
  journalRecoveryIdempotent: recoverTwiceResult.status === 0,
  repairDryRun: Array.isArray(plan.slots),
  repairApplied: slot === undefined ? false : (JSON.parse(repairApply).releasedSlots?.length ?? 0) > 0,
};
const result = { generatedAt: new Date().toISOString(), packages: { subagents: sa.tarball, workflow: wf.tarball }, runId, checks, allPassed: Object.values(checks).every(Boolean), repairPlan: plan, recoverDry: dryResult, recoverApply: applyResult, recoverSecond: second };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ checks, repairPlan: plan, recoverApply: applyResult, recoverSecond: second }, null, 2));
rmSync(work, { recursive: true, force: true });
if (!result.allPassed) process.exitCode = 1;
