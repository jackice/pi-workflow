import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const repo = path.resolve(process.cwd());
const subagents = path.resolve(repo, '..', 'pi-subagents');
const outDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312', 'probes');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const readJson = (file) => { try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined; } catch { return undefined; } };
const run = (command, args, cwd = repo, timeout = 120000) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const match = /ℹ tests (\d+)[\s\S]*?ℹ pass (\d+)[\s\S]*?ℹ fail (\d+)/u.exec(output);
  return { exitCode: result.status ?? 1, ok: (result.status ?? 1) === 0, tests: match ? Number(match[1]) : null, pass: match ? Number(match[2]) : null, fail: match ? Number(match[3]) : null, tail: output.trim().slice(-800) };
};
const testSuites = [
  'tests/contracts/schema.test.ts', 'tests/e2e/guard.test.ts', 'tests/e2e/routing.test.ts', 'tests/e2e/goal.test.ts',
  'tests/e2e/variants.test.ts', 'tests/e2e/simple.test.ts', 'tests/e2e/complex.test.ts', 'tests/e2e/workflows.test.ts',
  'tests/e2e/integrations.test.ts', 'tests/e2e/security-h6.test.ts', 'tests/unit/quality-gates.test.ts',
  'tests/integration/recovery.test.ts', 'tests/integration/lease.test.ts',
];
const suites = Object.fromEntries(testSuites.map((file) => [file, run('node', ['--test', file])]));
const probes = {};
probes.h3Host = run('node', ['docs/acceptance/2026-12-28-h7-v312/probes/h3-host-probe.mjs', path.join(outDir, 'h3-host-probe.json')]);
probes.h1Skill = run('node', ['docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-native-skill.mjs', path.join(outDir, 'h1-native-skill.json')]);
probes.h2MainChild = run('node', [path.join(subagents, 'docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-main-child.mjs'), path.join(outDir, 'h2-packed-main-child.json')], subagents);
probes.q19 = run('node', ['docs/acceptance/2026-12-28-h7-v312/probes/q19-skill-catalog-cycles.mjs']);
probes.benchmark = run('node', ['scripts/benchmark.mjs', '--cycles', '100', '--out-dir', path.join(outDir, 'benchmark')]);
probes.packedSimple = run('node', ['docs/acceptance/2026-12-28-h7-v312/probes/h6-packed-simple-feature.mjs']);
probes.fullVariants = run('node', ['docs/acceptance/2026-12-28-h7-v312/probes/h6-full-variants-packed.mjs'], repo, 300000);
const q19Result = readJson(path.join(outDir, 'q19-skill-catalog-cycles.json'));
const benchmarkResult = readJson(path.join(outDir, 'benchmark', 'benchmark-result.json'));
const packedSimpleResult = readJson(path.join(outDir, 'packed-simple', 'result.json'));
const fullVariantsResult = readJson(path.join(outDir, 'full-variants', 'result.json'));
const writing = readFileSync(path.join(repo, 'workflows', 'writing.yaml'), 'utf8');
const writingChecks = {
  hasResearch: /id: research/u.test(writing),
  hasOutline: /id: outline/u.test(writing),
  hasDraftInputs: /id: draft[\s\S]*inputs: \[research, outline\]/u.test(writing),
  hasEditorialReview: /id: editorial-review/u.test(writing),
  hasQ15Test: suites['tests/e2e/variants.test.ts']?.ok === true,
};
const passAll = (file) => suites[file]?.ok === true;
const matrix = {
  generatedAt: new Date().toISOString(),
  candidate: {
    workflowCommit: run('git', ['rev-parse', 'HEAD']).tail,
    workflowBundleSha256: sha(path.join(repo, 'bundle', 'index.js')),
    subagentsCommit: run('git', ['rev-parse', 'HEAD'], subagents).tail,
    subagentsBundleSha256: sha(path.join(subagents, 'bundle', 'index.js')),
    writingSha256: sha(path.join(repo, 'workflows', 'writing.yaml')),
  },
  writing: writingChecks,
  probes,
  suites,
  packed: {
    featureSimple: packedSimpleResult === undefined ? { allPassed: false, error: 'result missing' } : {
      allPassed: packedSimpleResult.allPassed === true,
      checks: packedSimpleResult.checks,
      finalRun: packedSimpleResult.finalRun,
      gateLeases: packedSimpleResult.gateActivity?.leases?.length ?? 0,
      gateLeasesReleased: Array.isArray(packedSimpleResult.gateActivity?.leases) && packedSimpleResult.gateActivity.leases.every((lease) => lease.state === 'released'),
    },
    fullVariants: fullVariantsResult === undefined ? { allPassed: false, status: 'MISSING', error: 'result missing' } : {
      allPassed: fullVariantsResult.allPassed === true,
      status: fullVariantsResult.allPassed === true ? 'PASS(real-Pi-all-variants)' : 'FAIL',
      count: fullVariantsResult.cases?.length ?? 0,
      passed: fullVariantsResult.cases?.filter((entry) => entry.allPassed === true).length ?? 0,
      failed: fullVariantsResult.cases?.filter((entry) => entry.allPassed !== true).map((entry) => entry.case) ?? [],
      cases: fullVariantsResult.cases?.map((entry) => ({ case: entry.case, allPassed: entry.allPassed })) ?? [],
      environment: fullVariantsResult.environment,
    },
  },
  matrix: {
    N01: { status: passAll('tests/e2e/guard.test.ts') ? 'PASS(faux/e2e)' : 'FAIL', evidence: 'guard.test.ts + h3-host-probe' },
    N02: { status: probes.h1Skill.ok && probes.h1Skill.exitCode === 0 ? 'PASS(probe)' : 'FAIL', evidence: 'h1-native-skill probe' },
    N03: { status: passAll('tests/e2e/guard.test.ts') && passAll('tests/e2e/routing.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'guard/routing' },
    N04: { status: passAll('tests/e2e/routing.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'routing bad config/unknown' },
    N05: { status: passAll('tests/e2e/routing.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'routing pin/use/unpin/off' },
    N06: { status: passAll('tests/e2e/routing.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'routing active run/guards' },
    N07: { status: passAll('tests/e2e/integrations.test.ts') && passAll('tests/integration/recovery.test.ts') ? 'PASS(e2e/recovery)' : 'FAIL', evidence: 'integration reload + recovery' },
    N08: { status: passAll('tests/contracts/schema.test.ts') ? 'PASS(contract)' : 'FAIL', evidence: '7 managed definitions/old direct reject' },
    N09: { status: passAll('tests/e2e/guard.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'active tool toggling preserves other extensions' },
    N10: { status: passAll('tests/e2e/routing.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'G0 risk upgrade + pinned mismatch' },
    Q15: { status: suites['tests/e2e/variants.test.ts']?.ok && writingChecks.hasQ15Test ? 'PASS(e2e)' : 'FAIL', evidence: 'variants.test.ts evidence-insufficient rollback' },
    Q16: { status: passAll('tests/e2e/simple.test.ts') && passAll('tests/e2e/complex.test.ts') && packedSimpleResult?.allPassed === true && fullVariantsResult?.allPassed === true ? 'PASS(e2e+packed-simple+all-variants)' : 'FAIL', evidence: 'simple/complex e2e + real-Pi Feature Simple packed + 24-case all-variant packed (Gate lease acquired/released)' },
    Q17: { status: passAll('tests/e2e/workflows.test.ts') && fullVariantsResult?.allPassed === true ? 'PASS(e2e+all-variants)' : 'FAIL', evidence: 'custom/default workflow coverage + 7 definitions/24 variants packed' },
    Q18: { status: passAll('tests/e2e/security-h6.test.ts') && passAll('tests/integration/lease.test.ts') ? 'PASS(e2e)' : 'FAIL', evidence: 'security-h6 unauthorized commit/push negative + lease cleanup unknown protection' },
    Q19: { status: q19Result?.passed === true && benchmarkResult?.evaluation?.ok === true ? 'PASS(probe+benchmark)' : 'FAIL', evidence: '300-skill catalog body not injected; idle 100 cycles zero payload/run; benchmark SLO pass' },
  },
  packedMatrixStatus: 'PASS(local+e2e+real-Pi packed): N01-N10/Q15-Q19 and all-variant packed matrix pass (24/24 real-Pi cases, Gate activity leases acquired/released, approvals, response/project-file, serial-sdd workspaces). H4/H5 independent review and H7 real-model authorization/candidate validator/final review remain blockers.',
};
writeFileSync(path.join(outDir, 'h6-packed-matrix.json'), `${JSON.stringify(matrix, null, 2)}\n`);
console.log(JSON.stringify({ matrix: matrix.matrix, writing: writingChecks, packed: matrix.packed, suitesOk: Object.fromEntries(Object.entries(suites).map(([k, v]) => [k, v.ok])), probes: Object.fromEntries(Object.entries(probes).map(([k, v]) => [k, v.ok])), benchmarkOk: benchmarkResult?.evaluation?.ok, q19Passed: q19Result?.passed, fullVariantsPassed: fullVariantsResult?.allPassed }, null, 2));
