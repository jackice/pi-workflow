import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const manifestDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

const preflightPath = path.join(manifestDir, 'preflight.json');
const t17Path = path.join(manifestDir, 'probes', 't17-validator.json');
const t18Path = path.join(manifestDir, 'probes', 't18-install-drill.json');
const t19Path = path.join(manifestDir, 'probes', 't19-real-model.json');
const authPath = path.join(manifestDir, 'model-authorization.md');
const reviewPath = path.join(manifestDir, 'review', 't20-independent-review.json');
const q20Path = path.join(manifestDir, 'probes', 'q20-evidence.json');
const candidatePath = path.join(manifestDir, 'candidate.json');

for (const file of [preflightPath, t17Path, t18Path, t19Path, authPath, reviewPath]) {
  if (!existsSync(file)) throw new Error(`missing required evidence: ${path.relative(repo, file)}`);
}

const preflight = readJson(preflightPath);
const t17 = readJson(t17Path);
const t18 = readJson(t18Path);
const t19 = readJson(t19Path);
const review = readJson(reviewPath);
const sourceCommit = preflight.source.commit;

if (preflight.phase !== 'preflight') throw new Error('preflight phase mismatch');
if (t17.ok !== true || t17.allPassed !== true || t17.sourceCommit !== sourceCommit) throw new Error('T17 evidence invalid');
if (t18.ok !== true || t18.allPassed !== true || t18.sourceCommit !== sourceCommit) throw new Error('T18 evidence invalid');
if (t19.allPassed !== true || t19.providerMode !== 'real' || t19.authorized !== true) throw new Error('T19 evidence invalid');
if (t19.environment?.workflowBundleSha256 !== preflight.pack.bundle.sha256) throw new Error('T19 bundle hash mismatch');
if (t19.environment?.piWorkflowCommit !== sourceCommit) throw new Error('T19 source commit mismatch');
if (review.verdict !== 'READY' || review.p0 !== 0 || review.p1 !== 0) throw new Error('T20 review is not READY with P0/P1=0');

const t17Names = new Set((t17.cases ?? []).map((entry) => entry.name));
const requiredNegatives = {
  validatorRejectsMissingOrStaleEvidence: ['preflight-missing-id', 'preflight-hash-mismatch'],
  candidateTamperNegatives: ['candidate-preflight-hash-mismatch'],
  nestedSkippedRejected: ['preflight-nested-skipped-evidence-as-pass'],
  sourceCommitMismatchRejected: ['candidate-stale-t17-source'],
  priorReportMismatchRejected: ['candidate-t19-prior-report-mismatch'],
  missingPriorReportRejected: ['candidate-t19-missing-prior-report'],
};
const negativeChecks = Object.fromEntries(Object.entries(requiredNegatives).map(([key, names]) => [key, names.every((name) => t17Names.has(name))]));
const t19ReplayDir = mkdtempSync(path.join(tmpdir(), 'h7-v312-t19-replay-'));
const replayPath = path.join(t19ReplayDir, 't19-replay.json');
let replay;

try {
  const result = spawnSync(process.execPath, [
    path.join(repo, 'scripts', 'h7-v311-real-model.mjs'),
    '--model-authorized',
    '--replay-file', t19Path,
    '--out', replayPath,
    '--manifest-dir', manifestDir,
    '--workflow-bundle', path.join(repo, 'bundle', 'index.js'),
    '--model', t19.models?.[0] ?? 'opencode-go/deepseek-v4.1-flash',
  ], { cwd: repo, encoding: 'utf8', timeout: 120000 });
  if (result.status !== 0) throw new Error(`T19 replay failed: ${result.stdout}\n${result.stderr}`);
  replay = readJson(replayPath);
} finally {
  rmSync(t19ReplayDir, { recursive: true, force: true });
}

const replayable = replay.allPassed === true && (replay.cases ?? []).length === 9 && (replay.requestBudget?.assistantMessagesObserved ?? -1) === (t19.requestBudget?.assistantMessagesObserved ?? -2);
const replayBound = replay.environment?.piWorkflowCommit === sourceCommit && replay.environment?.workflowBundleSha256 === preflight.pack.bundle.sha256;
if (!replayable || !replayBound) throw new Error('T19 replay verification failed');

