import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadReleaseManifest, validateRelease, type ReleaseManifest } from '../../src/release/validate.ts';

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'release-validate-'));
  const docs = path.join(root, 'docs');
  mkdirSync(docs, { recursive: true });
  writeFileSync(path.join(docs, 'preflight.json'), '{"ok":true}\n');
  const sha = createHash('sha256').update('{"ok":true}\n').digest('hex');
  const manifest: ReleaseManifest = {
    version: 1, environment: { pi: '1.8.0' },
    items: [
      { id: 'H7-01', phase: 'preflight', requiredAt: 'H7-01', status: 'PASS', evidence: [{ path: 'preflight.json', sha256: sha }] },
      { id: 'H7-02', phase: 'candidate', requiredAt: 'H7-02', status: 'NOT_RUN', reason: 'model_authorization_required' },
      { id: 'H7-03', phase: 'candidate', requiredAt: 'H7-03', status: 'NOT_RUN' },
      { id: 'H7-04', phase: 'production', requiredAt: 'H7-04', status: 'NOT_RUN' },
    ],
  };
  return { docs, manifest, sha, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('[H7-01] preflight validates only H7-01 and reports later phases', () => {
  const env = setup();
  try {
    const result = validateRelease({ manifest: env.manifest, docsRoot: env.docs, phase: 'preflight' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.included, ['H7-01:PASS']);
    assert.deepEqual([...result.excluded].sort(), ['H7-02:NOT_RUN', 'H7-03:NOT_RUN', 'H7-04:NOT_RUN']);
  } finally { env.cleanup(); }
});

test('[H7-01] candidate/production fail on NOT_RUN (no fake PASS)', () => {
  const env = setup();
  try {
    const candidate = validateRelease({ manifest: env.manifest, docsRoot: env.docs, phase: 'candidate' });
    assert.equal(candidate.ok, false);
    assert.ok(candidate.blockers.some((item) => item.startsWith('H7-02:NOT_RUN')));
    const production = validateRelease({ manifest: env.manifest, docsRoot: env.docs, phase: 'production' });
    assert.ok(production.blockers.some((item) => item.startsWith('H7-04:NOT_RUN')));
  } finally { env.cleanup(); }
});

test('[H7-01] PASS requires evidence and matching hash; unsafe paths rejected', () => {
  const env = setup();
  try {
    const missing = { ...env.manifest, items: [{ id: 'H7-01', phase: 'preflight' as const, requiredAt: 'H7-01', status: 'PASS' as const }] };
    assert.ok(validateRelease({ manifest: missing, docsRoot: env.docs, phase: 'preflight' }).blockers.includes('H7-01:EVIDENCE_MISSING'));
    const badHash = { ...env.manifest, items: [{ id: 'H7-01', phase: 'preflight' as const, requiredAt: 'H7-01', status: 'PASS' as const, evidence: [{ path: 'preflight.json', sha256: '0'.repeat(64) }] }] };
    assert.ok(validateRelease({ manifest: badHash, docsRoot: env.docs, phase: 'preflight' }).blockers[0]?.includes('HASH_MISMATCH'));
    assert.throws(() => loadReleaseManifest('/missing'), undefined);
  } finally { env.cleanup(); }
});

test('[H7-05] candidate requires environment identity', () => {
  const env = setup();
  try {
    const result = validateRelease({ manifest: env.manifest, docsRoot: env.docs, phase: 'candidate' });
    assert.ok(result.blockers.includes('ENVIRONMENT_WORKFLOW_HEAD_INVALID'));
    assert.ok(result.blockers.includes('ENVIRONMENT_SUBAGENTS_HEAD_INVALID'));
  } finally { env.cleanup(); }
});

test('[H7-05] failing evidence cannot satisfy PASS', () => {
  const env = setup();
  try {
    writeFileSync(path.join(env.docs, 'failed.json'), '{"allPassed":false}\n');
    const sha = createHash('sha256').update('{"allPassed":false}\n').digest('hex');
    const manifest: ReleaseManifest = { ...env.manifest, items: [{ id: 'H7-01', phase: 'preflight', requiredAt: 'H7-01', status: 'PASS', evidence: [{ path: 'failed.json', sha256: sha }] }] };
    const result = validateRelease({ manifest, docsRoot: env.docs, phase: 'preflight' });
    assert.ok(result.blockers.includes('H7-01:EVIDENCE_FAILED:failed.json'));
  } finally { env.cleanup(); }
});

test('[H7-06] enforced evidence must be a bound positive JSON object', () => {
  const env = setup();
  try {
    const head = 'a'.repeat(40);
    const subagentsHead = 'b'.repeat(40);
    const bundle = 'c'.repeat(64);
    const subagentsBundle = 'd'.repeat(64);
    const packages = {
      workflow: { gitHead: head, sha256: '1'.repeat(64) },
      subagents: { gitHead: subagentsHead, sha256: '2'.repeat(64) },
      gate: { gitHead: 'e'.repeat(40), sha256: '3'.repeat(64) },
      todo: { gitHead: 'f'.repeat(40), sha256: '4'.repeat(64) },
    };
    mkdirSync(path.join(env.docs, '2026-12-11-h7/candidate'), { recursive: true });
    writeFileSync(path.join(env.docs, '2026-12-11-h7/candidate/result.json'), `${JSON.stringify({ packages })}\n`);
    writeFileSync(path.join(env.docs, 'notes.txt'), 'notes\n');
    writeFileSync(path.join(env.docs, 'array.json'), '[]\n');
    const sha = (file: string) => createHash('sha256').update(readFileSync(path.join(env.docs, file))).digest('hex');
    const base: ReleaseManifest = {
      version: 1,
      environment: { pi: '1.8.0', workflowHead: head, subagentsHead, bundles: { workflow: bundle, subagents: subagentsBundle, gate: '5'.repeat(64) }, candidate: packages },
      items: [
        { id: 'H7-01', phase: 'preflight', requiredAt: 'H7-01', status: 'PASS', evidence: [{ path: 'preflight.json', sha256: env.sha }] },
        { id: 'H7-02', phase: 'candidate', requiredAt: 'H7-02', status: 'PASS', evidence: [{ path: 'notes.txt', sha256: sha('notes.txt') }, { path: 'array.json', sha256: sha('array.json') }] },
        { id: 'H7-03', phase: 'candidate', requiredAt: 'H7-03', status: 'NOT_RUN' },
        { id: 'H7-04', phase: 'production', requiredAt: 'H7-04', status: 'NOT_RUN' },
      ],
    };
    const result = validateRelease({ manifest: base, docsRoot: env.docs, phase: 'candidate' });
    assert.ok(result.blockers.includes('H7-02:EVIDENCE_NOT_JSON:notes.txt'));
    assert.ok(result.blockers.includes('H7-02:EVIDENCE_NOT_OBJECT:array.json'));
  } finally { env.cleanup(); }
});

test('[H7-01] missing required phase IDs fail closed', () => {
  const env = setup();
  try {
    const withoutCandidate = { ...env.manifest, items: env.manifest.items.filter((item) => item.id !== 'H7-03') };
    const candidate = validateRelease({ manifest: withoutCandidate, docsRoot: env.docs, phase: 'candidate' });
    assert.equal(candidate.ok, false);
    assert.ok(candidate.blockers.includes('H7-03:MISSING'));
    const withoutProduction = { ...env.manifest, items: env.manifest.items.filter((item) => item.id !== 'H7-04') };
    const production = validateRelease({ manifest: withoutProduction, docsRoot: env.docs, phase: 'production' });
    assert.equal(production.ok, false);
    assert.ok(production.blockers.includes('H7-04:MISSING'));
    const duplicate = { ...env.manifest, items: [...env.manifest.items, env.manifest.items[0]!] };
    assert.ok(validateRelease({ manifest: duplicate, docsRoot: env.docs, phase: 'preflight' }).blockers.includes('H7-01:DUPLICATE'));
  } finally { env.cleanup(); }
});
