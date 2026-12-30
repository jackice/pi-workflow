// V3.2.0 H9 候选 manifest 聚合：合并 H8 源/packed 证据与 H9 真实模型/盲审/独立复审/候选冻结证据。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const outDir = path.resolve(process.argv.includes('--out-dir') ? process.argv[process.argv.indexOf('--out-dir') + 1] : path.join(repo, 'docs/v320/h9-evidence'));
const h8Dir = path.join(repo, 'docs/v320/h8-evidence');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const evidence = (relativePath, kind) => ({ path: relativePath, sha256: sha(path.resolve(outDir, relativePath)), kind });

const h8 = JSON.parse(readFileSync(path.join(h8Dir, 'manifest.json'), 'utf8'));
const freezeFile = path.join(outDir, 'candidate-freeze.json');
const freeze = existsSync(freezeFile) ? JSON.parse(readFileSync(freezeFile, 'utf8')) : undefined;
if (freeze === undefined) { console.error('candidate-freeze.json missing; run v320-freeze.mjs first'); process.exit(2); }
const realModelPath = path.join(outDir, 'real-model.json');
const blindReviewPath = path.join(outDir, 'blind-review.json');
const independentReviewPath = path.join(outDir, 'independent-review.md');
if (!existsSync(realModelPath)) { console.error('real-model.json missing'); process.exit(2); }

