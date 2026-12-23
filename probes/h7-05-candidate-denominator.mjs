import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const repo = process.cwd();
const docsRoot = path.join(repo, 'docs/acceptance');
const h7Root = path.join(docsRoot, '2026-12-11-h7');
const candidate = JSON.parse(readFileSync(path.join(docsRoot, '2026-12-21-h7-convergence/candidate/result.json'), 'utf8'));
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = {
  candidateHead: candidate.packages.workflow.gitHead,
  workflowTarballSha256: candidate.packages.workflow.sha256,
  workflowBundleSha256: candidate.packages.workflow.files['bundle/index.js'],
  subagentsBundleSha256: candidate.packages.subagents.files['bundle/index.js'],
  gateSha256: candidate.packages.gate.files['index.ts'],
  workflowLoaded: true,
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
const hcIds = Array.from({ length: 10 }, (_, index) => `HC${String(index + 1).padStart(2, '0')}`);
const candidateIds = [...new Set([...h0CandidateIds, ...hcIds, ...vIds])];

const exists = (relative) => existsSync(path.join(docsRoot, relative));
const refs = (paths, required = false) => {
  if (required) for (const relative of paths) if (!exists(relative)) throw new Error(`SOURCE_EVIDENCE_MISSING:${relative}`);
  return paths.filter(exists).map((relative) => ({ path: relative, sha256: sha256File(path.join(docsRoot, relative)) }));
};

const refreshed = '2026-12-21-h7-03/refreshed';
const h7Evidence = '2026-12-21-h7-02';
const h7ConflictExcluded = `${h7Evidence}/host-conflict/result.json`;
const common = [
  '2026-12-11-h5/h5-02-mapping.md',
  `${refreshed}/2026-12-11-h5/crash/matrix.json`,
  '2026-12-11-h4/h4-02-matrix.md',
  '2026-12-11-h4/h4-05-matrix.md',
  '2026-12-10-h2/h2-exit-summary.md',
  '2026-12-10-h3/h3-exit-summary.md',
  '2026-12-11-h5/h5-exit-summary.md',
  '2026-12-11-h6/h6-exit-summary.md',
];
const sourceForRaw = (id) => {
  if (id === 'A01') return [`${refreshed}/2026-12-10-h2/v10-v12/result.json`, `${refreshed}/2026-12-11-h5/crash/a03-a05/result.json`, `${refreshed}/2026-12-11-h4/fanout-dispatch/result.json`];
  if (id === 'A02') return [`${refreshed}/2026-12-11-h5/crash/h1-parent-crash/result.json`, `${refreshed}/2026-12-11-h5/crash/combined/h1/result.json`, `${refreshed}/2026-12-10-h2/v11-v13/result.json`];
  if (id === 'A03') return [`${refreshed}/2026-12-11-h5/crash/a03-a05/result.json`, `${refreshed}/2026-12-11-h5/crash/combined/result.json`, `${refreshed}/2026-12-11-h6/h6-02-packed.json`];
  if (id === 'A04') return [`${refreshed}/2026-12-11-h5/crash/h1-parent-crash/result.json`, `${refreshed}/2026-12-11-h5/crash/a23-packed/result.json`, `${refreshed}/2026-12-10-h2/v12-reverse/result.json`];
  if (id === 'A05') return [`${refreshed}/2026-12-11-h5/crash/a03-a05/result.json`, `${refreshed}/2026-12-11-h5/crash/two-runtime/result.json`];
  if (id === 'A06') return [`${refreshed}/2026-12-11-h5/crash/workspace/result.json`, `${refreshed}/2026-12-10-h2/v10-v12/result.json`];
  if (id === 'A07') return [`${refreshed}/2026-12-11-h5/crash/two-runtime/result.json`, `${refreshed}/2026-12-11-h5/crash/workspace/result.json`, `${refreshed}/2026-12-10-h2/v12-reverse/result.json`];
  if (id === 'A08') return [`${refreshed}/2026-12-11-h5/crash/workspace/result.json`, `${refreshed}/2026-12-11-h5/crash/two-runtime/result.json`];
  if (id === 'A09') return [`${refreshed}/2026-12-11-h5/crash/managed-check/result.json`, `${refreshed}/2026-12-11-h5/crash/combined/result.json`];
  if (id === 'A10') return [`${h7Evidence}/managed-writing/result.json`, `${h7Evidence}/abnormal/result.json`, `${refreshed}/2026-12-10-h2/v10-v12/result.json`];
  if (id === 'A11') return [`${h7Evidence}/hc-host/result.json`, `${h7Evidence}/hc-gate-negatives/result.json`, `${h7Evidence}/abnormal/result.json`];
  if (id === 'A12') return [`${h7Evidence}/long-check/result.json`, `${h7Evidence}/hc-gate-negatives/result.json`, `${refreshed}/2026-12-10-h2/v11-v13/result.json`];
  if (id === 'A13') return [`${h7Evidence}/hc05-check-runner/result.json`, `${refreshed}/2026-12-11-h5/crash/a03-a05/result.json`, `${refreshed}/2026-12-10-h2/v10-v12/result.json`];
  if (id === 'A14') return [`${h7Evidence}/hc05-check-runner/result.json`, `${h7Evidence}/a24-matrix/result.json`];
  if (id === 'A15') return [`${h7Evidence}/host-dual-pass/result.json`, `${h7Evidence}/dual-pass/result.json`, `${h7Evidence}/long-check/result.json`];
  if (id === 'A16') return [`${refreshed}/2026-12-11-h5/crash/combined/result.json`, `${refreshed}/2026-12-11-h5/crash/managed-check/result.json`, `${refreshed}/2026-12-10-h2/v11-v13/result.json`];
  if (id === 'A17') return [`${refreshed}/2026-12-11-h5/crash/combined/result.json`, `${refreshed}/2026-12-11-h5/crash/combined/h1/result.json`, `${refreshed}/2026-12-11-h6/h6-04/result.json`];
  if (id === 'A18') return [`${h7Evidence}/a24-matrix/result.json`, `${refreshed}/2026-12-10-h2/v11-v13/result.json`];
  if (id === 'A19') return [`${h7Evidence}/hc02-controls/result.json`, `${refreshed}/2026-12-10-h2/v12-reverse/result.json`, `${refreshed}/2026-12-10-h2/v20-ab/result.json`];
  if (id === 'A20') return [`${h7Evidence}/chat-plan/result.json`, `${refreshed}/2026-12-10-h2/v11-v13/result.json`, `${refreshed}/2026-12-10-h2/v12-reverse/result.json`, `${h7Evidence}/managed-investigation/result.json`];
  if (id === 'A21') return [`${h7Evidence}/d2-feature/result.json`];
  if (id === 'A22') return [`${h7Evidence}/d2-complex/result.json`, `${h7Evidence}/sdd-host-evidence/result.json`];
  if (id === 'A23') return [`${h7Evidence}/a23-pack/result.json`, `${h7Evidence}/d2-bug/result.json`, `${h7Evidence}/a23-scope/result.json`];
  if (id === 'A24') return [`${h7Evidence}/complex-variant/result.json`, `${h7Evidence}/d2-feature/result.json`, `${h7Evidence}/d2-complex/result.json`, `${h7Evidence}/d2-bug/result.json`, `${h7Evidence}/managed-writing/result.json`, `${h7Evidence}/managed-investigation/result.json`];
  if (id === 'A25') return ['2026-12-11-h5/ui/a25-a35.md', `${refreshed}/2026-12-11-h5/ui/result.json`];
  if (id === 'A26') return ['2026-12-11-h5/ui/matrix.md', `${refreshed}/2026-12-11-h5/ui/result.json`];
  if (id === 'A27') return [`${h7Evidence}/a27-pi-slo/result.json`, `${h7Evidence}/long-check/result.json`, `${h7Evidence}/long-check/evidence.json`];
  if (id === 'A28') return [`${refreshed}/2026-12-11-h6/offline-close.json`, '2026-12-11-h6/h6-01.md'];
  if (id === 'A29') return [`${refreshed}/2026-12-11-h6/h6-02-packed.json`, '2026-12-11-h6/h6-02.md'];
  if (id === 'A30') return [`${h7Evidence}/a30-candidate/result.json`];
  if (id === 'A31') return [`${refreshed}/2026-12-11-h6/h6-04/result.json`, '2026-12-11-h6/h6-04.md'];
  if (id === 'A33') return [`${refreshed}/2026-12-11-h5/crash/a03-a05/result.json`, '2026-12-11-h5/h5-02-matrix.md'];
  if (id === 'A34') return [`${refreshed}/2026-12-10-h2/a34/result.json`];
  if (id === 'A35') return [`${refreshed}/2026-12-11-h5/projection/result.json`, '2026-12-11-h5/ui/a25-a35.md'];
  if (id === 'A36') return [`${refreshed}/2026-12-11-h4/fanout-dispatch/result.json`, '2026-12-11-h4/h4-04.md'];
  if (id.startsWith('ARC')) return ['2026-12-11-h7/preflight/architecture.json', `${refreshed}/2026-12-11-h6/preflight.json`];
  if (id === 'HC01') return [`${h7Evidence}/hc-host/result.json`, `${h7Evidence}/hc-gate-negatives/result.json`, `${h7Evidence}/abnormal/result.json`, `${h7Evidence}/host-dual-pass/result.json`];
  if (id === 'HC02') return [`${h7Evidence}/hc02-controls/result.json`, `${h7Evidence}/hc-host/result.json`, `${h7Evidence}/host-dual-pass/result.json`, `${h7Evidence}/managed-writing/result.json`];
  if (id === 'HC03') return [`${h7Evidence}/hc03-payload/result.json`, `${h7Evidence}/chat-plan/result.json`, `${h7Evidence}/long-check/result.json`];
  if (id === 'HC04') return [`${h7Evidence}/hc-host/result.json`, `${h7Evidence}/hc-gate-negatives/result.json`, `${h7Evidence}/long-check/result.json`, `${h7Evidence}/abnormal/result.json`];
  if (id === 'HC05') return [`${h7Evidence}/hc05-check-runner/result.json`, `${h7Evidence}/managed-writing/result.json`];
  if (id === 'HC06') return [`${h7Evidence}/d2-feature/result.json`, `${h7Evidence}/d2-complex/result.json`, `${h7Evidence}/managed-writing/result.json`, `${h7Evidence}/annotate-auto-complex/result.json`];
  if (id === 'HC07') return [`${h7Evidence}/hc-host/result.json`, `${h7Evidence}/hc-gate-negatives/result.json`, `${h7Evidence}/hc02-controls/result.json`, `${h7Evidence}/host-dual-pass/result.json`, `${h7Evidence}/long-check/result.json`];
  if (id === 'HC08') return [`${h7Evidence}/hc-host/result.json`, `${h7Evidence}/host-dual-pass/result.json`];
  if (id === 'HC09') return [`${h7Evidence}/hc09-version/result.json`, '2026-12-11-h7/preflight/architecture.json', '2026-12-11-h7/preflight/h7-01-binding.json', '2026-12-11-h7/preflight/performance.json'];
  if (id === 'HC10') return [`${h7Evidence}/d2-feature/result.json`, `${h7Evidence}/d2-bug/result.json`, `${h7Evidence}/managed-writing/result.json`];
  if (id.startsWith('UI')) return ['2026-12-11-h5/ui/matrix.md', `${refreshed}/2026-12-11-h5/ui/result.json`];
  if (id === 'V01') return [`${refreshed}/2026-12-10-h2/v20-ab/result.json`, `${refreshed}/2026-12-11-h5/h5-05/paired-bench.json`, `${h7Evidence}/chat-plan/result.json`];
  if (id === 'V02') return [`${h7Evidence}/a24-matrix/result.json`];
  if (id === 'V03') return [`${h7Evidence}/chat-plan/result.json`];
  if (id === 'V04') return [`${refreshed}/2026-12-11-h4/project-trust/result.json`];
  if (id === 'V05') return [`${h7Evidence}/a24-matrix/result.json`];
  if (id === 'V06') return [`${h7Evidence}/a24-matrix/result.json`];
  if (id === 'V07') return [`${h7Evidence}/a24-matrix/result.json`];
  if (id === 'V08') return [`${refreshed}/2026-12-11-h4/project-trust/result.json`, `${h7Evidence}/a24-matrix/result.json`];
  if (id === 'V09') return [`${h7Evidence}/chat-plan/result.json`];
  if (id === 'V10') return [`${refreshed}/2026-12-10-h2/v10-v12/result.json`];
  if (id === 'V11') return [`${refreshed}/2026-12-10-h2/v11-v13/result.json`];
  if (id === 'V12') return [`${refreshed}/2026-12-10-h2/v12-reverse/result.json`];
  if (id === 'V13') return [`${refreshed}/2026-12-10-h2/v11-v13/result.json`, `${h7Evidence}/chat-plan/result.json`];
  if (id === 'V14') return [`${refreshed}/2026-12-11-h4/fanout-dispatch/result.json`, `${h7Evidence}/a24-matrix/result.json`];
  if (id === 'V15') return [`${h7Evidence}/a23-scope/result.json`, `${h7Evidence}/a24-matrix/result.json`, `${h7Evidence}/managed-writing/result.json`];
  if (id === 'V16') return [`${h7Evidence}/hc02-controls/result.json`, `${refreshed}/2026-12-10-h2/v12-reverse/result.json`, `${h7Evidence}/hc-host/result.json`];
  if (id === 'V17') return [`${h7Evidence}/host-dual-pass/result.json`, `${h7Evidence}/dual-pass/result.json`, `${h7Evidence}/dual-conflict/result.json`, `${h7Evidence}/long-check/result.json`, `${h7Evidence}/annotate-auto-complex/result.json`, `${h7Evidence}/sdd-host-evidence/result.json`];
  if (id === 'V18') return [`${refreshed}/2026-12-10-h2/v11-v13/result.json`, `${refreshed}/2026-12-10-h2/a34/result.json`, `${h7Evidence}/hc-host/result.json`, `${h7Evidence}/hc02-controls/result.json`];
  if (id === 'V19') return [`${h7Evidence}/a24-matrix/result.json`, `${h7Evidence}/d2-feature/result.json`, `${h7Evidence}/d2-bug/result.json`, `${h7Evidence}/d2-complex/result.json`, `${h7Evidence}/managed-writing/result.json`, `${h7Evidence}/managed-investigation/result.json`];
  if (id === 'V20') return [`${refreshed}/2026-12-10-h2/v20-ab/result.json`, `${h7Evidence}/chat-plan/result.json`, `${h7Evidence}/a27-slo.json`, `${h7Evidence}/a27-pi-slo/result.json`, `${h7Evidence}/long-check/result.json`];
  if (id === 'V21') return [`${refreshed}/2026-12-11-h5/ui/result.json`, `${refreshed}/2026-12-11-h5/projection/result.json`];
  if (id === 'V22') return [`${refreshed}/2026-12-11-h5/performance/current.json`, `${refreshed}/2026-12-11-h5/performance/long-300.json`, `${h7Evidence}/long-check/result.json`, `${h7Evidence}/a27-slo.json`, `${h7Evidence}/a27-pi-slo/result.json`];
  if (/^V(?:1[4-9]|2[0-2])$/u.test(id)) return ['2026-12-10-h1-exit/h1-exit.md', '2026-12-10-h3/h3-exit-summary.md', '2026-12-11-h4/h4-exit-summary.md', '2026-12-11-h5/h5-05.md', `${refreshed}/2026-12-11-h5/performance/current.json`, `${refreshed}/2026-12-11-h5/performance/long-300.json`, '2026-12-11-h5/ui/gallery-ansi.txt'];
  if (id === 'V23') return [`${refreshed}/2026-12-11-h6/offline-close.json`, '2026-12-11-h6/h6-05.md'];
  return common;
};
const sourceFor = (id) => sourceForRaw(id).filter((relative) => relative.endsWith('.json') && relative !== h7ConflictExcluded);
const feasibilityFor = (id) => {
  if (id === 'HC01') return ['2026-12-08-h0-v251/probes/guard-block-edit-write-bash/result.json', '2026-12-08-h0-v251/probes/parallel-siblings/result.json', '2026-12-08-h0-v251/probes/user-bash-fallthrough/result.json', '2026-12-08-h0-v251/probes/user-bash-lease-blocked/result.json', '2026-12-08-h0-v251/probes/tool-bash-gate-allow/result.json', '2026-12-08-h0-v251/probes/tool-bash-gate-deny/result.json', '2026-12-08-h0-v251/probes/tool-bash-lease-blocked/result.json', '2026-12-08-h0-v251/probes/user-bash-operations-intercept/result.json', '2026-12-08-h0-v251/probes/plan-command-zero-main-turn/result.json'];
  if (id === 'HC02') return ['2026-12-07-h0/probes/sdk-e2e/result.json', '2026-12-10-h1-exit/real/result.json', '2026-12-10-h1-exit/controls/result.json'];
  if (id === 'HC03') return ['2026-12-10-h2/a34/result.json'];
  if (id === 'HC04') return ['2026-12-08-h0-v251/probes/auto-continue-after-settled/result.json', '2026-12-08-h0-v251/probes/no-turn-after-settled/result.json', '2026-12-08-h0-v251/probes/settle-continue/result.json', '2026-12-08-h0-v251/probes/settle-continue-invalid/result.json', '2026-12-08-h0-v251/probes/input-block/result.json', '2026-12-08-h0-v251/probes/command-waitforidle/result.json', '2026-12-10-h2/gate-reload/result.json', '2026-12-10-h2/holder-loss/result.json', '2026-12-10-h2/gate-lease/result.json', '2026-12-10-h2/gate-recover/result.json', '2026-12-10-h2/packed-plan/result.json', '2026-12-10-h2/packed-plan-reopen/result.json'];
  if (id === 'HC05') return ['2026-12-08-h0-v251/probes/check-adapter/result.json', '2026-12-08-h0-v251/probes/check-go/result.json', '2026-12-08-h0-v251/probes/regression-binding/result.json'];
  if (id === 'HC06') return ['2026-12-07-h0/probes/sdk-e2e/result.json', '2026-12-08-h0-v251/probes/session-clone/result.json'];
  if (id === 'HC07') return ['2026-12-08-h0-v251/probes/session-new/result.json', '2026-12-08-h0-v251/probes/session-clone/result.json', '2026-12-08-h0-v251/probes/extension-reload/result.json', '2026-12-10-h2/a19-fork/result.json', '2026-12-10-h2/a19-two-process/result.json', '2026-12-10-h2/a19-compact/result.json'];
  if (id === 'HC08') return ['2026-12-08-h0-v251/probes/extension-reload/result.json', '2026-12-08-h0-v251/probes/ui-inventory/result.json', '2026-12-11-h4/capabilities/result.json'];
  if (id === 'HC09') return ['2026-12-11-h5/ui/matrix.md', '2026-12-11-h5/ui/result.json'];
  if (id === 'HC10') return ['2026-12-08-h0-v251/probes/guard-block-edit-write-bash/result.json', '2026-12-10-h2/packed-e2e/result.json'];
  return [];
};
const expectedBindingFile = path.join(docsRoot, '2026-12-11-h7/preflight/h7-01-binding.json');
const expectedBinding = existsSync(expectedBindingFile) ? JSON.parse(readFileSync(expectedBindingFile, 'utf8'))?.binding : undefined;
const hasCandidateBinding = (relative) => {
  if (!relative.endsWith('.json')) return false;
  try {
    const body = JSON.parse(readFileSync(path.join(docsRoot, relative), 'utf8'));
    const head = typeof body?.binding?.candidateHead === 'string' ? body.binding.candidateHead : undefined;
    if (head !== candidate.packages.workflow.gitHead) return false;
    if (body?.binding?.workflowLoaded !== true) return false;
    if (body?.binding?.workflowTarballSha256 !== candidate.packages.workflow.sha256) return false;
    if (typeof expectedBinding?.workflowBundleSha256 === 'string' && body?.binding?.workflowBundleSha256 !== expectedBinding.workflowBundleSha256) return false;
    return true;
  } catch { return false; }
};

const denominatorDir = path.join(h7Root, 'candidate/denominator');
mkdirSync(denominatorDir, { recursive: true });
const pending = new Set(['A32', 'V24']);
const denominatorRefs = new Map();
const denominatorStatus = new Map();
const sourceOk = (ref) => {
  if (!ref.path.endsWith('.json')) return true;
  try {
    const body = JSON.parse(readFileSync(path.join(docsRoot, ref.path), 'utf8'));
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return true;
    if (body.allPassed === false || body.ok === false || body.pass === false || body.status === 'FAIL' || body.status === 'NOT_RUN') return false;
    if (body.readyForMigration === false || body.apply === false) return false;
    if (typeof body.passed === 'number' && typeof body.total === 'number' && (body.total <= 0 || body.passed !== body.total)) return false;
    if (Array.isArray(body.blockers) && body.blockers.length > 0) return false;
    if (Array.isArray(body.errors) && body.errors.length > 0) return false;
    if (Array.isArray(body.metrics) && body.metrics.some((metric) => metric?.pass === false)) return false;
    if (body.comparison && typeof body.comparison === 'object' && body.comparison.ok === false) return false;
    if (body.checks !== undefined && typeof body.checks === 'object' && !Array.isArray(body.checks) && Object.values(body.checks).every((value) => typeof value === 'boolean') && Object.values(body.checks).some((value) => value === false)) return false;
    const inspection = body.inspection;
    if (inspection && typeof inspection === 'object') {
      if (inspection.canUpgrade === false || inspection.noop === false) return false;
      if (Array.isArray(inspection.blockers) && inspection.blockers.length > 0) return false;
    }
    return true;
  } catch { return false; }
};
for (const id of candidateIds) {
  if (pending.has(id)) continue;
  const sourceEvidence = refs(sourceFor(id), true);
  if (sourceEvidence.length === 0) throw new Error(`NO_SOURCE_EVIDENCE:${id}`);
  const feasibilityEvidence = refs(feasibilityFor(id));
  const candidateBound = sourceEvidence.every((entry) => hasCandidateBinding(entry.path));
  const passed = sourceEvidence.every(sourceOk) && candidateBound;
  denominatorStatus.set(id, passed ? 'PASS' : 'FAIL');
  const record = { version: 1, id, status: passed ? 'PASS' : 'FAIL', binding, allPassed: passed, candidateBound, sourceEvidence, ...(feasibilityEvidence.length > 0 ? { feasibilityEvidence } : {}) };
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
  if (existsSync(path.join(docsRoot, bindingRef))) {
    try {
      const bindingRecord = JSON.parse(readFileSync(path.join(docsRoot, bindingRef), 'utf8'));
      for (const artifact of bindingRecord.artifacts ?? []) {
        if (typeof artifact.path === 'string' && !h7_01.evidence.some((entry) => entry.path === artifact.path)) {
          h7_01.evidence.push({ path: artifact.path, sha256: sha256File(path.join(docsRoot, artifact.path)) });
        }
      }
    } catch { /* validator 会报告 binding JSON 错误 */ }
  }
}
const h7_02 = existing.get('H7-02');
if (h7_02?.evidence) {
  h7_02.evidence = h7_02.evidence.filter((entry) => entry.path !== '2026-12-21-h7-convergence/model-authorization.md');
  for (const name of ['openai-codex-gpt-6-luna.json', 'openai-codex-gpt-6-1-sol.json']) {
    const relative = `${h7Evidence}/routing/${name}`;
    if (existsSync(path.join(docsRoot, relative)) && !h7_02.evidence.some((entry) => entry.path === relative)) {
      h7_02.evidence.push({ path: relative, sha256: sha256File(path.join(docsRoot, relative)) });
    }
  }
  for (const relative of [`${h7Evidence}/a27-slo.json`, `${h7Evidence}/a27-runtime.json`, `${h7Evidence}/annotate-auto-complex/result.json`, `${h7Evidence}/sdd-host-evidence/result.json`, '2026-12-21-h7-02/model-authorization.json']) {
    if (existsSync(path.join(docsRoot, relative)) && !h7_02.evidence.some((entry) => entry.path === relative)) {
      h7_02.evidence.push({ path: relative, sha256: sha256File(path.join(docsRoot, relative)) });
    }
  }
}
const items = [];
for (const item of manifest.items) {
  if (item.id === 'H7-01' || item.id === 'H7-02' || item.id === 'H7-03' || item.id === 'H7-04') items.push(item);
}
for (const id of candidateIds) {
  if (pending.has(id)) {
    items.push({ id, phase: 'candidate', requiredAt: id === 'A32' ? 'H7-03' : 'H7-03', status: 'NOT_RUN', reason: 'independent_review_pending', evidence: null });
    continue;
  }
  const status = denominatorStatus.get(id) ?? 'FAIL';
  items.push({ id, phase: 'candidate', requiredAt: id === 'A32' ? 'H7-03' : 'H7-03', status, evidence: denominatorRefs.get(id) });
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
    entry.status = denominatorStatus.get(entry.id) ?? 'FAIL';
    if (entry.status === 'PASS') delete entry.reason;
    else entry.reason = 'source_evidence_failed';
    entry.evidence = ref.map((item) => ({ path: `../${item.path}`, sha256: item.sha256 }));
  }
}
writeFileSync(h0Path, `${JSON.stringify(h0, null, 2)}\n`);
console.log(JSON.stringify({ candidateIds: candidateIds.length, pass: denominatorRefs.size, pending: [...pending], environment }, null, 2));
