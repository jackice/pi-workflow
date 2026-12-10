import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SessionPreferenceError, SessionPreferenceStore } from '../../src/storage/session-preferences.ts';

test('[H2-06] session preferences persist pin and plan independently of run state', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'session-pref-'));
  try {
    const store = new SessionPreferenceStore(dir, 'session-1');
    assert.deepEqual(store.load(), { version: 1, sessionId: 'session-1', enabled: true, selection: { kind: 'auto' }, executionConstraint: 'default' });
    store.save({ version: 1, sessionId: 'session-1', enabled: true, selection: { kind: 'pinned', workflowId: 'bug-fix' }, executionConstraint: 'plan' });
    assert.deepEqual(new SessionPreferenceStore(dir, 'session-1').load().selection, { kind: 'pinned', workflowId: 'bug-fix' });
    assert.equal(new SessionPreferenceStore(dir, 'session-2').load().selection.kind, 'auto');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[H2-06] corrupt session preferences fail closed', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'session-pref-bad-'));
  try {
    const store = new SessionPreferenceStore(dir, 'session-1');
    store.save({ version: 1, sessionId: 'session-1', enabled: true, selection: { kind: 'auto' }, executionConstraint: 'default' });
    const bad = new SessionPreferenceStore(dir, 'session-1');
    bad.save({ version: 1, sessionId: 'session-1', enabled: true, selection: { kind: 'pinned', workflowId: '' }, executionConstraint: 'default' });
    // Empty pinned id is rejected by shape validation at read time only when malformed; replace with invalid kind.
    writeFileSync(store.file, '{"version":1,"sessionId":"session-1","enabled":true,"selection":{"kind":"bad"},"executionConstraint":"default"}\n');
    assert.throws(() => new SessionPreferenceStore(dir, 'session-1').load(), (error: unknown) => error instanceof SessionPreferenceError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
