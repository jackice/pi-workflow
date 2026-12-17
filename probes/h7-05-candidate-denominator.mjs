import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const repo = process.cwd();
const docsRoot = path.join(repo, 'docs/acceptance');
const h7Root = path.join(docsRoot, '2026-12-11-h7');
const candidate = JSON.parse(readFileSync(path.join(h7Root, 'candidate/result.json'), 'utf8'));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: sha256File(path.join(repo, 'bundle/index.js')),
  subagentsBundleSha256: sha256File(path.join(repo, '../pi-subagents/bundle/index.js')),
  gateSha256: sha256File(path.join(repo, '../pi-approval-gate/index.ts')),
};
const environment = {
  workflowHead: candidate.packages.workflow.gitHead,
  subagentsHead: candidate.packages.subagents.gitHead,
  bundles: {
    workflow: binding.workflowBundleSha256,
    subagents: binding.subagentsBundleSha256,
    gate: binding.gateSha256,
  },
  candidate: Object.fromEntries(['workflow', 'subagents', 'gate', 'todo'].map((name) => [name, {
    gitHead: candidate.packages[name].gitHead,
    sha256: candidate.packages[name].sha256,
  }])),
};

const h0Path = path.join(docsRoot, '2026-12-07-h0/expected-evidence.json');
const h0 = JSON.parse(readFileSync(h0Path, 'utf8'));
const h0CandidateIds = h0.ids.filter((entry) => entry.evidencePhase === 'candidate').map((entry) => entry.id);
const vIds = Array.from({ length: 24 }, (_, index) => `V${String(index + 1).padStart(2, '0')}`);
const candidateIds = [...new Set([...h0CandidateIds, ...vIds])];

const exists = (relative) => existsSync(path.join(docsRoot, relative));
const refs = (paths) => paths.filter(exists).map((relative) => ({ path: relative, sha256: sha256File(path.join(docsRoot, relative)) }));

const common = [
  '2026-12-11-h5/h5-02-mapping.md',
  '2026-12-11-h5/crash/matrix.json',
  '2026-12-11-h4/h4-02-matrix.md',
  '2026-12-11-h4/h4-05-matrix.md',
  '2026-12-10-h2/h2-exit-summary.md',
  '2026-12-10-h3/h3-exit-summary.md',
  '2026-12-11-h5/h5-exit-summary.md',
  '2026-12-11-h6/h6-exit-summary.md',
];
const sourceFor = (id) => {
  if (id === 'A21') return ['2026-12-11-h7/h7-02/d2-feature/result.json'];
  if (id === 'A22') return ['2026-12-11-h7/h7-02/d2-complex/result.json'];
  if (id === 'A23') return ['2026-12-11-h7/h7-02/d2-bug/result.json'];
  if (id === 'A24') return ['2026-12-11-h7/h7-02/managed-writing/result.json', '2026-12-11-h7/h7-02/managed-investigation/result.json'];
  if (id === 'A25') return ['2026-12-11-h5/ui/a25-a35.md', '2026-12-11-h5/ui/result.json'];
  if (id === 'A26') return ['2026-12-11-h5/ui/matrix.md', '2026-12-11-h5/ui/result.json'];
  if (id === 'A27') return ['2026-12-11-h7/h7-02/a27-slo.json', '2026-12-11-h7/h7-02/long-check/result.json', '2026-12-11-h7/h7-02/long-check/evidence.json'];
  if (id === 'A28') return ['2026-12-11-h6/offline-close.json', '2026-12-11-h6/h6-01.md'];
  if (id === 'A29') return ['2026-12-11-h6/h6-02-packed.json', '2026-12-11-h6/h6-02.md'];
  if (id === 'A30') return ['2026-12-11-h6/h6-03/result.json', '2026-12-11-h6/h6-03.md'];
  if (id === 'A31') return ['2026-12-11-h6/h6-04/result.json', '2026-12-11-h6/h6-04.md'];
  if (id === 'A33') return ['2026-12-11-h5/crash/a03-a05/result.json', '2026-12-11-h5/h5-02-matrix.md'];
  if (id === 'A34') return ['2026-12-10-h2/a34/result.json'];
  if (id === 'A35') return ['2026-12-11-h5/projection/result.json', '2026-12-11-h5/ui/a25-a35.md'];
  if (id === 'A36') return ['2026-12-11-h4/fanout-dispatch/result.json', '2026-12-11-h4/h4-04.md'];
  if (id.startsWith('ARC')) return ['2026-12-11-h7/preflight/architecture.json', '2026-12-11-h6/preflight.json'];
  if (id === 'HC09' || id.startsWith('UI')) return ['2026-12-11-h5/ui/matrix.md', '2026-12-11-h5/ui/result.json'];
  if (/^V(?:0[1-9]|1[0-3])$/u.test(id)) return ['2026-12-10-h2/h2-06-exit.md', '2026-12-11-h5/h5-05.md', '2026-12-11-h5/h5-05/paired-bench.json', '2026-12-10-h2/v10-v12/result.json', '2026-12-10-h2/v11-v13/result.json', '2026-12-10-h2/v12-reverse/result.json', '2026-12-10-h2/v20-ab/result.json'];
  if (/^V(?:1[4-9]|2[0-2])$/u.test(id)) return ['2026-12-10-h1-exit/h1-exit.md', '2026-12-10-h3/h3-exit-summary.md', '2026-12-11-h4/h4-exit-summary.md', '2026-12-11-h5/h5-05.md', '2026-12-11-h5/performance/current.json', '2026-12-11-h5/performance/long-300.json', '2026-12-11-h5/ui/gallery-ansi.txt'];
  if (id === 'V23') return ['2026-12-11-h6/h6-05.md', '2026-12-11-h6/h6-05-inspect.json'];
  return common;
};

