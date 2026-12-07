// H0-06 expected-evidence：冻结验收分母与阶段映射；H0 只填写 feasibility 证据，其余 NOT_RUN。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const dir = path.join(repo, 'docs/acceptance/2026-12-07-h0');
const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const evidence = (file) => {
  const full = path.join(repo, 'docs/acceptance/2026-12-07-h0', file);
  const sha256 = createHash('sha256').update(readFileSync(full)).digest('hex');
  return { path: file, sha256 };
};

const env = {
  planSha256: manifest.plan.sha256,
  dotfilesHead: manifest.dotfiles.head,
  pi: manifest.toolchain.pi.version,
  node: manifest.toolchain.node,
  bun: manifest.toolchain.bun,
  git: manifest.toolchain.git,
  os: manifest.toolchain.os,
};

const row = (id, category, phase, status, evidenceFiles = [], note = '', meta = {}) => ({
  id,
  category,
  requiredAt: phase,
  evidencePhase: meta.evidencePhase ?? (phase.startsWith('H0') ? 'feasibility' : 'candidate'),
  owner: meta.owner ?? 'workflow-host',
  fixture: meta.fixture ?? 'host-probe',
  evidenceType: meta.evidenceType ?? ['raw-json', 'events-jsonl', 'command-log'],
  status,
  evidence: evidenceFiles.map(evidence),
  ...(note ? { note } : {}),
});

const hc = [
  row('HC01', 'HostCapability', 'H0-03', 'PARTIAL', ['probes/guard-block-edit-write-bash/result.json', 'probes/parallel-siblings/result.json', 'probes/user-bash-fallthrough/result.json', 'probes/user-bash-operations-intercept/result.json', 'probes/tool-bash-gate-deny/result.json'], 'H0 feasibility；Gate 返回 undefined 为代码+行为推断；审批在途 lease 与无 guard 持久登记在 H2-02'),
  row('HC02', 'HostCapability', 'H0-04', 'PASS', ['probes/sdk-e2e/result.json']),
  row('HC03', 'HostCapability', 'H0-03', 'PARTIAL', ['probes/auto-continue-after-settled/result.json', 'probes/input-block/result.json'], '独立 prompt section 与 20 轮 payload 在 H2/H5'),
  row('HC04', 'HostCapability', 'H0-03', 'PARTIAL', ['probes/settle-continue/result.json', 'probes/settle-continue-invalid/result.json', 'probes/auto-continue-after-settled/result.json', 'probes/no-turn-after-settled/result.json', 'probes/command-waitforidle/result.json', 'probes/plan-command-zero-main-turn/result.json', 'probes/session-new/result.json', 'probes/extension-reload/result.json'], 'abort/retry/compaction、Gate reload、丢 ACK 在 H2/H5'),
  row('HC05', 'HostCapability', 'H0-05', 'PARTIAL', ['probes/check-adapter/result.json'], 'Node/Bun/Python/Rust/Java 已实测；Go NOT_RUN；Maven/Gradle 与报告契约在 H2-03'),
  row('HC06', 'HostCapability', 'H0-04', 'PASS', ['probes/sdk-e2e/result.json']),
  row('HC07', 'HostCapability', 'H0-03', 'PARTIAL', ['probes/session-new/result.json', 'probes/session-clone/result.json'], 'tree/fork/reopen/两进程旧 token 在 H2/H5'),
  row('HC08', 'HostCapability', 'H0-03', 'PARTIAL', ['probes/tool-bash-gate-allow/result.json', 'probes/tool-bash-gate-deny/result.json'], 'LSP/DAP/MCP/codemode 组合顺序在 H2/H5'),
  row('HC09', 'HostCapability', 'H1', 'NOT_RUN', [], '最低支持版本未冻结；1.8.0 已实测'),
  row('HC10', 'HostCapability', 'H0-04', 'PASS', ['probes/sdk-e2e/result.json', 'probes/guard-block-edit-write-bash/result.json'], 'H2 正式 Simple Coding 闭环仍需重测'),
  // §12.5：HC feasibility 与 product 拆条，product 不得用 H0 PASS 填充。
  row('HC01', 'HostCapability', 'H2-02', 'NOT_RUN', [], 'Real Gate product negative matrix', { evidencePhase: 'product', fixture: 'gate-product' }),
  row('HC04', 'HostCapability', 'H2-02', 'NOT_RUN', [], 'Automatic wake + safe boundary on real candidate', { evidencePhase: 'product', fixture: 'gate-product' }),
  row('HC06', 'HostCapability', 'H3-01', 'NOT_RUN', [], 'Managed workspace product', { evidencePhase: 'product', fixture: 'managed-workspace' }),
  row('HC10', 'HostCapability', 'H2-05', 'NOT_RUN', [], 'Simple Coding product loop', { evidencePhase: 'product', fixture: 'coding-simple' }),
];

