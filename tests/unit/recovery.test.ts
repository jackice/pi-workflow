import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { reduce, startRun } from '../../src/core/reducer.ts';
import { Journal } from '../../src/storage/journal.ts';
import { WorkflowStore } from '../../src/storage/store.ts';
import { ControllerLock } from '../../src/storage/controller-lock.ts';
import { recoverControllerLock, recoverRun } from '../../src/integrations/recovery.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'recovery-'));
  const store = new WorkflowStore(dir);
  const run = startRun({ id: 'run-1', sessionId: 'session-1', goal: 'goal', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
  store.start(run);
  return { dir, store, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('[H5-02] half-written journal tail is truncated to the last valid record with a receipt', () => {
  const env = setup();
  try {
    const paused = env.store.apply({ type: 'PAUSE' }).run;
    const journal = env.store.journal.file;
    writeFileSync(journal, `${readFileSync(journal, 'utf8')}{"v":1,"seq":3`);
    assert.throws(() => env.store.load(), /half-written|JOURNAL_TAIL_CORRUPT/);
    const recovered = recoverRun({ runDir: env.dir, now: 123 });
    assert.equal(recovered.status, 'recovered');
    assert.equal(recovered.run?.id, 'run-1');
    assert.equal(recovered.run?.status, paused.status);
    assert.equal(recovered.receipt?.kind, 'journal-tail');
    assert.equal(recovered.receipt?.recoveredAt, 123);
    const reloaded = env.store.load();
    assert.equal(reloaded?.status, paused.status);
    const second = recoverRun({ runDir: env.dir });
    assert.equal(second.status, 'clean');
    assert.equal(existsSync(path.join(env.dir, 'recovery.json')), true);
  } finally {
    env.cleanup();
  }
});

test('[H5-02] checkpoint mismatch is rebuilt from the journal without losing the transition', () => {
  const env = setup();
  try {
    const paused = env.store.apply({ type: 'PAUSE' }).run;
    writeFileSync(env.store.journal.checkpointFile, '{"v":1,"bad":true}\n');
    assert.throws(() => env.store.load(), /checkpoint|MISMATCH/);
    const recovered = recoverRun({ runDir: env.dir });
    assert.equal(recovered.status, 'recovered');
    assert.equal(recovered.receipt?.kind, 'checkpoint');
    assert.equal(recovered.run?.status, paused.status);
    assert.equal(env.store.load()?.status, paused.status);
  } finally {
    env.cleanup();
  }
});

test('[H5-02] mid-journal corruption blocks recovery and never rewrites the file', () => {
  const env = setup();
  try {
    env.store.apply({ type: 'PAUSE' });
    const journal = env.store.journal.file;
    const before = readFileSync(journal, 'utf8');
    writeFileSync(journal, before.replace(/"hash":"[0-9a-f]+"/u, '"hash":"deadbeef"'));
    const after = readFileSync(journal, 'utf8');
    const result = recoverRun({ runDir: env.dir });
    assert.equal(result.status, 'blocked');
    assert.equal(result.receipt?.kind, 'journal-corrupt');
    assert.equal(readFileSync(journal, 'utf8'), after);
    assert.equal(result.run, undefined);
  } finally {
    env.cleanup();
  }
});

test('[H5-02] stale controller lock is removed only after the owner PID is proven dead', () => {
  const env = setup();
  try {
    const lock = new ControllerLock(env.dir);
    lock.acquire({ sessionId: 'session-1', generation: 1 });
    const alive = recoverControllerLock({ runDir: env.dir, sessionId: 'session-1', isProcessAlive: () => true });
    assert.equal(alive.status, 'blocked');
    assert.equal(lock.inspect()?.sessionId, 'session-1');
    const dead = recoverControllerLock({ runDir: env.dir, sessionId: 'session-1', isProcessAlive: () => false });
    assert.equal(dead.status, 'recovered');
    assert.equal(lock.inspect(), undefined);
    assert.equal(existsSync(path.join(env.dir, 'recovery.json')), true);
  } finally {
    env.cleanup();
  }
});

test('[H5-02] another live or dead session lock is never stolen', () => {
  const env = setup();
  try {
    const lock = new ControllerLock(env.dir);
    lock.acquire({ sessionId: 'other-session', generation: 1 });
    assert.equal(recoverControllerLock({ runDir: env.dir, sessionId: 'session-1', isProcessAlive: () => true }).status, 'blocked');
    assert.equal(recoverControllerLock({ runDir: env.dir, sessionId: 'session-1', isProcessAlive: () => false }).status, 'blocked');
    assert.equal(lock.inspect()?.sessionId, 'other-session');
  } finally {
    env.cleanup();
  }
});


test('[H6-03] rotated journal tail recovery reads all segments', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'recovery-segments-'));
  try {
    const journal = new Journal(dir, { maxBytes: 320, maxSegments: 2 });
    let run = startRun({ id: 'run-seg', sessionId: 'session-1', goal: 'goal', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
    journal.append({ kind: 'start', run });
    for (let index = 0; index < 12; index += 1) {
      run = reduce(run, { type: index % 2 === 0 ? 'PAUSE' : 'RESUME' }).run;
      journal.append({ kind: 'transition', run });
    }
    assert.equal(existsSync(journal.segmentPath(1)), true);
    writeFileSync(journal.file, `${readFileSync(journal.file, 'utf8')}{"v":1,"seq":`);
    const recovered = recoverRun({ runDir: dir });
    assert.equal(recovered.status, 'recovered');
    assert.equal(recovered.receipt?.kind, 'journal-tail');
    assert.equal(recovered.run?.id, 'run-seg');
    assert.equal(recovered.run?.status, run.status);
    assert.equal(recovered.run?.revision, run.revision);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
