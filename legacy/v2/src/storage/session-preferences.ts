import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, ensurePrivateDir } from './atomic.ts';

export interface SessionPreferences {
  readonly version: 1;
  readonly sessionId: string;
  readonly enabled: boolean;
  readonly selection: { readonly kind: 'auto' } | { readonly kind: 'pinned'; readonly workflowId: string };
  readonly executionConstraint: 'default' | 'plan';
}

export class SessionPreferenceError extends Error {
  readonly code = 'SESSION_PREFERENCE_INVALID';
  constructor(message: string) { super(message); this.name = 'SessionPreferenceError'; }
}

function fileFor(agentDir: string, sessionId: string): string {
  const key = createHash('sha256').update(sessionId).digest('hex').slice(0, 32);
  return path.join(agentDir, 'workflows', 'v2', 'sessions', `${key}.json`);
}

export class SessionPreferenceStore {
  readonly file: string;
  private readonly sessionId: string;

  constructor(agentDir: string, sessionId: string) {
    if (sessionId.trim().length === 0) throw new SessionPreferenceError('sessionId is required');
    this.sessionId = sessionId;
    this.file = fileFor(agentDir, sessionId);
  }

  load(): SessionPreferences {
    if (!existsSync(this.file)) return { version: 1, sessionId: this.sessionId, enabled: true, selection: { kind: 'auto' }, executionConstraint: 'default' };
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(this.file, 'utf8')); }
    catch { throw new SessionPreferenceError('session preference is not valid JSON'); }
    const record = parsed as Partial<SessionPreferences>;
    if (record.version !== 1 || record.sessionId !== this.sessionId || typeof record.enabled !== 'boolean'
      || (record.selection?.kind !== 'auto' && record.selection?.kind !== 'pinned')
      || (record.selection?.kind === 'pinned' && typeof record.selection.workflowId !== 'string')
      || (record.executionConstraint !== 'default' && record.executionConstraint !== 'plan')) {
      throw new SessionPreferenceError('session preference shape is invalid');
    }
    return record as SessionPreferences;
  }

  save(preferences: SessionPreferences): void {
    if (preferences.version !== 1 || preferences.sessionId !== this.sessionId) throw new SessionPreferenceError('session preference identity mismatch');
    ensurePrivateDir(path.dirname(this.file));
    atomicWriteFile(this.file, `${JSON.stringify(preferences, null, 2)}\n`);
  }
}
