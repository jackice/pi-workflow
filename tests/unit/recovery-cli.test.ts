import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startRun } from '../../src/core/reducer.ts';
import { WorkflowStore } from '../../src/storage/store.ts';
import { ControllerLock } from '../../src/storage/controller-lock.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';

const entry = path.resolve('src/recovery-cli.ts');
const nodeArgs = ['--experimental-strip-types', entry];

function setup(lockPid = 999999) {
  const root = mkdtempSync(path.join(tmpdir(), 'recovery-cli-'));
  const dir = path.join(root, 'workflows', 'v2', 'runs', 'run-1');
  mkdirSync(dir, { recursive: true });
  const store = new WorkflowStore(dir);
  const run = startRun({ id: 'run-1', sessionId: 'session-1', goal: 'goal', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
  store.start(run);
  const paused = store.apply({ type: 'PAUSE' }).run;
  const file = store.journal.file;
  writeFileSync(file, `${readFileSync(file, 'utf8')}{"v":1`);
  new ControllerLock(dir).acquire({ sessionId: 'session-1', generation: 1 });
  if (lockPid !== process.pid) {
    const lockFile = new ControllerLock(dir).file;
    const record = JSON.parse(readFileSync(lockFile, 'utf8')) as { pid: number };
    record.pid = lockPid;
    writeFileSync(lockFile, JSON.stringify(record));
  }
  return { root, dir, store, paused, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('[H5-02] workflow recovery CLI dry-run reports stale lock and corrupt journal without writes', () => {
  const env = setup();
  try {
    const before = readFileSync(env.store.journal.file, 'utf8');
    const dry = spawnSync(process.execPath, [...nodeArgs, '--agent-dir', env.root, '--run', 'run-1', '--dry-run'], { encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr);
    const parsed = JSON.parse(dry.stdout) as { mode: string; lock: { stale: boolean }; doctor: { issues: string[] } };
    assert.equal(parsed.mode, 'dry-run');
    assert.equal(parsed.lock.stale, true);
    assert.ok(parsed.doctor.issues.length > 0);
    assert.equal(readFileSync(env.store.journal.file, 'utf8'), before);
    assert.equal(existsSync(new ControllerLock(env.dir).file), true);
  } finally {
    env.cleanup();
  }
});

test('[H5-02] workflow recovery CLI apply needs offline confirmation and then recovers run + lock', () => {
  const env = setup();
  try {
    const blocked = spawnSync(process.execPath, [...nodeArgs, '--agent-dir', env.root, '--run', 'run-1', '--apply'], { encoding: 'utf8' });
    assert.equal(blocked.status, 3);
    assert.match(blocked.stderr, /OFFLINE_CONFIRM_REQUIRED/);
    const applied = spawnSync(process.execPath, [...nodeArgs, '--agent-dir', env.root, '--run', 'run-1', '--apply', '--offline-confirm'], { encoding: 'utf8' });
    assert.equal(applied.status, 0, applied.stderr);
    const result = JSON.parse(applied.stdout) as { mode: string; result: { status: string; lock: { status: string }; journal?: { status: string } } };
    assert.equal(result.mode, 'apply');
    assert.equal(result.result.status, 'recovered');
    assert.equal(result.result.lock.status, 'recovered');
    assert.equal(result.result.journal?.status, 'recovered');
    assert.equal(env.store.load()?.status, env.paused.status);
    assert.equal(existsSync(new ControllerLock(env.dir).file), false);
    assert.equal(existsSync(path.join(env.dir, 'recovery-workflow.json')), true);
    const recovery = JSON.parse(readFileSync(path.join(env.dir, 'recovery.json'), 'utf8')) as { kind: string; journalDigest: string };
    assert.equal(recovery.kind, 'workflow');
    assert.match(recovery.journalDigest, /^[0-9a-f]{64}$/u);
  } finally {
    env.cleanup();
  }
});

test('[H5-02] workflow recovery CLI refuses a live lock without touching the journal', () => {
  const env = setup(process.pid);
  try {
    const before = readFileSync(env.store.journal.file, 'utf8');
    const result = spawnSync(process.execPath, [...nodeArgs, '--agent-dir', env.root, '--run', 'run-1', '--apply', '--offline-confirm'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stdout) as { result: { status: string; reasons: string[] } };
    assert.equal(parsed.result.status, 'blocked');
    assert.ok(parsed.result.reasons.includes('LOCK_PROCESS_ALIVE'));
    assert.equal(readFileSync(env.store.journal.file, 'utf8'), before);
  } finally {
    env.cleanup();
  }
});
