import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const subagents = path.resolve(repo, '..', 'pi-subagents');
const gate = path.resolve(repo, '..', 'pi-approval-gate');
const outDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312');
mkdirSync(outDir, { recursive: true });
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const workflows = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']
  .map((id) => ({ id, file: `workflows/${id}.yaml`, sha256: sha(path.join(repo, 'workflows', `${id}.yaml`)) }))
  .sort((a, b) => a.id.localeCompare(b.id));
const computedConfigDigest = createHash('sha256').update(workflows.map((entry) => `${entry.id}:${entry.sha256}`).join('\n')).digest('hex');
const bundle = path.join(repo, 'bundle', 'index.js');
const subagentsBundle = path.join(subagents, 'bundle', 'index.js');
const preflightPath = path.join(outDir, 'preflight.json');
const candidatePath = path.join(outDir, 'candidate.json');
const candidate = existsSync(candidatePath) ? JSON.parse(readFileSync(candidatePath, 'utf8')) : null;
const validationRun = existsSync(candidatePath) ? spawnSync(process.execPath, [path.join(repo, 'scripts', 'validate.mjs'), '--phase', 'candidate', '--manifest', candidatePath], { cwd: repo, encoding: 'utf8' }) : null;
let validationReport = null;
try { validationReport = validationRun === null ? null : JSON.parse(validationRun.stdout); } catch { validationReport = null; }
const candidateReady = validationReport?.ok === true;
const preflight = existsSync(preflightPath) ? JSON.parse(readFileSync(preflightPath, 'utf8')) : null;
const configDigest = preflight?.environment?.configDigest ?? computedConfigDigest;
const freeze = {
  version: 1,
  generatedAt: new Date().toISOString(),
  phase: 'frozen_candidate',
  readiness: candidateReady ? 'CANDIDATE_READY' : 'CANDIDATE_BLOCKED',
  readinessReason: candidateReady ? `preflight/candidate validator ok=true; fresh 3.1.2 T14/T17/T18/T19/T20 candidate evidence hash chain validated (${validationReport?.aggregate?.evidenceChecked ?? 0} evidence).` : `candidate validator blockers: ${(validationReport?.blockers ?? ['manifest missing']).join('; ')}`,
  source: {
    workflow: { repo, commit: candidate?.source?.commit ?? git(repo, 'rev-parse', 'HEAD'), dirty: git(repo, 'status', '--porcelain', '--', 'src', 'workflows', 'package.json', 'bundle', 'index.ts').length > 0 },
    subagents: { repo: subagents, commit: git(subagents, 'rev-parse', 'HEAD'), dirty: git(subagents, 'status', '--porcelain', '--', 'src', 'bundle', 'package.json', 'index.ts').length > 0 },
    gate: { repo: gate, commit: git(gate, 'rev-parse', 'HEAD'), dirty: git(gate, 'status', '--porcelain', '--', 'index.ts', 'src/execution-activity.ts', 'package.json').length > 0, indexSha256: sha(path.join(gate, 'index.ts')), activitySha256: sha(path.join(gate, 'src', 'execution-activity.ts')) },
  },
  pack: {
    workflowBundle: { path: 'bundle/index.js', sha256: sha(bundle), bytes: readFileSync(bundle).byteLength },
    workflowPackageJson: { path: 'package.json', sha256: sha(path.join(repo, 'package.json')) },
    subagentsBundle: { path: '../pi-subagents/bundle/index.js', sha256: sha(subagentsBundle), bytes: readFileSync(subagentsBundle).byteLength },
    subagentsPackageJson: { path: '../pi-subagents/package.json', sha256: sha(path.join(subagents, 'package.json')) },
  },
  environment: { workflows, configDigest },
  evidenceStatus: {
    h0: 'reclosure report prepared; independent H0 reclosure review pending',
    h1: 'Exit YES',
    h2: 'Exit YES',
    h3: 'Exit YES',
    h4: 'implemented; independent review PASS (third round)',
    h5: 'quality-gate tests and independent review PASS (third round)',
    h6: 'writing workflow + Q15-Q19/N01-N10 local evidence pass; real-Pi Feature Simple packed pass and 24/24 all-variant packed matrix pass with Gate activity leases acquired/released',
    h7: candidateReady ? `candidate validator ok=true (${validationReport?.aggregate?.evidenceChecked ?? 0} evidence; required ${validationReport?.aggregate?.requiredIds?.length ?? 0}; T20 ${candidate?.independentReview?.verdict ?? 'missing'})` : `candidate validator blocked: ${(validationReport?.blockers ?? ['manifest missing']).join('; ')}`,
  },
  evidence: Object.fromEntries([
    ['h6Matrix', 'docs/acceptance/2026-12-28-h7-v312/probes/h6-packed-matrix.json'],
    ['h6Report', 'docs/acceptance/2026-12-25-h6-v311/H6-report.md'],
    ['q19Probe', 'docs/acceptance/2026-12-28-h7-v312/probes/q19-skill-catalog-cycles.json'],
    ['packedFeatureSimple', 'docs/acceptance/2026-12-28-h7-v312/probes/packed-simple/result.json'],
    ['fullVariantsPacked', 'docs/acceptance/2026-12-28-h7-v312/probes/full-variants/result.json'],
    ['h7ValidatorProbe', 'docs/acceptance/2026-12-28-h7-v312/probes/t17-validator.json'],
    ['h4H5Report', 'docs/acceptance/2026-12-25-h4-h5-v311/H4-H5-report.md'],
    ['h4H5Closure', 'docs/acceptance/2026-12-25-h4-h5-v311/H4-H5-review-closure.md'],
    ['preflightManifest', 'docs/acceptance/2026-12-28-h7-v312/preflight.json'],
    ['preflightValidator', 'docs/acceptance/2026-12-28-h7-v312/preflight/preflight-validator.json'],
    ['candidateManifest', 'docs/acceptance/2026-12-28-h7-v312/candidate.json'],
    ['t20Review', 'docs/acceptance/2026-12-28-h7-v312/review/t20-independent-review.json'],
  ].map(([name, relative]) => {
    const file = path.join(repo, relative);
    return [name, existsSync(file) ? { path: relative, sha256: sha(file) } : { path: relative, missing: true }];
  })),
  blockers: Array.isArray(validationReport?.blockers) ? validationReport.blockers : ['candidate manifest/validator not run'],
};
const out = path.join(outDir, 'candidate-freeze.json');
writeFileSync(out, `${JSON.stringify(freeze, null, 2)}\n`);
console.log(JSON.stringify({ file: out, readiness: freeze.readiness, configDigest, bundleSha256: freeze.pack.workflowBundle.sha256 }, null, 2));
