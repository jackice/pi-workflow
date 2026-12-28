import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const value = (flag, fallback) => { const index = args.indexOf(flag); return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback; };
const outFile = path.resolve(value('--out', path.join(repo, 'docs/acceptance/2026-12-24-r6/probes/t17-validator.json')));
const root = mkdtempSync(path.join(tmpdir(), 'r6-t17-'));
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sha256Text = (value) => createHash('sha256').update(value).digest('hex');
const hex = (char) => char.repeat(64);
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const requiredScenarios = ['native-zh', 'native-en', 'custom-managed-selection', 'feature-simple', 'feature-complex', 'bug-fix', 'writing', 'investigation', 'review'];

try {
  writeFileSync(path.join(root, 'bundle.js'), '// candidate bundle\n');
  writeFileSync(path.join(root, 'candidate.tgz'), 'candidate tarball\n');
  writeFileSync(path.join(root, 'package.json'), '{"name":"@jackice/pi-workflow","version":"3.0.0"}\n');
  const baseFiles = {};
  for (let index = 1; index <= 16; index += 1) {
    const id = `T${String(index).padStart(2, '0')}`;
    const file = `${id}.txt`;
    writeFileSync(path.join(root, file), `PASS ${id}\n`);
    baseFiles[id] = file;
  }
  const bundleSha = sha256(path.join(root, 'bundle.js'));
  writeJson(path.join(root, 'T17.json'), { ok: true, allPassed: true, sourceCommit: 'a'.repeat(40) });
  writeJson(path.join(root, 'T18.json'), { ok: true, allPassed: true, sourceCommit: 'a'.repeat(40), package: { configDigest: undefined, installedFiles: undefined }, roleBindings: [{ agentId: 'reviewer', agentDigest: hex('2'), present: true }] });
  writeJson(path.join(root, 'T19.json'), { providerMode: 'real', authorized: true, allPassed: true, models: ['model-a'], environment: { workflowBundleSha256: bundleSha, piWorkflowCommit: 'a'.repeat(40) }, cases: requiredScenarios.map((name) => ({ name, passed: true })) });
  writeJson(path.join(root, 'T20-review.json'), { verdict: 'READY', p0: 0, p1: 0 });
  for (const id of [
    ...Array.from({ length: 19 }, (_, index) => `Q${String(index + 1).padStart(2, '0')}`),
    ...Array.from({ length: 10 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`),
    'Q20',
  ]) {
    writeFileSync(path.join(root, `${id}.txt`), `PASS ${id}\n`);
  }
  const baseEvidence = [
    ...Object.entries(baseFiles).map(([id, file]) => ({ id, path: file, sha256: sha256(path.join(root, file)), result: 'PASS' })),
    ...[
      ...Array.from({ length: 19 }, (_, index) => `Q${String(index + 1).padStart(2, '0')}`),
      ...Array.from({ length: 10 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`),
    ].map((id) => ({ id, path: `${id}.txt`, sha256: sha256(path.join(root, `${id}.txt`)), result: 'PASS' })),
  ];
  const workflowsFixture = Array.from({ length: 7 }, (_, index) => ({ name: `w${index}.yaml`, sha256: hex('3') })).sort((left, right) => left.name.localeCompare(right.name));
  const configDigest = sha256Text(workflowsFixture.map((workflow) => `${workflow.name}:${workflow.sha256}`).join('\n'));
  writeJson(path.join(root, 'T18.json'), { ok: true, allPassed: true, sourceCommit: 'a'.repeat(40), package: { configDigest, installedFiles: workflowsFixture.map((workflow) => ({ path: `workflows/${workflow.name}`, installedSha256: workflow.sha256 })) }, roleBindings: [{ agentId: 'reviewer', agentDigest: hex('2'), present: true }] });
  const base = {
    version: 1,
    generatedAt: '2026-12-24T00:00:00.000Z',
    source: {
      commit: 'a'.repeat(40),
      dependencies: [
        { name: 'pi-subagents', commit: 'b'.repeat(40), hash: hex('c') },
        { name: 'pi-approval-gate', commit: 'd'.repeat(40), hash: hex('e') },
      ],
    },
    environment: {
      configDigest,
      agentBindings: [{ agentId: 'reviewer', agentDigest: hex('2'), source: 'builtin' }],
      workflows: workflowsFixture,
    },
    pack: {
      bundle: { path: 'bundle.js', sha256: sha256(path.join(root, 'bundle.js')) },
      tarball: { path: 'candidate.tgz', sha256: sha256(path.join(root, 'candidate.tgz')) },
      packageJsonSha256: sha256(path.join(root, 'package.json')),
    },
  };
  const evidence = [
    ...baseEvidence,
    { id: 'Q20', path: 'Q20.txt', sha256: sha256(path.join(root, 'Q20.txt')), result: 'PASS' },
    { id: 'T17', path: 'T17.json', sha256: sha256(path.join(root, 'T17.json')), result: 'PASS' },
    { id: 'T18', path: 'T18.json', sha256: sha256(path.join(root, 'T18.json')), result: 'PASS' },
    { id: 'T19', path: 'T19.json', sha256: sha256(path.join(root, 'T19.json')), result: 'PASS' },
    { id: 'T20', path: 'T20-review.json', sha256: sha256(path.join(root, 'T20-review.json')), result: 'PASS' },
  ];
  const preflight = { ...base, phase: 'preflight', evidence };
  const preflightPath = path.join(root, 'preflight.json');
  writeJson(preflightPath, preflight);
  const candidate = {
    ...base,
    phase: 'candidate',
    preflight: { manifest: 'preflight.json', sha256: sha256(preflightPath) },
    evidence,
    independentReview: {
      verdict: 'READY', p0: 0, p1: 0, reviewer: 'R6Reviewer',
      reviewArtifact: { path: 'T20-review.json', sha256: sha256(path.join(root, 'T20-review.json')) },
    },
    realModelAuthorization: { authorized: true, by: 'user', models: ['model-a'], scenarios: requiredScenarios, evidenceDir: root },
  };
  const candidatePath = path.join(root, 'candidate.json');
  writeJson(candidatePath, candidate);
  const production = {
    ...base,
    phase: 'production',
    evidence,
    production: {
      authorized: true, by: 'user', installedPackageSha256: sha256(path.join(root, 'candidate.tgz')), loadedPackageSha256: bundleSha,
      installedPath: '/tmp/isolated-install', configDigest,
      smoke: { passed: true, ownershipClosed: true }, rollback: { verified: true },
    },
    candidate: { ok: true, manifest: 'candidate.json', manifestSha256: sha256(candidatePath) },
  };
  const productionPath = path.join(root, 'production.json');
  writeJson(productionPath, production);

  const runValidator = (phase, manifestPath) => {
    const result = spawnSync(process.execPath, [path.join(repo, 'scripts/validate.mjs'), '--phase', phase, '--manifest', manifestPath], { cwd: repo, encoding: 'utf8' });
    let report;
    try { report = JSON.parse(result.stdout); } catch { report = undefined; }
    return { exitCode: result.status ?? 1, blockers: report?.blockers ?? [String(result.stderr ?? '').trim()], ok: report?.ok === true };
  };
  const writeFixture = (name, manifest) => {
    const file = path.join(root, `${name}.json`);
    writeJson(file, manifest);
    return file;
  };
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const cases = [];
  const check = (name, phase, manifestPath, expectedOk, blockerPattern) => {
    const result = runValidator(phase, manifestPath);
    const passed = result.ok === expectedOk && (blockerPattern === undefined || result.blockers.some((blocker) => blockerPattern.test(blocker)));
    cases.push({ name, phase, expectedOk, passed, exitCode: result.exitCode, blockers: result.blockers });
  };

  check('positive-preflight', 'preflight', preflightPath, true);
  check('positive-candidate', 'candidate', candidatePath, true);
  check('positive-production', 'production', productionPath, true);

  const preflightMissing = clone(preflight);
  preflightMissing.evidence = preflightMissing.evidence.filter((entry) => entry.id !== 'T16');
  check('preflight-missing-id', 'preflight', writeFixture('preflight-missing-id', preflightMissing), false, /missing required evidence id T16/u);

  const preflightDigest = clone(preflight);
  preflightDigest.evidence[0].sha256 = hex('f');
  check('preflight-hash-mismatch', 'preflight', writeFixture('preflight-hash-mismatch', preflightDigest), false, /hash mismatch/u);

  const preflightDeferred = clone(preflight);
  preflightDeferred.evidence[15].result = 'NOT_RUN';
  preflightDeferred.evidence[15].deferral = { approved: true };
  check('preflight-not-run-cannot-pass', 'preflight', writeFixture('preflight-not-run-cannot-pass', preflightDeferred), false, /is NOT_RUN/u);

  const preflightPackDigest = clone(preflight);
  preflightPackDigest.pack.bundle.sha256 = hex('0');
  check('preflight-pack-hash-mismatch', 'preflight', writeFixture('preflight-pack-hash-mismatch', preflightPackDigest), false, /pack\.bundle: hash mismatch/u);

  const candidateUnauthorized = clone(candidate);
  candidateUnauthorized.realModelAuthorization.authorized = false;
  check('candidate-unauthorized', 'candidate', writeFixture('candidate-unauthorized', candidateUnauthorized), false, /real model authorization/u);

  const candidateNoReview = clone(candidate);
  candidateNoReview.independentReview = { verdict: 'PENDING', p0: null, p1: null };
  check('candidate-no-review', 'candidate', writeFixture('candidate-no-review', candidateNoReview), false, /independent READY review/u);

  const candidateProduction = clone(candidate);
  candidateProduction.production = { authorized: true };
  check('candidate-production-dependency', 'candidate', writeFixture('candidate-production-dependency', candidateProduction), false, /must not depend on production/u);

  const candidateSelf = clone(candidate);
  candidateSelf.aggregate = { ok: true };
  check('candidate-self-aggregate', 'candidate', writeFixture('candidate-self-aggregate', candidateSelf), false, /must not depend on its own aggregate/u);

  const candidateFakeT19 = clone(candidate);
  const t19Path = path.join(root, 'T19-faux.json');
  writeJson(t19Path, { providerMode: 'faux', authorized: true, allPassed: true, models: ['model-a'], cases: requiredScenarios.map((name) => ({ name, passed: true })) });
  candidateFakeT19.evidence = candidateFakeT19.evidence.map((entry) => entry.id === 'T19' ? { ...entry, path: 'T19-faux.json', sha256: sha256(t19Path) } : entry);
  check('candidate-faux-t19', 'candidate', writeFixture('candidate-faux-t19', candidateFakeT19), false, /authorized real-model PASS/u);

  const candidateMissingPreflight = clone(candidate);
  delete candidateMissingPreflight.preflight;
  check('candidate-missing-preflight', 'candidate', writeFixture('candidate-missing-preflight', candidateMissingPreflight), false, /preflight manifest reference/u);

  const candidateWrongPreflight = clone(candidate);
  candidateWrongPreflight.preflight.sha256 = hex('0');
  check('candidate-preflight-hash-mismatch', 'candidate', writeFixture('candidate-preflight-hash-mismatch', candidateWrongPreflight), false, /preflight manifest hash mismatch/u);

  const candidateUnauthorizedModel = clone(candidate);
  const t19UnauthorizedPath = path.join(root, 'T19-unauthorized-model.json');
  writeJson(t19UnauthorizedPath, { providerMode: 'real', authorized: true, allPassed: true, models: ['model-b'], cases: requiredScenarios.map((name) => ({ name, passed: true })) });
  candidateUnauthorizedModel.evidence = candidateUnauthorizedModel.evidence.map((entry) => entry.id === 'T19' ? { ...entry, path: 'T19-unauthorized-model.json', sha256: sha256(t19UnauthorizedPath) } : entry);
  check('candidate-unauthorized-model', 'candidate', writeFixture('candidate-unauthorized-model', candidateUnauthorizedModel), false, /unauthorized model/u);

  const candidateStaleT17 = clone(candidate);
  const staleT17Path = path.join(root, 'T17-stale.json');
  writeJson(staleT17Path, { ok: true, allPassed: true, sourceCommit: 'b'.repeat(40) });
  candidateStaleT17.evidence = candidateStaleT17.evidence.map((entry) => entry.id === 'T17' ? { ...entry, path: 'T17-stale.json', sha256: sha256(staleT17Path) } : entry);
  check('candidate-stale-t17-source', 'candidate', writeFixture('candidate-stale-t17-source', candidateStaleT17), false, /T17 evidence sourceCommit mismatch/u);

  const candidateBadPrior = clone(candidate);
  const priorBadPath = path.join(root, 'T19-bad-prior.json');
  writeJson(priorBadPath, { version: 1, testId: 'T19', providerMode: 'real', authorized: true, allPassed: true, models: ['model-a'], environment: { workflowBundleSha256: bundleSha, piWorkflowCommit: 'a'.repeat(40) }, cases: requiredScenarios.map((name) => ({ name, passed: true })), priorReport: { path: 'T19.json', sha256: hex('0') } });
  candidateBadPrior.evidence = candidateBadPrior.evidence.map((entry) => entry.id === 'T19' ? { ...entry, path: 'T19-bad-prior.json', sha256: sha256(priorBadPath) } : entry);
  check('candidate-t19-prior-report-mismatch', 'candidate', writeFixture('candidate-t19-prior-report-mismatch', candidateBadPrior), false, /T19 priorReport: hash mismatch/u);

  const candidateMissingPrior = clone(candidate);
  const t19MissingPriorPath = path.join(root, 'T19-missing-prior.json');
  writeJson(t19MissingPriorPath, { providerMode: 'real', authorized: true, allPassed: true, models: ['model-a'], environment: { workflowBundleSha256: bundleSha, piWorkflowCommit: 'a'.repeat(40) }, cases: requiredScenarios.map((name) => ({ name, passed: true })), requestBudget: { priorEvidenceAssistantMessages: 122 } });
  candidateMissingPrior.evidence = candidateMissingPrior.evidence.map((entry) => entry.id === 'T19' ? { ...entry, path: 'T19-missing-prior.json', sha256: sha256(t19MissingPriorPath) } : entry);
  check('candidate-t19-missing-prior-report', 'candidate', writeFixture('candidate-t19-missing-prior-report', candidateMissingPrior), false, /T19 priorReport required/u);

  const productionUnauthorized = clone(production);
  productionUnauthorized.production.authorized = false;
  check('production-unauthorized', 'production', writeFixture('production-unauthorized', productionUnauthorized), false, /explicit authorization/u);

  const productionNoInstall = clone(production);
  delete productionNoInstall.production.loadedPackageSha256;
  check('production-missing-install-hash', 'production', writeFixture('production-missing-install-hash', productionNoInstall), false, /loadedPackageSha256 invalid/u);

  const productionNoCandidate = clone(production);
  productionNoCandidate.candidate = { ok: false, manifestSha256: hex('0') };
  check('production-no-candidate', 'production', writeFixture('production-no-candidate', productionNoCandidate), false, /candidate ok=true/u);

  const productionNoRollback = clone(production);
  productionNoRollback.production.rollback.verified = false;
  check('production-no-rollback', 'production', writeFixture('production-no-rollback', productionNoRollback), false, /rollback evidence/u);

  const preflightConfig = clone(preflight);
  preflightConfig.environment.configDigest = hex('f');
  check('preflight-config-digest-mismatch', 'preflight', writeFixture('preflight-config-digest-mismatch', preflightConfig), false, /configDigest mismatch/u);

  const candidateRoleMismatch = clone(candidate);
  candidateRoleMismatch.environment.agentBindings[0].agentDigest = hex('9');
  check('candidate-role-digest-mismatch', 'candidate', writeFixture('candidate-role-digest-mismatch', candidateRoleMismatch), false, /agentBindings mismatch/u);

  const badReviewPath = path.join(root, 'T20-not-ready.json');
  writeJson(badReviewPath, { verdict: 'NOT_READY', p0: 1, p1: 0 });
  const candidateBadReview = clone(candidate);
  candidateBadReview.independentReview.reviewArtifact = { path: 'T20-not-ready.json', sha256: sha256(badReviewPath) };
  candidateBadReview.evidence = candidateBadReview.evidence.map((entry) => entry.id === 'T20' ? { ...entry, path: 'T20-not-ready.json', sha256: sha256(badReviewPath) } : entry);
  check('candidate-review-artifact-not-ready', 'candidate', writeFixture('candidate-review-artifact-not-ready', candidateBadReview), false, /artifact content is not READY/u);

  const candidateT19Env = clone(candidate);
  const t19EnvPath = path.join(root, 'T19-bad-env.json');
  writeJson(t19EnvPath, { providerMode: 'real', authorized: true, allPassed: true, models: ['model-a'], environment: { workflowBundleSha256: hex('0') }, cases: requiredScenarios.map((name) => ({ name, passed: true })) });
  candidateT19Env.evidence = candidateT19Env.evidence.map((entry) => entry.id === 'T19' ? { ...entry, path: 'T19-bad-env.json', sha256: sha256(t19EnvPath) } : entry);
  check('candidate-t19-environment-mismatch', 'candidate', writeFixture('candidate-t19-environment-mismatch', candidateT19Env), false, /workflowBundleSha256 must match/u);

  const productionBadCandidate = clone(production);
  productionBadCandidate.candidate.manifestSha256 = hex('0');
  check('production-candidate-manifest-hash-mismatch', 'production', writeFixture('production-candidate-manifest-hash-mismatch', productionBadCandidate), false, /candidate manifest hash mismatch/u);

  const skippedPath = path.join(root, 'T14-long-skipped.json');
  writeJson(skippedPath, { requested: 0, ran: false });
  const preflightSkipped = clone(preflight);
  preflightSkipped.evidence = [...preflightSkipped.evidence, { id: 'T14-LONG', path: 'T14-long-skipped.json', sha256: sha256(skippedPath), result: 'PASS' }];
  check('preflight-skipped-evidence-as-pass', 'preflight', writeFixture('preflight-skipped-evidence-as-pass', preflightSkipped), false, /skipped evidence cannot count as PASS/u);
  const failedEvidencePath = path.join(root, 'generic-failed-evidence.json');
  writeJson(failedEvidencePath, { ok: false, result: 'FAIL', ran: true });
  const preflightFailedEvidence = clone(preflight);
  preflightFailedEvidence.evidence = preflightFailedEvidence.evidence.map((entry) => entry.id === 'T01' ? { ...entry, path: 'generic-failed-evidence.json', sha256: sha256(failedEvidencePath) } : entry);
  check('preflight-generic-failed-evidence-as-pass', 'preflight', writeFixture('preflight-generic-failed-evidence-as-pass', preflightFailedEvidence), false, /failed evidence cannot count as PASS/u);

  const failedSummaryPath = path.join(root, 'generic-failed-summary.json');
  writeJson(failedSummaryPath, { allPassed: false, checks: { smoke: false } });
  const preflightFailedSummary = clone(preflight);
  preflightFailedSummary.evidence = preflightFailedSummary.evidence.map((entry) => entry.id === 'T01' ? { ...entry, path: 'generic-failed-summary.json', sha256: sha256(failedSummaryPath) } : entry);
  check('preflight-generic-failed-summary-as-pass', 'preflight', writeFixture('preflight-generic-failed-summary-as-pass', preflightFailedSummary), false, /failed evidence cannot count as PASS/u);

  const failedWithoutResultPath = path.join(root, 'generic-failed-without-result.json');
  writeJson(failedWithoutResultPath, { ok: false, result: 'FAIL', ran: true });
  const preflightFailedWithoutResult = clone(preflight);
  preflightFailedWithoutResult.evidence = preflightFailedWithoutResult.evidence.map((entry) => {
    if (entry.id !== 'T01') return entry;
    const next = { ...entry, path: 'generic-failed-without-result.json', sha256: sha256(failedWithoutResultPath) };
    delete next.result;
    return next;
  });
  check('preflight-failed-evidence-without-result-as-pass', 'preflight', writeFixture('preflight-failed-evidence-without-result-as-pass', preflightFailedWithoutResult), false, /failed evidence cannot count as PASS/u);

  const nestedFailedPath = path.join(root, 'generic-nested-failed.json');
  writeJson(nestedFailedPath, { checks: { smoke: false }, ran: true });
  const preflightNestedFailed = clone(preflight);
  preflightNestedFailed.evidence = preflightNestedFailed.evidence.map((entry) => entry.id === 'T01' ? { ...entry, path: 'generic-nested-failed.json', sha256: sha256(nestedFailedPath) } : entry);
  check('preflight-nested-failed-container-as-pass', 'preflight', writeFixture('preflight-nested-failed-container-as-pass', preflightNestedFailed), false, /failed evidence cannot count as PASS/u);

  const nestedCasesFailedPath = path.join(root, 'generic-nested-cases-failed.json');
  writeJson(nestedCasesFailedPath, { cases: [{ passed: false }], ran: true });
  const preflightNestedCasesFailed = clone(preflight);
  preflightNestedCasesFailed.evidence = preflightNestedCasesFailed.evidence.map((entry) => entry.id === 'T01' ? { ...entry, path: 'generic-nested-cases-failed.json', sha256: sha256(nestedCasesFailedPath) } : entry);
  check('preflight-nested-cases-failed-as-pass', 'preflight', writeFixture('preflight-nested-cases-failed-as-pass', preflightNestedCasesFailed), false, /failed evidence cannot count as PASS/u);

  const arrayFalsePath = path.join(root, 'generic-array-false.json');
  writeJson(arrayFalsePath, { checks: [false], ran: true });
  const preflightArrayFalse = clone(preflight);
  preflightArrayFalse.evidence = preflightArrayFalse.evidence.map((entry) => entry.id === 'T01' ? { ...entry, path: 'generic-array-false.json', sha256: sha256(arrayFalsePath) } : entry);
  check('preflight-array-false-as-pass', 'preflight', writeFixture('preflight-array-false-as-pass', preflightArrayFalse), false, /failed evidence cannot count as PASS/u);

  const arrayFailPath = path.join(root, 'generic-array-fail.json');
  writeJson(arrayFailPath, { results: ['FAIL'], ran: true });
  const preflightArrayFail = clone(preflight);
  preflightArrayFail.evidence = preflightArrayFail.evidence.map((entry) => entry.id === 'T01' ? { ...entry, path: 'generic-array-fail.json', sha256: sha256(arrayFailPath) } : entry);
  check('preflight-array-fail-string-as-pass', 'preflight', writeFixture('preflight-array-fail-string-as-pass', preflightArrayFail), false, /failed evidence cannot count as PASS/u);

  const t17NegativeCasesPath = path.join(root, 'T17-negative-cases.json');
  writeJson(t17NegativeCasesPath, { ok: true, allPassed: true, sourceCommit: 'a'.repeat(40), cases: [
    { name: 'expected-rejection', expectedOk: false, passed: true, exitCode: 1, blockers: ['expected blocker'] },
    { name: 'positive', expectedOk: true, passed: true, exitCode: 0, blockers: [] },
  ] });
  const preflightT17NegativeCases = clone(preflight);
  preflightT17NegativeCases.evidence = preflightT17NegativeCases.evidence.map((entry) => entry.id === 'T17' ? { ...entry, path: 'T17-negative-cases.json', sha256: sha256(t17NegativeCasesPath) } : entry);
  check('positive-preflight-t17-expected-negative-cases', 'preflight', writeFixture('positive-preflight-t17-expected-negative-cases', preflightT17NegativeCases), true);

  const nestedSkippedPath = path.join(root, 'T14-nested-skipped.json');
  writeJson(nestedSkippedPath, { metrics: { longTask: { requested: 300000, ran: false } } });
  const preflightNestedSkipped = clone(preflight);
  preflightNestedSkipped.evidence = [...preflightNestedSkipped.evidence, { id: 'T14-NESTED', path: 'T14-nested-skipped.json', sha256: sha256(nestedSkippedPath), result: 'PASS' }];
  check('preflight-nested-skipped-evidence-as-pass', 'preflight', writeFixture('preflight-nested-skipped-evidence-as-pass', preflightNestedSkipped), false, /skipped evidence cannot count as PASS/u);

  const productionWrongPackage = clone(production);
  productionWrongPackage.production.installedPackageSha256 = hex('f');
  productionWrongPackage.production.loadedPackageSha256 = hex('f');
  check('production-package-hash-mismatch', 'production', writeFixture('production-package-hash-mismatch', productionWrongPackage), false, /installedPackageSha256 must equal candidate/u);

  const productionWrongConfig = clone(production);
  productionWrongConfig.production.configDigest = hex('f');
  check('production-config-mismatch', 'production', writeFixture('production-config-mismatch', productionWrongConfig), false, /configDigest must equal candidate/u);

  const forgedWorkflows = clone(preflight);
  forgedWorkflows.environment.workflows = forgedWorkflows.environment.workflows.map((workflow) => ({ ...workflow, sha256: hex('9') }));
  forgedWorkflows.environment.configDigest = sha256Text([...forgedWorkflows.environment.workflows].sort((a,b)=>a.name.localeCompare(b.name)).map((workflow) => `${workflow.name}:${workflow.sha256}`).join('\n'));
  check('preflight-forged-workflow-digests', 'preflight', writeFixture('preflight-forged-workflow-digests', forgedWorkflows), false, /workflows mismatch with T18/u);

  const report = {
    version: 1,
    testId: 'T17',
    generatedAt: new Date().toISOString(),
    sourceCommit: (() => { try { return spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(); } catch { return 'unknown'; } })(),
    ok: cases.every((entry) => entry.passed),
    allPassed: cases.every((entry) => entry.passed),
    cases,
  };
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeJson(outFile, report);
  console.log(JSON.stringify({ ok: report.ok, cases: cases.map((entry) => ({ name: entry.name, passed: entry.passed })) }, null, 2));
  if (!report.ok) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
