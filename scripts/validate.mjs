import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}
const phase = arg('--phase', 'preflight');
const manifestPath = path.resolve(arg('--manifest', path.join('docs', 'acceptance', '2026-12-24-r5', 'manifest.json')));
const requiredByPhase = {
  preflight: ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14', 'T15', 'T16'],
  candidate: ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14', 'T15', 'T16', 'T17', 'T18', 'T19', 'T20'],
  production: ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T14', 'T15', 'T16', 'T17', 'T18', 'T19', 'T20'],
};
const blockers = [];
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
if (!requiredByPhase[phase]) {
  console.error(JSON.stringify({ ok: false, phase, blockers: [`unknown phase: ${phase}`] }, null, 2));
  process.exit(2);
}
if (!existsSync(manifestPath)) {
  console.error(JSON.stringify({ ok: false, phase, blockers: [`manifest missing: ${manifestPath}`] }, null, 2));
  process.exit(2);
}
let manifest;
try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
catch (error) { console.error(JSON.stringify({ ok: false, phase, blockers: [`manifest invalid JSON: ${error.message}`] }, null, 2)); process.exit(2); }
if (manifest.phase !== phase) blockers.push(`manifest phase ${String(manifest.phase)} !== requested ${phase}`);
const evidence = Array.isArray(manifest.evidence) ? manifest.evidence : [];
const ids = new Set(evidence.map((entry) => entry.id));
for (const id of requiredByPhase[phase]) if (!ids.has(id)) blockers.push(`missing required evidence id ${id}`);
for (const entry of evidence) {
  if (typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') { blockers.push(`evidence entry malformed: ${JSON.stringify(entry)}`); continue; }
  if (entry.result !== undefined && entry.result !== 'PASS') blockers.push(`${entry.id ?? entry.path} is ${String(entry.result)}`);
  const full = path.resolve(path.dirname(manifestPath), entry.path);
  if (!existsSync(full)) { blockers.push(`${entry.id ?? entry.path} artifact missing: ${entry.path}`); continue; }
  const actual = sha256(full);
  if (actual !== entry.sha256) blockers.push(`${entry.id ?? entry.path} hash mismatch: ${actual}`);
}
if (phase === 'preflight') {
  if (manifest.phase !== undefined && manifest.phase !== 'preflight' && manifest.phase !== 'r5') blockers.push(`preflight manifest phase invalid: ${String(manifest.phase)}`);
  if (manifest.production !== undefined && manifest.production.authorized === true) blockers.push('preflight must not claim production authorization');
  if (manifest.source && typeof manifest.source.commit !== 'string') blockers.push('preflight manifest source.commit missing');
  if (!Array.isArray(manifest.source?.dependencies)) blockers.push('preflight manifest source.dependencies missing');
  if (manifest.source?.dependencies?.some((dep) => dep.hash === undefined)) blockers.push('preflight dependency hash missing');
}
if (phase === 'candidate') {
  const review = manifest.independentReview;
  if (!review || review.verdict !== 'READY' || review.p0 !== 0 || review.p1 !== 0) blockers.push('candidate requires independent READY review with P0/P1=0');
  const auth = manifest.realModelAuthorization;
  if (!auth || auth.authorized !== true || auth.by === undefined) blockers.push('candidate requires real model authorization evidence');
  if (manifest.production !== undefined) blockers.push('candidate must not depend on production evidence');
}
if (phase === 'production') {
  const auth = manifest.production;
  if (!auth || auth.authorized !== true || auth.installedPackageSha256 === undefined) blockers.push('production requires explicit authorization and installed package hash');
  const candidate = manifest.candidate;
  if (!candidate || candidate.ok !== true) blockers.push('production requires candidate ok=true');
}
const report = { version: 1, phase, manifest: manifestPath, ok: blockers.length === 0, blockers, evidenceChecked: evidence.length, validatedAt: new Date().toISOString() };
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exit(1);
