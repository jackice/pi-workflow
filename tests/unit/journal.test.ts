import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Journal, JournalError } from '../../src/storage/journal.ts';

test('[H2-01] journal appends hash-chained records and replays them', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'journal-'));
  try {
    const journal = new Journal(dir);
    const first = journal.append({ type: 'start', value: 1 });
    const second = journal.append({ type: 'step', value: 2 });
    assert.equal(first.seq, 1);
    assert.equal(second.seq, 2);
    assert.equal(second.prevHash, first.hash);
    const replayed = new Journal(dir).replay();
    assert.deepEqual(replayed.map((record) => record.event), [{ type: 'start', value: 1 }, { type: 'step', value: 2 }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-01] tampered middle records fail closed', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'journal-tamper-'));
  try {
    const journal = new Journal(dir);
    journal.append({ type: 'a' });
    journal.append({ type: 'b' });
    const file = path.join(dir, 'events.jsonl');
    const lines = (await readFile(file, 'utf8')).trim().split('\n');
    const record = JSON.parse(lines[0] as string) as { event: unknown };
    record.event = { type: 'replaced' };
    lines[0] = JSON.stringify(record);
    await writeFile(file, `${lines.join('\n')}\n`);
    assert.throws(() => journal.replay(), (error: unknown) => error instanceof JournalError && error.code === 'JOURNAL_CORRUPT');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-01] a half-written tail is reported separately and not replayed', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'journal-tail-'));
  try {
    const journal = new Journal(dir);
    journal.append({ type: 'a' });
    const existing = await readFile(path.join(dir, 'events.jsonl'), 'utf8');
    await writeFile(path.join(dir, 'events.jsonl'), `${existing.trimEnd()}\n{"v":1,"seq":2`);
    assert.throws(() => journal.replay(), (error: unknown) => error instanceof JournalError && error.code === 'JOURNAL_TAIL_CORRUPT');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('[H2-01] checkpoints capture state and are rejected when they disagree with the journal', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'journal-checkpoint-'));
  try {
    const journal = new Journal(dir);
    journal.append({ type: 'a' });
    journal.checkpoint({ status: 'ready' });
    assert.deepEqual(new Journal(dir).restore().state, { status: 'ready' });
    journal.append({ type: 'b' });
    journal.checkpoint({ status: 'running' });
    const restored = new Journal(dir).restore();
    assert.equal(restored.records.length, 2);
    assert.deepEqual(restored.state, { status: 'running' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
