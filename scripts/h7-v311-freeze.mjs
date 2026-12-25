import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const subagents = path.resolve(repo, '..', 'pi-subagents');
const outDir = path.join(repo, 'docs', 'acceptance', '2026-12-25-h7-v311');
mkdirSync(outDir, { recursive: true });
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const workflows = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing']
  .map((id) => ({ id, file: `workflows/${id}.yaml`, sha256: sha(path.join(repo, 'workflows', `${id}.yaml`)) }))
  .sort((a, b) => a.id.localeCompare(b.id));
const configDigest = createHash('sha256').update(workflows.map((entry) => `${entry.id}:${entry.sha256}`).join('\n')).digest('hex');
const bundle = path.join(repo, 'bundle', 'index.js');
const subagentsBundle = path.join(subagents, 'bundle', 'index.js');
const freeze = {
  version: 1,
  generatedAt: new Date().toISOString(),
  phase: 'frozen_candidate',
  readiness: 'PREFLIGHT_BLOCKED',
  readinessReason: 'H6 full matrix/Q01-Q19/N01-N10 evidence and H7 authorized real-model + independent review are not yet complete.',
  source: {
    workflow: { repo, commit: git(repo, 'rev-parse', 'HEAD'), dirty: git(repo, 'status', '--porcelain', '--', 'src', 'workflows', 'package.json', 'bundle', 'index.ts').length > 0 },
    subagents: { repo: subagents, commit: git(subagents, 'rev-parse', 'HEAD'), dirty: git(subagents, 'status', '--porcelain', '--', 'src', 'bundle', 'package.json', 'index.ts').length > 0 },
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
    h4: 'implemented/tests pass; independent review pending',
    h5: 'quality-gate tests pass; independent review pending',
    h6: 'writing workflow updated; full packed/Q15-Q19/N01-N10 candidate matrix pending',
    h7: 'validator updated to 7 managed workflows + Q/N denominator; candidate/preflight evidence incomplete',
  },
  blockers: [
    'H6 full packed candidate matrix (Q15-Q19/N01-N10) not complete',
    'H4/H5 independent review not complete',
    'H7 real-model authorization and candidate evidence not present',
    'H7 independent final review and candidate validator not run',
  ],
};
const out = path.join(outDir, 'candidate-freeze.json');
writeFileSync(out, `${JSON.stringify(freeze, null, 2)}\n`);
console.log(JSON.stringify({ file: out, readiness: freeze.readiness, configDigest, bundleSha256: freeze.pack.workflowBundle.sha256 }, null, 2));
