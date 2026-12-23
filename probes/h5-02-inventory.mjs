import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const evidence = process.env.H5_CRASH_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-11-h5/crash');
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const candidateBundles = resolveCandidateBundles(repo);
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
mkdirSync(evidence, { recursive: true });
const result = {
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded: candidateBundles.loaded }),
  packages: Object.fromEntries(Object.entries(candidate.packages).map(([name, entry]) => {
    const tarball = path.join(packagesDir, entry.tarball);
    return [name, {
      packageName: entry.packageName,
      version: entry.version,
      gitHead: entry.gitHead,
      tarball: entry.tarball,
      sha256: entry.sha256,
      bytes: existsSync(tarball) ? readFileSync(tarball).length : 0,
      workingTreeDirty: entry.workingTreeDirty,
    }];
  })),
  allClean: candidate.sourceDirty === false && Object.values(candidate.packages).every((entry) => entry.workingTreeDirty === false) && candidateBundles.loaded?.workflow !== undefined,
};
writeFileSync(path.join(evidence, 'inventory.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
if (!result.allClean) process.exitCode = 2;
