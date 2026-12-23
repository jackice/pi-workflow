import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ControllerLock, LockError } from '../../src/storage/controller-lock.ts';

test('[H2-01] controller lock is exclusive and exact-token release', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lock-'));
  try {
    const lock = new ControllerLock(dir);
    const first = lock.acquire({ sessionId: 's1', generation: 1 });
    assert.equal(lock.inspect()?.sessionId, 's1');
    assert.throws(() => lock.acquire({ sessionId: 's2', generation: 2 }), (error: unknown) => error instanceof LockError && error.code === 'LOCK_HELD');
    assert.equal(lock.release('wrong-token'), false);
    assert.equal(lock.release(first.token), true);
    const second = lock.acquire({ sessionId: 's2', generation: 2 });
    assert.equal(second.sessionId, 's2');
    assert.equal(lock.release(first.token), false, 'old token must not release a new controller');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