const requiredFreshLogs = ['typecheck.log', 'tests.log', 'build.log', 'test-packed.log'];
if (requiredFreshLogs.some((name) => !existsSync(path.join(outDir, name)))) { console.error(`H9_FRESH_LOGS_REQUIRED: ${requiredFreshLogs.filter((name) => !existsSync(path.join(outDir, name))).join(', ')}`); process.exit(4); }
const acceptance = [];
for (const entry of h8.acceptance) {
  if (!/^A\d{2}$/u.test(entry.id) || Number(entry.id.slice(1)) > 28 || entry.id === 'A28') continue;
  const freshLogs = ['typecheck.log', 'tests.log', 'build.log', 'test-packed.log'].filter((name) => existsSync(path.join(outDir, name))).map((name) => ({ path: name, sha256: sha(path.join(outDir, name)), kind: 'log', command: name.replace('.log', '') }));
  const remappedEvidence = (entry.evidence ?? []).map((item) => {
    const rel = path.relative(outDir, path.join(h8Dir, item.path));
    const full = path.resolve(outDir, rel);
    if (!existsSync(full)) return null;
    return { path: rel, sha256: sha(full), kind: item.kind ?? 'log', ...(item.command === undefined ? {} : { command: item.command }) };
  }).filter(Boolean);
  const seenEvidence = new Set();
  const copiedEvidence = [...freshLogs, ...remappedEvidence].filter((item) => {
    const key = `${item.path}:${item.kind}`;
    if (seenEvidence.has(key)) return false;
    seenEvidence.add(key);
    return true;
  });
  const entryOut = { id: entry.id, status: entry.status, evidence: copiedEvidence };
  if (['A03', 'A13'].includes(entry.id)) {
    entryOut.evidence.push(evidence('real-model.json', 'real-model'));
  }
  if (entry.id === 'A03') {
    const rm = JSON.parse(readFileSync(realModelPath, 'utf8'));
    const extra = (rm.results ?? []).find((r) => r.id.includes('writing-last30days'));
    entryOut.status = extra?.passed === true ? 'PASS' : 'BLOCKED';
  }
  if (entry.id === 'A13') {
    const rm = JSON.parse(readFileSync(realModelPath, 'utf8'));
    const writes = (rm.results ?? []).filter((r) => r.taskId === 'writing-html' && r.path === 'managed');
    entryOut.status = writes.length > 0 && writes.every((r) => r.passed === true) ? 'PASS' : 'BLOCKED';
  }
  if (entry.id === 'A27') {
    const realModel = JSON.parse(readFileSync(realModelPath, 'utf8'));
    const blind = existsSync(blindReviewPath) ? JSON.parse(readFileSync(blindReviewPath, 'utf8')) : undefined;
    const matrixComplete = Array.isArray(realModel.results) && realModel.results.length === 19 && realModel.failed === 0 && realModel.requestBudget?.stoppedByBudget === false && Number(realModel.requestBudget?.assistantMessagesObserved ?? 999) <= Number(realModel.requestBudget?.maxAssistantMessages ?? 0);
    const expectedSampleIds = Array.from({ length: 19 }, (_, index) => `S${String(index + 1).padStart(2, '0')}`);
    const blindOk = blind?.summary?.hardGateFailures === 0 && Array.isArray(blind?.samples) && blind.samples.length === 19 && new Set(blind.samples.map((sample) => sample?.sampleId)).size === 19 && expectedSampleIds.every((sid) => blind.samples.some((sample) => sample?.sampleId === sid)) && blind.samples.every((sample) => {
      const gates = sample?.hardGates ?? sample?.gates ?? {};
      const keys = Object.keys(gates);
      const allTrue = keys.includes('G1') && keys.includes('G2') && keys.includes('G3') && keys.includes('G4') && keys.includes('G5') && keys.includes('G6') && keys.includes('G7') && Object.values(gates).every((v) => v === true);
      const failed = Array.isArray(sample?.failedGates) ? sample.failedGates : [];
      const passed = sample?.hardGatePassed === undefined ? (failed.length === 0 && allTrue) : sample.hardGatePassed === true;
      return passed && failed.length === 0 && allTrue;
    });
    entryOut.status = matrixComplete && blindOk ? 'PASS' : (blind === undefined ? 'PENDING' : 'FAIL');
    entryOut.evidence = [evidence('real-model.json', 'real-model')];
    if (existsSync(blindReviewPath)) entryOut.evidence.push(evidence('blind-review.json', 'blind-review'));
  }
  acceptance.push(entryOut);
}
const a28Evidence = [evidence('candidate-freeze.json', 'candidate-freeze')];
const independentAccept = existsSync(independentReviewPath) && /(?:^|\n)\s*(?:##\s*)?(?:终审)?结论[:：]\s*\**\s*H9 ACCEPTED/iu.test(readFileSync(independentReviewPath, 'utf8')) && freeze.status === 'CANDIDATE_FROZEN';
if (existsSync(independentReviewPath)) a28Evidence.push(evidence('independent-review.md', 'independent-review'));
acceptance.push({ id: 'A28', status: independentAccept ? 'PASS' : 'PENDING', scope: 'candidate', evidence: existsSync(independentReviewPath) && freeze.status === 'CANDIDATE_FROZEN' ? a28Evidence : [evidence('candidate-freeze.json', 'candidate-freeze')] });

const freshCommands = ['typecheck.log', 'tests.log', 'build.log', 'test-packed.log'].filter((name) => existsSync(path.join(outDir, name))).map((name) => {
  const content = readFileSync(path.join(outDir, name), 'utf8');
  const match = content.match(/^exit_code=(\d+)$/m);
  const exitCode = match ? Number(match[1]) : 1;
  return { id: `h9-${name.replace('.log', '')}`, ok: exitCode === 0, exitCode, log: name, logSha256: sha(path.join(outDir, name)) };
});
const commands = freshCommands.length > 0 ? freshCommands : (h8.commands ?? []).map((command) => {
  if (typeof command.log !== 'string') return command;
  const rel = path.relative(outDir, path.join(h8Dir, command.log));
  const full = path.resolve(outDir, rel);
  return { ...command, log: rel, ...(existsSync(full) ? { logSha256: sha(full) } : {}) };
});
const realModelData = existsSync(realModelPath) ? JSON.parse(readFileSync(realModelPath, 'utf8')) : undefined;
const realModelOk = realModelData?.failed === 0 && Array.isArray(realModelData?.providerFailures) && realModelData?.requestBudget?.capEnforced === true;
commands.push({ id: 'h9-real-model', ok: realModelOk === true, exitCode: realModelOk === true ? 0 : 1, log: 'real-model.json', logSha256: sha(realModelPath) });
const manifest = {
  schema: 'pi-workflow-acceptance-v320',
  phase: 'H9',
  candidate: {
    version: freeze.version,
    commit: freeze.commit,
    worktreeDirty: freeze.worktreeDirty,
    tarball: freeze.tarball,
    tarballSha256: freeze.tarball.sha256,
    bundleSha256: freeze.bundle?.sha256,
    tarballBundleSha256: freeze.bundle?.tarballSha256,
  },
  environment: h8.environment,
  releaseAuthorization: null,
  acceptance,
  commands,
  gate: { ...(h8.gate ?? {}), realModelOk: realModelData?.failed === 0, blindReviewOk: existsSync(blindReviewPath) && JSON.parse(readFileSync(blindReviewPath, 'utf8'))?.summary?.hardGateFailures === 0, independentReviewOk: existsSync(independentReviewPath) && /(?:^|\n)\s*(?:##\s*)?(?:终审)?结论[:：]\s*\**\s*H9 ACCEPTED/iu.test(readFileSync(independentReviewPath, 'utf8')), candidateFrozen: freeze.status === 'CANDIDATE_FROZEN' },
};
writeFileSync(path.join(outDir, 'candidate-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ manifest: path.relative(repo, path.join(outDir, 'candidate-manifest.json')), acceptance: acceptance.length, frozen: freeze.status, blindReview: existsSync(blindReviewPath), independentReview: existsSync(independentReviewPath) }, null, 2));