const q20 = {
  version: 1,
  testId: 'Q20',
  generatedAt: new Date().toISOString(),
  result: 'PASS',
  sourceCommit,
  checks: {
    realModelReportReplayable: replayable,
    replaySourceBound: replayBound,
    ...negativeChecks,
  },
  evidence: {
    t17Validator: { path: 'probes/t17-validator.json', sha256: sha(t17Path) },
    t19RealModel: { path: 'probes/t19-real-model.json', sha256: sha(t19Path) },
    t18InstallDrill: { path: 'probes/t18-install-drill.json', sha256: sha(t18Path) },
    modelAuthorization: { path: 'model-authorization.md', sha256: sha(authPath) },
  },
};
if (!Object.values(q20.checks).every(Boolean)) throw new Error(`Q20 checks failed: ${JSON.stringify(q20.checks)}`);
writeJson(q20Path, q20);

const extraEvidence = [
  ['Q20', 'probes/q20-evidence.json'],
  ['T17', 'probes/t17-validator.json'],
  ['T18', 'probes/t18-install-drill.json'],
  ['T19', 'probes/t19-real-model.json'],
  ['AUTH', 'model-authorization.md'],
  ['T20', 'review/t20-independent-review.json'],
].map(([id, relative]) => {
  const full = path.join(manifestDir, relative);
  return { id, path: relative, sha256: sha(full), result: 'PASS' };
});
const evidence = [
  ...(preflight.evidence ?? []).map((entry) => ({ ...entry })),
  ...extraEvidence,
];
const observedNew = Number(t19.requestBudget?.assistantMessagesObserved ?? 0);
const priorObserved = 418 + 671 + Number(t19.requestBudget?.priorEvidenceAssistantMessages ?? 0);
const candidate = {
  version: 1,
  phase: 'candidate',
  stage: preflight.stage,
  generatedAt: new Date().toISOString(),
  source: preflight.source,
  environment: preflight.environment,
  pack: preflight.pack,
  preflight: { manifest: 'preflight.json', sha256: sha(preflightPath) },
  evidence,
  realModelAuthorization: {
    authorized: true,
    by: 'user',
    models: t19.models ?? [t19.model],
    scenarios: ['native-zh', 'native-en', 'custom-managed-selection', 'feature-simple', 'feature-complex', 'bug-fix', 'writing', 'investigation', 'review'],
    evidenceDir: 'docs/acceptance/2026-12-28-h7-v312',
    note: 'user requested rebuild 3.1.2 candidate/release evidence; T19 run uses existing authorized model budget',
    budget: {
      observedAssistantMessages: priorObserved + observedNew,
      priorObservedAssistantMessages: priorObserved,
      thisRunAssistantMessages: observedNew,
      approvedBy: 'user',
      approvedAt: '2026-12-28',
      cumulativeMaxRequests: 1939,
      note: '用户多轮追加授权后累计上限 1939；T19 用量按历史累计 418 + 671 + priorEvidence + 本次 observed 计入。',
    },
  },
  independentReview: {
    verdict: review.verdict,
    p0: review.p0,
    p1: review.p1,
    reviewer: review.reviewer,
    reviewArtifact: { path: 'review/t20-independent-review.json', sha256: sha(reviewPath) },
  },
};
writeJson(candidatePath, candidate);

const validation = spawnSync(process.execPath, [
  path.join(repo, 'scripts', 'validate.mjs'),
  '--phase', 'candidate',
  '--manifest', candidatePath,
], { cwd: repo, encoding: 'utf8' });
writeFileSync(path.join(manifestDir, 'probes', 'candidate-validator.json'), validation.stdout);
console.log(JSON.stringify({
  candidate: candidatePath,
  ok: validation.status === 0,
  evidence: evidence.length,
  q20: q20.checks,
  observedNew,
  cumulative: priorObserved + observedNew,
  validator: JSON.parse(validation.stdout),
}, null, 2));
if (validation.status !== 0) process.exit(1);