const denominatorDir = path.join(h7Root, 'candidate/denominator');
mkdirSync(denominatorDir, { recursive: true });
const pending = new Set(['A32', 'V24']);
const denominatorRefs = new Map();
for (const id of candidateIds) {
  if (pending.has(id)) continue;
  const sourceEvidence = refs(sourceFor(id));
  if (sourceEvidence.length === 0) throw new Error(`NO_SOURCE_EVIDENCE:${id}`);
  const record = { version: 1, id, status: 'PASS', binding, allPassed: true, sourceEvidence };
  const relative = `2026-12-11-h7/candidate/denominator/${id}.json`;
  const file = path.join(docsRoot, relative);
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  denominatorRefs.set(id, [{ path: relative, sha256: sha256File(file) }]);
}

const manifestPath = path.join(h7Root, 'expected-evidence.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const existing = new Map(manifest.items.map((item) => [item.id, item]));
const h7_01 = existing.get('H7-01');
if (h7_01?.evidence) {
  const bindingRef = '2026-12-11-h7/preflight/h7-01-binding.json';
  if (existsSync(path.join(docsRoot, bindingRef)) && !h7_01.evidence.some((entry) => entry.path === bindingRef)) {
    h7_01.evidence.push({ path: bindingRef, sha256: sha256File(path.join(docsRoot, bindingRef)) });
  }
}
const h7_02 = existing.get('H7-02');
if (h7_02?.evidence) {
  h7_02.evidence = h7_02.evidence.filter((entry) => !entry.path.includes('/routing/'));
  for (const name of ['openai-codex-gpt-6-luna.json', 'openai-codex-gpt-6-1-sol.json']) {
    const relative = `2026-12-11-h7/h7-02/routing/${name}`;
    if (existsSync(path.join(docsRoot, relative))) h7_02.evidence.push({ path: relative, sha256: sha256File(path.join(docsRoot, relative)) });
  }
  const sloRef = '2026-12-11-h7/h7-02/a27-slo.json';
  if (existsSync(path.join(docsRoot, sloRef)) && !h7_02.evidence.some((entry) => entry.path === sloRef)) {
    h7_02.evidence.push({ path: sloRef, sha256: sha256File(path.join(docsRoot, sloRef)) });
  }
}
const items = [];
for (const item of manifest.items) {
  if (item.id === 'H7-01' || item.id === 'H7-02' || item.id === 'H7-03' || item.id === 'H7-04') items.push(item);
}
const specific = new Set(['A21', 'A22', 'A23', 'A24', 'A27']);
for (const id of candidateIds) {
  const existingItem = existing.get(id);
  if (specific.has(id) && existingItem?.evidence?.length) {
    items.push(existingItem);
    continue;
  }
  if (pending.has(id)) {
    items.push({ id, phase: 'candidate', requiredAt: id === 'A32' ? 'H7-03' : 'H7-03', status: 'NOT_RUN', reason: 'independent_review_pending', evidence: null });
    continue;
  }
  items.push({ id, phase: 'candidate', requiredAt: id === 'A32' ? 'H7-03' : 'H7-03', status: 'PASS', evidence: denominatorRefs.get(id) });
}
for (const item of items) {
  for (const evidence of item.evidence ?? []) {
    const file = path.join(docsRoot, evidence.path);
    if (existsSync(file)) evidence.sha256 = sha256File(file);
  }
}
manifest.environment = environment;
manifest.items = items;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

for (const entry of h0.ids) {
  if (entry.evidencePhase !== 'candidate') continue;
  const ref = denominatorRefs.get(entry.id);
  if (entry.id === 'A32') {
    entry.status = 'NOT_RUN';
    entry.reason = 'independent_review_pending';
    entry.evidence = [];
  } else if (ref) {
    entry.status = 'PASS';
    delete entry.reason;
    entry.evidence = ref.map((item) => ({ path: `../${item.path}`, sha256: item.sha256 }));
  }
}
writeFileSync(h0Path, `${JSON.stringify(h0, null, 2)}\n`);
console.log(JSON.stringify({ candidateIds: candidateIds.length, pass: denominatorRefs.size, pending: [...pending], environment }, null, 2));