const aRows = [
  ['A01', 'H1-02'], ['A02', 'H1-03'], ['A03', 'H1-02'], ['A04', 'H1-03'], ['A05', 'H1-02'],
  ['A06', 'H3-01'], ['A07', 'H3-01'], ['A08', 'H3-01'], ['A09', 'H3-01'], ['A10', 'H1-04'],
  ['A11', 'H2-03'], ['A12', 'H2-04'], ['A13', 'H2-03'], ['A14', 'H2-03'], ['A15', 'H2-04'],
  ['A16', 'H2-01'], ['A17', 'H2-01'], ['A18', 'H2-01'], ['A19', 'H2-02'], ['A20', 'H2-02'],
  ['A21', 'H2-04'], ['A22', 'H3-03'], ['A23', 'H3-03'], ['A24', 'H4-01'], ['A25', 'H5-01'],
  ['A26', 'H5-01'], ['A27', 'H5-03'], ['A28', 'H6-01'], ['A29', 'H6-02'], ['A30', 'H6-03'],
  ['A31', 'H6-04'], ['A32', 'H7-03'], ['A33', 'H2-01'], ['A34', 'H2-02'], ['A35', 'H5-01'], ['A36', 'H4-02'],
];
const a = aRows.map(([id, phase]) => row(id, 'Functional', phase, 'NOT_RUN'));
// A30/A32 各有 Candidate 与 Production 两个证据阶段，不得互相替代。
const splitIds = ['A30', 'A32'];
for (const id of splitIds) {
  const base = a.find((entry) => entry.id === id);
  base.evidencePhase = 'candidate';
  base.note = id === 'A32' ? 'Candidate 通过仅放行生产授权' : 'Candidate 证据在 H6-03 关闭';
  a.push({ ...base, requiredAt: 'H7-04', evidencePhase: 'production', evidence: [], status: 'NOT_RUN', note: 'Production 证据在真实用户授权切换后才可关闭' });
}

const arc = Array.from({ length: 25 }, (_, index) => row(`ARC${String(index + 1).padStart(2, '0')}`, 'Architecture', 'H6-03', 'NOT_RUN', [], '最终打包/source graph；H2-01 起逐步复测适用项'));
const ui = Array.from({ length: 15 }, (_, index) => row(`UI${String(index + 1).padStart(2, '0')}`, 'UI', 'H5-01', 'NOT_RUN'));

const document = {
  version: 1,
  generatedAt: new Date().toISOString(),
  environment: env,
  ids: [...hc, ...a, ...arc, ...ui],
};

mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, 'expected-evidence.json'), `${JSON.stringify(document, null, 2)}\n`);
console.log(JSON.stringify({ total: document.ids.length, pass: document.ids.filter((x) => x.status === 'PASS').length, partial: document.ids.filter((x) => x.status === 'PARTIAL').length, notRun: document.ids.filter((x) => x.status === 'NOT_RUN').length }));
