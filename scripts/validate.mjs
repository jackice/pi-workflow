import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}
const phase = arg('--phase', 'preflight');
const manifestPath = path.resolve(arg('--manifest', path.join('docs', 'acceptance', '2026-12-24-r6', 'preflight.json')));
const baseIds = [
  ...Array.from({ length: 16 }, (_, index) => `T${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 19 }, (_, index) => `Q${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 10 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`),
];
const candidateIds = [...baseIds, 'T17', 'T18', 'T19', 'T20', 'Q20'];
const requiredByPhase = {
  preflight: baseIds,
  candidate: candidateIds,
  production: candidateIds,
};
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sha256Text = (value) => createHash('sha256').update(value).digest('hex');
const isHex = (value, length = 64) => typeof value === 'string' && new RegExp(`^[0-9a-f]{${length}}$`, 'u').test(value);

function hasSkippedMarker(value) {
  if (Array.isArray(value)) return value.some(hasSkippedMarker);
  if (value !== null && typeof value === 'object') {
    if (value.ran === false && (typeof value.requested !== 'number' || value.requested > 0)) return true;
    if (value.skipped === true) return true;
    return Object.values(value).some(hasSkippedMarker);
  }
  return false;
}

const FAILED_MARKERS = new Set(['FAIL', 'FAILED', 'ERROR', 'BLOCKED', 'NOT_RUN', 'CANCELLED']);
function containsFalse(value, depth = 0) {
  if (depth > 8) return false;
  if (value === false) return true;
  if (Array.isArray(value)) return value.some((entry) => containsFalse(entry, depth + 1));
  if (value !== null && typeof value === 'object') return Object.values(value).some((entry) => containsFalse(entry, depth + 1));
  return false;
}

function hasFailedResult(value, depth = 0) {
  if (depth > 6) return false;
  if (Array.isArray(value)) {
    return value.some((entry) => {
      if (entry === false) return true;
      if (typeof entry === 'string' && FAILED_MARKERS.has(entry.trim().toUpperCase())) return true;
      return hasFailedResult(entry, depth + 1);
    });
  }
  if (value === null || typeof value !== 'object') return false;
  if (value.ok === false || value.passed === false || value.allPassed === false) return true;
  if (typeof value.verdict === 'string' && value.verdict.trim().toUpperCase() === 'FAIL') return true;
  if (value.expectedOk === false && value.passed === true) return false;
  const result = typeof value.result === 'string' ? value.result.trim().toUpperCase() : '';
  if (FAILED_MARKERS.has(result)) return true;
  const status = typeof value.status === 'string' ? value.status.trim().toUpperCase() : '';
  if (['FAIL', 'FAILED', 'ERROR', 'BLOCKED'].includes(status)) return true;
  if (Array.isArray(value.blockers) && value.blockers.length > 0) return true;
  for (const key of ['checks', 'cases', 'results']) {
    const container = value[key];
    if (Array.isArray(container)) {
      if (container.some((entry) => entry === false || (typeof entry === 'string' && FAILED_MARKERS.has(entry.trim().toUpperCase())) || hasFailedResult(entry, depth + 1) || containsFalse(entry))) return true;
    } else if (container !== null && typeof container === 'object') {
      if (hasFailedResult(container, depth + 1)) return true;
      if (Object.values(container).some((entry) => entry === false || (typeof entry === 'string' && FAILED_MARKERS.has(entry.trim().toUpperCase())) || containsFalse(entry))) return true;
    }
  }
  return false;
}

function verifyHashedFile(baseDir, ref) {
  if (ref === null || typeof ref !== 'object') return 'missing file reference';
  if (typeof ref.path !== 'string' || typeof ref.sha256 !== 'string') return 'malformed file reference';
  const full = path.resolve(baseDir, ref.path);
  if (!existsSync(full)) return `artifact missing: ${ref.path}`;
  const actual = sha256(full);
  if (actual !== ref.sha256) return `hash mismatch for ${ref.path}: ${actual}`;
  return undefined;
}

function validateCommon(manifest, manifestPath, requestedPhase, blockers) {
  if (manifest.phase !== requestedPhase) blockers.push(`manifest phase ${String(manifest.phase)} !== requested ${requestedPhase}`);
  const source = manifest.source;
  if (source === null || typeof source !== 'object') blockers.push('source is missing');
  else {
    if (!/^[0-9a-f]{40}$/u.test(String(source.commit ?? ''))) blockers.push('source.commit must be a 40-hex commit');
    if (!Array.isArray(source.dependencies) || source.dependencies.length === 0) blockers.push('source.dependencies missing');
    else for (const dependency of source.dependencies) {
      if (typeof dependency?.name !== 'string' || dependency.name.length === 0) blockers.push('source.dependencies entry missing name');
      if (!/^[0-9a-f]{40}$/u.test(String(dependency?.commit ?? ''))) blockers.push(`dependency ${String(dependency?.name)} commit invalid`);
      if (!isHex(dependency?.hash)) blockers.push(`dependency ${String(dependency?.name)} hash invalid`);
    }
  }
  const environment = manifest.environment;
  if (environment === null || typeof environment !== 'object') blockers.push('environment is missing');
  else {
    if (!isHex(environment.configDigest)) blockers.push('environment.configDigest invalid');
    if (!Array.isArray(environment.agentBindings) || environment.agentBindings.length === 0) blockers.push('environment.agentBindings missing');
    else for (const binding of environment.agentBindings) {
      if (typeof binding?.agentId !== 'string' || binding.agentId.length === 0 || !isHex(binding?.agentDigest)) blockers.push('environment.agentBindings malformed entry');
    }
    if (!Array.isArray(environment.workflows) || environment.workflows.length !== 7) blockers.push('environment.workflows must freeze 7 definitions');
    else {
      for (const workflow of environment.workflows) if (typeof workflow?.name !== 'string' || !isHex(workflow?.sha256)) blockers.push('environment.workflows malformed entry');
      const sorted = [...environment.workflows].sort((left, right) => String(left?.name).localeCompare(String(right?.name)));
      const recomputed = sha256Text(sorted.map((workflow) => `${workflow.name}:${workflow.sha256}`).join('\n'));
      if (isHex(environment.configDigest) && recomputed !== environment.configDigest) blockers.push(`environment.configDigest mismatch: ${environment.configDigest}`);
    }
  }
  const pack = manifest.pack;
  if (pack === null || typeof pack !== 'object') blockers.push('pack is missing');
  else {
    for (const key of ['bundle', 'tarball']) {
      const result = verifyHashedFile(path.dirname(manifestPath), pack[key]);
      if (result !== undefined) blockers.push(`pack.${key}: ${result}`);
    }
    if (!isHex(pack.packageJsonSha256)) blockers.push('pack.packageJsonSha256 invalid');
  }
  const evidence = Array.isArray(manifest.evidence) ? manifest.evidence : [];
  if (!Array.isArray(manifest.evidence)) blockers.push('evidence must be an array');
  for (const id of requiredByPhase[requestedPhase]) if (!evidence.some((entry) => entry.id === id)) blockers.push(`missing required evidence id ${id}`);
  for (const entry of evidence) {
    if (typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') { blockers.push(`evidence entry malformed: ${JSON.stringify(entry)}`); continue; }
    const countedAsPass = entry.result === undefined || entry.result === 'PASS';
    if (entry.result !== undefined && entry.result !== 'PASS') blockers.push(`${entry.id ?? entry.path} is ${String(entry.result)}`);
    if (countedAsPass && (entry.deferral !== undefined || entry.deferred === true)) blockers.push(`${entry.id ?? entry.path} deferred evidence cannot count as PASS`);
    const full = path.resolve(path.dirname(manifestPath), entry.path);
    if (!existsSync(full)) { blockers.push(`${entry.id ?? entry.path} artifact missing: ${entry.path}`); continue; }
    const actual = sha256(full);
    if (actual !== entry.sha256) blockers.push(`${entry.id ?? entry.path} hash mismatch: ${actual}`);
    if (countedAsPass) {
      try {
        const raw = readFileSync(full, 'utf8');
        const trimmed = raw.trimStart();
        if (entry.path.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
          const parsed = JSON.parse(raw);
          if (parsed?.ran === false || parsed?.skipped === true || hasSkippedMarker(parsed)) blockers.push(`${entry.id ?? entry.path} skipped evidence cannot count as PASS`);
          else if (hasFailedResult(parsed)) blockers.push(`${entry.id ?? entry.path} failed evidence cannot count as PASS`);
        }
      } catch { /* non-evidence content is validated by phase-specific rules */ }
    }
  }
  const t18 = evidence.find((entry) => entry.id === 'T18');
  if (t18 !== undefined) {
    try {
      const report = JSON.parse(readFileSync(path.resolve(path.dirname(manifestPath), t18.path), 'utf8'));
      if (Array.isArray(report.roleBindings)) {
        const expected = report.roleBindings.filter((entry) => entry?.present !== false).map((entry) => `${entry.agentId}:${entry.agentDigest}`).sort();
        const actual = (manifest.environment?.agentBindings ?? []).map((entry) => `${entry.agentId}:${entry.agentDigest}`).sort();
        if (JSON.stringify(expected) !== JSON.stringify(actual)) blockers.push('environment.agentBindings mismatch with T18 roleBindings');
      }
      if (report.package?.configDigest !== undefined && report.package.configDigest !== manifest.environment?.configDigest) blockers.push('environment.configDigest mismatch with T18 package.configDigest');
      const t18Workflows = Array.isArray(report.package?.installedFiles) ? report.package.installedFiles.filter((file) => String(file?.path ?? '').startsWith('workflows/')) : [];
      if (t18Workflows.length > 0) {
        const expected = t18Workflows.map((file) => `${String(file.path).slice('workflows/'.length)}:${file.installedSha256}`).sort();
        const actual = (manifest.environment?.workflows ?? []).map((workflow) => `${workflow.name}:${workflow.sha256}`).sort();
        if (JSON.stringify(expected) !== JSON.stringify(actual)) blockers.push('environment.workflows mismatch with T18 installed workflow hashes');
      }
    } catch { blockers.push('T18 roleBindings unreadable'); }
  }
  return evidence;
}

function validatePhase(manifest, manifestPath, requestedPhase, blockers, depth) {
  if (depth > 3) { blockers.push('validation recursion depth exceeded'); return; }
  const evidence = validateCommon(manifest, manifestPath, requestedPhase, blockers);
  if (requestedPhase === 'preflight') {
    if (manifest.production !== undefined) blockers.push('preflight must not contain production evidence');
    if (manifest.candidate !== undefined || manifest.aggregate !== undefined || manifest.self !== undefined) blockers.push('preflight must not contain aggregate/candidate self evidence');
    if (manifest.independentReview !== undefined) blockers.push('preflight must not claim independent review');
    if (manifest.realModelAuthorization?.authorized === true) blockers.push('preflight must not claim real model authorization');
  }
  if (requestedPhase === 'candidate') {
    if (manifest.production !== undefined) blockers.push('candidate must not depend on production evidence');
    if (manifest.candidate !== undefined || manifest.aggregate !== undefined || manifest.self !== undefined) blockers.push('candidate must not depend on its own aggregate');
    if (manifest.preflight === null || typeof manifest.preflight !== 'object') blockers.push('candidate requires preflight manifest reference');
    else {
      const preflightRef = manifest.preflight;
      const preflightFull = path.resolve(path.dirname(manifestPath), String(preflightRef.manifest ?? ''));
      if (typeof preflightRef.manifest !== 'string' || !existsSync(preflightFull)) blockers.push('candidate preflight manifest missing');
      else {
        if (sha256(preflightFull) !== preflightRef.sha256) blockers.push('candidate preflight manifest hash mismatch');
        try {
          const preflightManifest = JSON.parse(readFileSync(preflightFull, 'utf8'));
          validatePhase(preflightManifest, preflightFull, 'preflight', blockers, depth + 1);
        } catch (error) { blockers.push(`candidate preflight manifest invalid: ${error.message}`); }
      }
    }
    if (evidence.some((entry) => typeof entry.path === 'string' && (entry.path === path.basename(manifestPath) || entry.path.includes('h7-04') || entry.path.includes('2026-12-21-h7-04')))) blockers.push('candidate evidence must not reference self aggregate or H7-04 production evidence');
    const review = manifest.independentReview;
    if (review === null || typeof review !== 'object' || review.verdict !== 'READY' || review.p0 !== 0 || review.p1 !== 0) blockers.push('candidate requires independent READY review with P0/P1=0');
    else {
      if (typeof review.reviewer !== 'string' || review.reviewer.length === 0) blockers.push('candidate independentReview.reviewer missing');
      const artifactResult = verifyHashedFile(path.dirname(manifestPath), review.reviewArtifact);
      if (artifactResult !== undefined) blockers.push(`candidate independentReview.reviewArtifact: ${artifactResult}`);
      else if (review.reviewArtifact !== undefined) {
        try {
          const artifact = JSON.parse(readFileSync(path.resolve(path.dirname(manifestPath), review.reviewArtifact.path), 'utf8'));
          if (artifact.verdict !== 'READY' || artifact.p0 !== 0 || artifact.p1 !== 0) blockers.push('independentReview artifact content is not READY with P0/P1=0');
        } catch { blockers.push('independentReview artifact is not valid JSON'); }
      }
      const t20 = evidence.find((entry) => entry.id === 'T20');
      if (t20 === undefined) blockers.push('candidate missing T20 independent review evidence');
      else if (review.reviewArtifact !== undefined && path.resolve(path.dirname(manifestPath), t20.path) !== path.resolve(path.dirname(manifestPath), review.reviewArtifact.path)) blockers.push('T20 evidence must be the independent review artifact');
    }
    const auth = manifest.realModelAuthorization;
    if (auth === null || typeof auth !== 'object' || auth.authorized !== true || typeof auth.by !== 'string' || auth.by.length === 0) blockers.push('candidate requires real model authorization evidence');
    else if (!Array.isArray(auth.models) || auth.models.length === 0) blockers.push('candidate realModelAuthorization.models missing');
    const t19 = evidence.find((entry) => entry.id === 'T19');
    if (t19 !== undefined) {
      try {
        const full = path.resolve(path.dirname(manifestPath), t19.path);
        const report = JSON.parse(readFileSync(full, 'utf8'));
        if (report.providerMode !== 'real' || report.authorized !== true || report.allPassed !== true) blockers.push('T19 evidence must be authorized real-model PASS');
        if (report.environment?.workflowBundleSha256 !== manifest.pack?.bundle?.sha256) blockers.push('T19 environment workflowBundleSha256 must match manifest.pack.bundle.sha256');
        const needsPriorReport = report.priorReport !== undefined || (typeof report.mergedPriorReport === 'string' && report.mergedPriorReport.length > 0) || Number(report.requestBudget?.priorEvidenceAssistantMessages ?? 0) > 0;
        if (needsPriorReport) {
          if (report.priorReport === undefined || report.priorReport === null || typeof report.priorReport !== 'object') blockers.push('T19 priorReport required when prior evidence is merged');
          else {
            const priorResult = verifyHashedFile(path.dirname(manifestPath), report.priorReport);
            if (priorResult !== undefined) blockers.push(`T19 priorReport: ${priorResult}`);
          }
        }
        if (Array.isArray(auth?.models)) for (const model of report.models ?? []) if (!auth.models.includes(model)) blockers.push(`T19 used unauthorized model: ${String(model)}`);
        const requiredScenarios = ['native-zh', 'native-en', 'custom-managed-selection', 'feature-simple', 'feature-complex', 'bug-fix', 'writing', 'investigation', 'review'];
        for (const scenario of requiredScenarios) if (!Array.isArray(report.cases) || !report.cases.some((entry) => entry.name === scenario && entry.passed === true)) blockers.push(`T19 missing passed scenario: ${scenario}`);
      } catch (error) { blockers.push(`T19 evidence invalid: ${error.message}`); }
    }
    for (const id of ['T17', 'T18', 'T19', 'Q20']) {
      for (const entry of evidence.filter((item) => item.id === id)) {
        if (!entry.path.endsWith('.json')) continue;
        try {
          const report = JSON.parse(readFileSync(path.resolve(path.dirname(manifestPath), entry.path), 'utf8'));
          const reportSource = report.sourceCommit ?? report.environment?.piWorkflowCommit;
          if (typeof reportSource !== 'string' || reportSource.length === 0) blockers.push(`${id} evidence missing sourceCommit`);
          else if (reportSource !== manifest.source?.commit) blockers.push(`${id} evidence sourceCommit mismatch: ${reportSource} !== ${String(manifest.source?.commit)}`);
          if (id !== 'T19' && id !== 'Q20' && report.allPassed !== true && report.ok !== true) blockers.push(`${id} evidence report not passed`);
          if (id === 'Q20') {
            if (report.result !== 'PASS') blockers.push('Q20 evidence result must be PASS');
            for (const [key, passed] of Object.entries(report.checks ?? {})) if (passed !== true) blockers.push(`Q20 check not passed: ${key}`);
            for (const [key, ref] of Object.entries(report.evidence ?? {})) {
              const q20Result = verifyHashedFile(path.dirname(manifestPath), ref);
              if (q20Result !== undefined) blockers.push(`Q20 evidence ${key}: ${q20Result}`);
            }
          }
        } catch { blockers.push(`${id} evidence report unreadable`); }
      }
    }
  }
  if (requestedPhase === 'production') {
    const production = manifest.production;
    if (production === null || typeof production !== 'object' || production.authorized !== true || typeof production.by !== 'string' || production.by.length === 0) blockers.push('production requires explicit authorization');
    else {
      if (!isHex(production.installedPackageSha256)) blockers.push('production installedPackageSha256 invalid');
      if (!isHex(production.loadedPackageSha256)) blockers.push('production loadedPackageSha256 invalid');
      if (typeof production.installedPath !== 'string' || production.installedPath.length === 0) blockers.push('production installedPath missing');
      if (!isHex(production.configDigest)) blockers.push('production configDigest invalid');
      if (production.smoke?.passed !== true || production.smoke?.ownershipClosed !== true) blockers.push('production requires passed smoke and closed ownership');
      if (production.rollback?.verified !== true) blockers.push('production requires verified rollback evidence');
    }
    const candidate = manifest.candidate;
    if (candidate === null || typeof candidate !== 'object' || candidate.ok !== true) blockers.push('production requires candidate ok=true');
    else if (!isHex(candidate.manifestSha256)) blockers.push('production candidate.manifestSha256 invalid');
    else if (typeof candidate.manifest !== 'string' || !existsSync(path.resolve(path.dirname(manifestPath), candidate.manifest)) || sha256(path.resolve(path.dirname(manifestPath), candidate.manifest)) !== candidate.manifestSha256) blockers.push('production candidate manifest hash mismatch');
    else {
      try {
        const candidateManifest = JSON.parse(readFileSync(path.resolve(path.dirname(manifestPath), candidate.manifest), 'utf8'));
        if (production?.installedPackageSha256 !== candidateManifest.pack?.tarball?.sha256) blockers.push('production installedPackageSha256 must equal candidate pack tarball sha256');
        if (production?.loadedPackageSha256 !== candidateManifest.pack?.bundle?.sha256) blockers.push('production loadedPackageSha256 must equal candidate bundle sha256');
        if (production?.configDigest !== candidateManifest.environment?.configDigest) blockers.push('production configDigest must equal candidate configDigest');
      } catch { blockers.push('production candidate manifest JSON unreadable'); }
    }
  }
}

let manifest;
if (!requiredByPhase[phase]) {
  console.error(JSON.stringify({ ok: false, phase, blockers: [`unknown phase: ${phase}`] }, null, 2));
  process.exit(2);
}
if (!existsSync(manifestPath)) {
  console.error(JSON.stringify({ ok: false, phase, blockers: [`manifest missing: ${manifestPath}`] }, null, 2));
  process.exit(2);
}
try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
catch (error) { console.error(JSON.stringify({ ok: false, phase, blockers: [`manifest invalid JSON: ${error.message}`] }, null, 2)); process.exit(2); }
const blockers = [];
validatePhase(manifest, manifestPath, phase, blockers, 0);
const evidence = Array.isArray(manifest.evidence) ? manifest.evidence : [];
const requiredIds = requiredByPhase[phase];
const aggregate = {
  requiredIds,
  passedIds: requiredIds.filter((id) => evidence.some((entry) => entry.id === id && (entry.result === undefined || entry.result === 'PASS'))),
  evidenceChecked: evidence.length,
  derivedBy: 'scripts/validate.mjs',
};
const report = { version: 1, phase, manifest: manifestPath, ok: blockers.length === 0, blockers, aggregate, validatedAt: new Date().toISOString() };
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exit(1);
