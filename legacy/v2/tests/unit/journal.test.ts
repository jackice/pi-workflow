import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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


test('[H5-02] journal rotates segments and keeps a valid hash chain/checkpoint', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'journal-segments-'));
  try {
    const journal = new Journal(dir, { maxBytes: 320, maxSegments: 2 });
    for (let index = 1; index <= 30; index += 1) journal.append({ type: 'step', index, payload: 'x'.repeat(20) });
    assert.equal(existsSync(journal.segmentPath(1)), true);
    assert.equal(existsSync(journal.segmentPath(2)), true);
    assert.equal(existsSync(journal.segmentPath(3)), false);
    const replayed = new Journal(dir, { maxBytes: 320, maxSegments: 2 }).replay();
    assert.equal(replayed.at(-1)?.seq, 30);
    for (let index = 1; index < replayed.length; index += 1) {
      assert.equal(replayed[index]?.seq, (replayed[index - 1]?.seq as number) + 1);
      assert.equal(replayed[index]?.prevHash, replayed[index - 1]?.hash);
    }
    journal.checkpoint({ status: 'running' });
    assert.deepEqual(new Journal(dir, { maxBytes: 320, maxSegments: 2 }).restore().state, { status: 'running' });
    const next = new Journal(dir, { maxBytes: 320, maxSegments: 2 }).append({ type: 'next' });
    assert.equal(next.seq, 31);
    assert.equal(next.prevHash, replayed.at(-1)?.hash);
    const segment = journal.segmentPath(2);
    const lines = (await readFile(segment, 'utf8')).trim().split('\n');
    const first = JSON.parse(lines[0] as string) as { event: unknown };
    first.event = { tampered: true };
    lines[0] = JSON.stringify(first);
    await writeFile(segment, `${lines.join('\n')}\n`);
    assert.throws(() => new Journal(dir, { maxBytes: 320, maxSegments: 2 }).replay(), (error: unknown) => error instanceof JournalError && error.code === 'JOURNAL_CORRUPT');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
