import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const candidateBundles = resolveCandidateBundles(repo);
const packageRoot = candidateBundles.packages.workflow.packageDir;
const { bundledWorkflowsV2, registryManagedDefaults } = await import(path.join(packageRoot, 'src/playbooks/defaults-v2.ts'));
const { PlaybookRegistry } = await import(path.join(packageRoot, 'src/playbooks/schema.ts'));
const { builtinPlaybooks } = await import(path.join(packageRoot, 'src/playbooks/builtin.ts'));
const { WorkflowRegistryV2, CHAT_DIRECT, TRANSLATE_DIRECT, autoWorkflowId } = await import(path.join(packageRoot, 'src/registry/v2.ts'));
const { loadWorkflowDirectory, loadWorkflowDirectories } = await import(path.join(packageRoot, 'src/playbooks/loader.ts'));
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'a24-matrix');
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });

const workflows = bundledWorkflowsV2();
const catalog = workflows.map((workflow) => ({
  id: workflow.id,
  kind: workflow.kind,
  variants: workflow.kind === 'managed' ? Object.keys(workflow.variants).sort() : [],
  evidenceKinds: (workflow.evidence ?? []).map((entry) => entry.kind).sort(),
}));
const managedDefaults = registryManagedDefaults();
const playbooks = new PlaybookRegistry(builtinPlaybooks());
const registry = new WorkflowRegistryV2({ playbooks, directs: [CHAT_DIRECT, TRANSLATE_DIRECT], managed: managedDefaults });
const managedSelections = [];
for (const entry of managedDefaults) {
  const selected = registry.select({ selection: { kind: 'explicit', workflowId: `${entry.id}` }, goal: 'fixture' });
  for (const risk of ['simple', 'standard', 'complex']) {
    const playbook = playbooks.selectVariant({ mode: selected.kind === 'managed' ? selected.definition.playbook.mode : 'coding', playbook: entry.id, risk });
    managedSelections.push({ workflowId: entry.id, risk, kind: 'managed', playbookId: playbook.id });
  }
}
const directSelections = ['chat', 'translate'].map((workflowId) => {
  const selected = registry.select({ selection: { kind: 'explicit', workflowId }, goal: 'hello' });
  return { workflowId, kind: selected.kind, id: selected.kind === 'direct' ? selected.definition.id : undefined };
});
const autoCases = [
  ['refactor the parser module', 'refactoring'],
  ['optimize performance and benchmark latency', 'performance'],
  ['review this changeset', 'review'],
  ['translate this to French', 'translate'],
  ['hello there', 'chat'],
  ['please explain this error without changing code', 'chat'],
  ['修复 parser 崩溃', 'bug-fix'],
  ['write a README for the parser', 'writing'],
  ['investigate the parser failure', 'investigation'],
  ['add support for a new parser feature', 'feature'],
];
const autoRouting = autoCases.map(([goal, expected]) => ({ goal, expected, actual: autoWorkflowId(goal), pass: autoWorkflowId(goal) === expected }));
const routingResults = ['openai-codex-gpt-6-luna.json', 'openai-codex-gpt-6-1-sol.json'].map((name) => {
  const file = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'routing', name);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return { name, passed: parsed.passed, total: parsed.total, failed: parsed.failed?.length, candidateHead: parsed.binding?.candidateHead };
});
const testFiles = ['tests/unit/workflow-catalog-v2.test.ts', 'tests/unit/registry-v2.test.ts', 'tests/unit/playbooks.test.ts', 'tests/unit/policy.test.ts', 'tests/unit/host.test.ts', 'tests/unit/workflow-loader.test.ts', 'tests/unit/v07-invariants.test.ts'];
for (const file of testFiles) {
  const dest = path.join(packageRoot, file);
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(path.join(repo, file), dest);
}
mkdirSync(path.join(packageRoot, 'tests/fixtures'), { recursive: true });
cpSync(path.join(repo, 'tests/fixtures/playbooks.ts'), path.join(packageRoot, 'tests/fixtures/playbooks.ts'));
const testRun = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...testFiles], { cwd: packageRoot, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
writeFileSync(path.join(evidence, 'tests.log'), `${testRun.stdout ?? ''}\n${testRun.stderr ?? ''}`);
const candidateTarball = path.join(packagesDir, candidate.packages.workflow.tarball);
const extractRoot = mkdtempSync(path.join(tmpdir(), 'h7-a24-candidate-'));
let fauxFixtures;
try {
  mkdirSync(extractRoot, { recursive: true });
  execFileSync('tar', ['-xzf', candidateTarball, '-C', extractRoot]);
  const { runInlineCoding } = await import(path.join(extractRoot, 'package/src/execution/inline-coding.ts'));
  const { parseReviewReport } = await import(path.join(extractRoot, 'package/src/evidence/review-schema.ts'));
  const makeRepo = (files) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'h7-a24-fixture-'));
    for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'h7'], { cwd: dir });
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
    return dir;
  };
  const baseFiles = {
    '.gitignore': '.test-output/\n',
    'calc.js': 'export const add = (a, b) => a - b;\n',
    'test.mjs': "import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\nlet failed = false;\ntry { assert.equal(add(2, 3), 5); report.tests.push({ name: 'add-positive', status: 'passed' }); } catch (error) { failed = true; report.tests.push({ name: 'add-positive', status: 'failed', message: String(error.message) }); }\nwriteFileSync('.test-output/add.json', JSON.stringify(report));\nif (failed) process.exit(1);\n",
  };
  const refactorCheck = { id: 'refactor-add', argv: [process.execPath, 'test.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['calc.js'], report: { format: 'json', path: '.test-output/add.json', expectedCase: 'add-positive' }, regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] } };
  const refactorDir = makeRepo(baseFiles);
  const refactorPass = await runInlineCoding({ root: refactorDir, check: refactorCheck, expectedCase: 'add-positive', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-a24', applyFix: () => { writeFileSync(path.join(refactorDir, 'calc.js'), 'export const add = (a, b) => a + b;\n'); } });
  rmSync(refactorDir, { recursive: true, force: true });
  const refactorFailDir = makeRepo(baseFiles);
  const refactorFail = await runInlineCoding({ root: refactorFailDir, check: refactorCheck, expectedCase: 'add-positive', allowedPaths: ['calc.js'], executable: process.execPath, envDigest: 'h7-a24', applyFix: () => {} });
  rmSync(refactorFailDir, { recursive: true, force: true });

  const perfFiles = {
    '.gitignore': '.test-output/\n',
    'bench.mjs': "import { mkdirSync, writeFileSync } from 'node:fs';\nimport { latency } from './perf.js';\nmkdirSync('.test-output', { recursive: true });\nconst ok = latency() < 50;\nwriteFileSync('.test-output/perf.json', JSON.stringify({ tests: [{ name: 'perf-target', status: ok ? 'passed' : 'failed', ...(ok ? {} : { message: 'PERF_TARGET_EXCEEDED' }) }] }));\nif (!ok) process.exit(1);\n",
    'perf.js': 'export const latency = () => 120;\n',
  };
  const perfCheck = { id: 'perf-target', argv: [process.execPath, 'bench.mjs'], cwd: '.', timeoutMs: 20000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'benchmark', phase: 'red-green', dispatchInputs: ['perf.js'], report: { format: 'json', path: '.test-output/perf.json', expectedCase: 'perf-target' }, regression: { id: 'perf-target', expectedFailure: 'PERF_TARGET_EXCEEDED', testInputs: ['bench.mjs'] } };
  const perfDir = makeRepo(perfFiles);
  const perfPass = await runInlineCoding({ root: perfDir, check: perfCheck, expectedCase: 'perf-target', allowedPaths: ['perf.js'], executable: process.execPath, envDigest: 'h7-a24', applyFix: () => { writeFileSync(path.join(perfDir, 'perf.js'), 'export const latency = () => 10;\n'); } });
  rmSync(perfDir, { recursive: true, force: true });
  const perfFailDir = makeRepo(perfFiles);
  const perfFail = await runInlineCoding({ root: perfFailDir, check: perfCheck, expectedCase: 'perf-target', allowedPaths: ['perf.js'], executable: process.execPath, envDigest: 'h7-a24', applyFix: () => {} });
  rmSync(perfFailDir, { recursive: true, force: true });

  const reviewPass = parseReviewReport({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [] });
  let reviewInvalid = false;
  try { parseReviewReport({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass', extra: 'pass' }, summary: 'ok', findings: [] }); } catch (error) { reviewInvalid = String(error?.code ?? error?.message ?? error).includes('INVALID_REPORT'); }
  fauxFixtures = {
    refactoring: { pass: refactorPass.status, passReasons: refactorPass.reasons, fail: refactorFail.status, failReasons: refactorFail.reasons },
    performance: { pass: perfPass.status, passReasons: perfPass.reasons, fail: perfFail.status, failReasons: perfFail.reasons },
    review: { pass: reviewPass.verdict, invalidRejected: reviewInvalid },
  };
} finally {
  rmSync(extractRoot, { recursive: true, force: true });
}
const expectedManaged = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'];
const vMatrix = (() => {
  const familyYaml = (id, risk) => `version: 1\nid: ${id}-${risk}\nmode: writing\nrisk: ${risk}\nstages:\n  - id: draft\n    kind: artifact\n    skill: writing-plans\n    produces: draft\n  - id: done\n    kind: complete\n`;
  const codingYaml = (id, risk) => `version: 1\nid: ${id}-${risk}\nmode: coding\nrisk: ${risk}\nstages:\n  - id: implement\n    kind: task-loop\n    strategy: inline\n  - id: verify\n    kind: verify\n    scope: integration\n  - id: review\n    kind: review\n    target: review-input\n  - id: done\n    kind: complete\n`;
  const temp = () => mkdtempSync(path.join(tmpdir(), 'h7-a24-vmatrix-'));
  const v02 = { families: [], chatOverride: false };
  for (const id of expectedManaged) {
    const dir = temp();
    try {
      for (const risk of ['simple', 'standard', 'complex']) writeFileSync(path.join(dir, `${id}-${risk}.yaml`), familyYaml(id, risk));
      const loaded = loadWorkflowDirectory(dir);
      const definition = loaded.find((entry) => entry.id === id);
      v02.families.push({ id, loaded: loaded.length === 1 && definition !== undefined, variants: Object.keys(definition?.variants ?? {}).sort().join(',') === 'complex,simple,standard' });
    } catch (error) { v02.families.push({ id, error: String(error) }); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const dir = temp();
    try {
      writeFileSync(path.join(dir, 'chat.yaml'), 'version: 2\nkind: direct\nid: chat\nname: Chat Custom\nreadOnly: true\ninstructions: "CUSTOM_CHAT_FAMILY: answer with citations."\n');
      const direct = loadWorkflowDirectories([dir]).find((entry) => entry.kind === 'direct' && entry.id === 'chat');
      v02.chatOverride = direct?.kind === 'direct' && direct.instructions.includes('CUSTOM_CHAT_FAMILY');
    } catch { v02.chatOverride = false; } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const v05 = { knownBadIsolated: false, duplicateRejected: false, aliasRejected: false, mergeRejected: false, unknownFieldRejected: false, stageUnknownFieldRejected: false, tagRejected: false, illegalPathRejected: false, oversizeRejected: false, symlinkRejected: false, unknownSelectRejected: false, missingFallbackRejected: false };
  {
    const dir = temp();
    try {
      writeFileSync(path.join(dir, 'feature-simple.yaml'), codingYaml('feature', 'simple'));
      writeFileSync(path.join(dir, 'feature-standard.yaml'), 'not: [valid');
      const loaded = loadWorkflowDirectory(dir);
      v05.knownBadIsolated = loaded.length === 1 && loaded[0]?.id === 'feature' && Object.keys(loaded[0]?.variants ?? {}).join(',') === 'simple';
    } catch { v05.knownBadIsolated = false; } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  for (const [name, content, key] of [
    ['duplicate', codingYaml('feature', 'standard'), 'duplicateRejected'],
    ['alias', codingYaml('feature', 'standard').replace('version: 1\n', 'version: 1\nx: &a 1\n') + 'alias: *a\n', 'aliasRejected'],
    ['merge', codingYaml('feature', 'standard').replace('version: 1\n', 'version: 1\n<<: { a: 1 }\n'), 'mergeRejected'],
    ['unknown', codingYaml('feature', 'standard').replace('version: 1\n', 'version: 1\nunknownKey: true\n'), 'unknownFieldRejected'],
    ['stageUnknown', codingYaml('feature', 'standard').replace('    kind: complete\n', '    kind: complete\n    foo: 1\n'), 'stageUnknownFieldRejected'],
    ['tag', codingYaml('feature', 'standard').replace('version: 1\n', 'version: 1\ntag: !!str value\n'), 'tagRejected'],
    ['illegalPath', codingYaml('feature', 'standard').replace('id: feature-standard', 'id: ../feature-standard'), 'illegalPathRejected'],
  ]) {
    const dir = temp();
    try {
      if (name === 'duplicate') {
        writeFileSync(path.join(dir, 'a.yaml'), content);
        writeFileSync(path.join(dir, 'b.yaml'), content);
        try { loadWorkflowDirectory(dir); v05[key] = false; } catch (error) { v05[key] = /DUPLICATE_WORKFLOW_VARIANT/u.test(String(error)); }
      } else {
        writeFileSync(path.join(dir, `${name}.yaml`), content);
        let loaded;
        try { loaded = loadWorkflowDirectory(dir); } catch { loaded = []; }
        v05[key] = loaded.length === 0;
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const dir = temp();
    try {
      writeFileSync(path.join(dir, 'oversize-simple.yaml'), `${codingYaml('feature', 'simple')}${'#'.repeat(66 * 1024)}\n`);
      const loaded = loadWorkflowDirectory(dir);
      v05.oversizeRejected = loaded.length === 0;
    } catch { v05.oversizeRejected = false; } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const dir = temp();
    try {
      const outside = path.join(tmpdir(), `h7-symlink-target-${process.pid}-${Date.now()}.yaml`);
      writeFileSync(outside, codingYaml('feature', 'simple'));
      const link = path.join(dir, 'feature-simple.yaml');
      try { symlinkSync(outside, link); } catch { /* symlink may be unavailable */ }
      const loaded = loadWorkflowDirectory(dir);
      v05.symlinkRejected = loaded.length === 0;
      rmSync(outside, { force: true });
    } catch { v05.symlinkRejected = false; } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const registry = new WorkflowRegistryV2({ directs: [] });
    try { registry.select({ selection: { kind: 'explicit', workflowId: 'unknown-workflow' }, goal: 'x' }); } catch (error) { v05.unknownSelectRejected = /unknown workflow/u.test(String(error)); }
    try { registry.select({ selection: { kind: 'auto' }, goal: 'hello' }); } catch (error) { v05.missingFallbackRejected = /auto workflow is not registered: chat/u.test(String(error)); }
  }
  const v06 = { managedLoaded: false, explicitSelected: false, pinnedSelected: false, catalogListed: false, customTranslateLoaded: false, customTranslateSelected: false };
  {
    const dir = temp();
    try {
      writeFileSync(path.join(dir, 'database-migration-simple.yaml'), codingYaml('database-migration', 'simple'));
      writeFileSync(path.join(dir, 'database-migration-standard.yaml'), codingYaml('database-migration', 'standard'));
      writeFileSync(path.join(dir, 'translate.yaml'), 'version: 2\nkind: direct\nid: translate\nname: Translate Custom\nreadOnly: true\ninstructions: "CUSTOM_TRANSLATE: migrate with glossary."\n');
      const definitions = loadWorkflowDirectories([dir]);
      const managed = definitions.find((entry) => entry.kind === 'managed' && entry.id === 'database-migration');
      const direct = definitions.find((entry) => entry.kind === 'direct' && entry.id === 'translate');
      v06.managedLoaded = managed !== undefined;
      v06.customTranslateLoaded = direct !== undefined && direct.kind === 'direct' && direct.instructions.includes('CUSTOM_TRANSLATE');
      const registry = new WorkflowRegistryV2({ managed: managed === undefined ? [] : [managed], directs: [CHAT_DIRECT, ...(direct === undefined ? [] : [direct])] });
      try { v06.explicitSelected = registry.select({ selection: { kind: 'explicit', workflowId: 'database-migration' }, goal: 'migrate' }).kind === 'managed'; } catch { v06.explicitSelected = false; }
      try { v06.pinnedSelected = registry.select({ selection: { kind: 'pinned', workflowId: 'database-migration' }, goal: 'migrate' }).kind === 'managed'; } catch { v06.pinnedSelected = false; }
      try { v06.customTranslateSelected = registry.select({ selection: { kind: 'explicit', workflowId: 'translate' }, goal: 'x' }).kind === 'direct'; } catch { v06.customTranslateSelected = false; }
      v06.catalogListed = registry.catalog().some((entry) => entry.id === 'database-migration') && registry.catalog().some((entry) => entry.id === 'translate');
    } catch (error) { v06.error = String(error); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const testLog = existsSync(path.join(evidence, 'tests.log')) ? readFileSync(path.join(evidence, 'tests.log'), 'utf8') : '';
  return {
    v02: { allFamiliesReplaced: v02.families.length === expectedManaged.length && v02.families.every((entry) => entry.loaded && entry.variants === true), chatOverride: v02.chatOverride, families: v02.families },
    v05,
    v06,
    v07: { loaderTestsRan: /workflow-loader|\[H4-05/u.test(testLog), invariantTestsRan: /\[V07\]/u.test(testLog) },
  };
})();
const checks = {
  eightWorkflows: workflows.length === 8 && ['chat', 'bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'].every((id) => workflows.some((workflow) => workflow.id === id)),
  allManagedVariants: catalog.filter((entry) => entry.kind === 'managed').every((entry) => entry.variants.join(',') === 'complex,simple,standard'),
  managedSelectionsValid: managedSelections.every((entry) => entry.kind === 'managed' && entry.playbookId === `${entry.workflowId}-${entry.risk}`),
  directSelectionsValid: directSelections.every((entry) => entry.kind === 'direct'),
  autoRoutingValid: autoRouting.every((entry) => entry.pass),
  routingModelsValid: routingResults.every((entry) => entry.total === 64 && entry.passed === 64 && entry.failed === 0 && entry.candidateHead === binding.candidateHead),
  testsPassed: testRun.status === 0,
  v02AllFamiliesReplaced: vMatrix.v02.allFamiliesReplaced,
  v02ChatOverride: vMatrix.v02.chatOverride,
  v05Diagnostics: Object.values(vMatrix.v05).every(Boolean),
  v06CustomWorkflow: Object.values(vMatrix.v06).filter((value) => typeof value === 'boolean').every(Boolean),
  v07LoaderAndInvariants: vMatrix.v07.loaderTestsRan === true && vMatrix.v07.invariantTestsRan === true,
  fauxFixtures: fauxFixtures.refactoring.pass === 'completed' && fauxFixtures.refactoring.fail === 'failed' && fauxFixtures.refactoring.failReasons.includes('GREEN_NOT_PASSED')
    && fauxFixtures.performance.pass === 'completed' && fauxFixtures.performance.fail === 'failed' && fauxFixtures.performance.failReasons.includes('GREEN_NOT_PASSED')
    && fauxFixtures.review.pass === 'pass' && fauxFixtures.review.invalidRejected === true,
};
const artifacts = [{ path: 'tests.log', sha256: sha256File(path.join(evidence, 'tests.log')) }];
const summary = {
  version: 1,
  schema: 'h7-a24-matrix@1',
  generatedAt: new Date().toISOString(),
  binding,
  catalog,
  managedSelections,
  directSelections,
  autoRouting,
  routingResults,
  fauxFixtures,
  vMatrix,
  testFiles,
  artifacts,
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ allPassed: summary.allPassed, checks }, null, 2));
if (!summary.allPassed) process.exitCode = 1;
