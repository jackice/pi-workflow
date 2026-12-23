import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const sha = (file) => existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : undefined;
const verifyImport = (file) => {
  execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(file).href)});`], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
};
const candidatePathFor = (repo) => {
  const convergenceCandidate = path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
  return process.env.H7_CANDIDATE_RESULT ?? (existsSync(convergenceCandidate) ? convergenceCandidate : path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'));
};

export function resolveCandidateBundles(repo) {
  const candidatePath = candidatePathFor(repo);
  const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
  const packagesDir = path.join(path.dirname(candidatePath), 'packages');
  const root = mkdtempSync(path.join(tmpdir(), 'h7-candidate-bundles-'));
  const extracted = {};
  for (const name of ['workflow', 'subagents', 'gate', 'todo']) {
    const meta = candidate.packages?.[name];
    if (meta === undefined) continue;
    const tarball = path.join(packagesDir, meta.tarball);
    if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${name}`);
    const dest = path.join(root, name);
    mkdirSync(dest, { recursive: true });
    execFileSync('tar', ['-xzf', tarball, '-C', dest]);
    const packageDir = path.join(dest, 'package');
    const sourceDir = name === 'workflow' ? repo : name === 'subagents' ? path.resolve(repo, '../pi-subagents') : name === 'gate' ? path.resolve(repo, '../pi-approval-gate') : path.resolve(repo, '../pi-session-todo');
    const nodeModules = path.join(sourceDir, 'node_modules');
    if (existsSync(nodeModules) && !existsSync(path.join(packageDir, 'node_modules'))) symlinkSync(nodeModules, path.join(packageDir, 'node_modules'), 'dir');
    const file = name === 'workflow' || name === 'subagents' ? 'bundle/index.js' : 'index.ts';
    const bundlePath = path.join(packageDir, file);
    const bundleSha = createHash('sha256').update(readFileSync(bundlePath)).digest('hex');
    const expected = meta.files?.[file];
    if (expected !== undefined && expected !== bundleSha) throw new Error(`CANDIDATE_BUNDLE_MISMATCH:${name}:${bundleSha}`);
    verifyImport(bundlePath);
    extracted[name] = { packageDir, bundlePath, bundleSha, tarball, tarballSha: meta.sha256 };
  }
  return {
    candidate, candidatePath, root, packages: extracted,
    workflowBundle: extracted.workflow.bundlePath,
    subagentsBundle: extracted.subagents.bundlePath,
    gateBundle: extracted.gate.bundlePath,
    loaded: {
      workflow: { path: extracted.workflow.bundlePath, sha256: extracted.workflow.bundleSha },
      subagents: { path: extracted.subagents.bundlePath, sha256: extracted.subagents.bundleSha },
      gate: { path: extracted.gate.bundlePath, sha256: extracted.gate.bundleSha },
    },
  };
}

export function candidateBinding(repo, options = {}) {
  const candidatePath = candidatePathFor(repo);
  const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
  const workflow = candidate.packages.workflow;
  const subagents = candidate.packages.subagents;
  const gate = candidate.packages.gate;
  const loaded = options.loaded;
  const loadedFields = loaded === undefined ? {} : {
    ...(loaded.workflow === undefined ? {} : { loadedWorkflowBundle: loaded.workflow.path, loadedWorkflowBundleSha256: loaded.workflow.sha256 }),
    ...(loaded.subagents === undefined ? {} : { loadedSubagentsBundle: loaded.subagents.path, loadedSubagentsBundleSha256: loaded.subagents.sha256 }),
    ...(loaded.gate === undefined ? {} : { loadedGateBundle: loaded.gate.path, loadedGateBundleSha256: loaded.gate.sha256 }),
  };
  return {
    candidateHead: workflow.gitHead,
    workflowTarballSha256: workflow.sha256,
    workflowBundleSha256: workflow.files?.['bundle/index.js'] ?? sha(process.env.H7_WORKFLOW_BUNDLE ?? path.join(repo, 'bundle/index.js')),
    subagentsBundleSha256: subagents.files?.['bundle/index.js'] ?? sha(process.env.H7_SUBAGENTS_BUNDLE ?? path.join(repo, '../pi-subagents/bundle/index.js')),
    gateSha256: gate.files?.['index.ts'] ?? sha(process.env.H7_GATE_BUNDLE ?? path.join(repo, '../pi-approval-gate/index.ts')),
    workflowLoaded: loaded?.workflow !== undefined && options.workflowLoaded !== false,
    ...loadedFields,
  };
}
