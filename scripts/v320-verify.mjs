// V3.2.0 验收 manifest 校验器：拒绝缺失/重复 A ID、空证据、hash 错误、失败证据伪装 PASS、非零命令与阶段门禁不满足。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback; };
const phaseArg = arg('--phase', undefined);
const validPhases = new Set(['H8', 'H9', 'candidate', 'production']);
if (phaseArg !== undefined && !validPhases.has(phaseArg)) { console.error(`INVALID_PHASE:${phaseArg}`); process.exit(2); }
const manifestArg = arg('--manifest', undefined);
const defaultManifest = phaseArg === 'H9' || phaseArg === 'candidate' ? 'docs/v320/h9-evidence/candidate-manifest.json' : phaseArg === 'H8' ? 'docs/v320/h8-evidence/manifest.json' : 'docs/v320/h8-evidence/manifest.json';
const manifestPath = path.resolve(manifestArg ?? defaultManifest);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outPath = arg('--out', undefined);
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const blockers = [];
const isHex = (value, length = 64) => typeof value === 'string' && new RegExp(`^[0-9a-f]{${length}}$`, 'u').test(value);
const FAIL_MARKERS = new Set(['FAIL', 'FAILED', 'ERROR', 'BLOCKED', 'NOT_RUN', 'CANCELLED']);
function hasFailure(value, depth = 0) {
  if (depth > 8) return false;
  if (Array.isArray(value)) return value.some((entry) => entry === false || (typeof entry === 'string' && FAIL_MARKERS.has(entry.trim().toUpperCase())) || hasFailure(entry, depth + 1));
  if (value === null || typeof value !== 'object') return false;
  if (value.ok === false || value.passed === false || value.allPassed === false) return true;
  if (typeof value.result === 'string' && FAIL_MARKERS.has(value.result.trim().toUpperCase())) return true;
  if (typeof value.status === 'string' && ['FAIL', 'FAILED', 'ERROR', 'BLOCKED'].includes(value.status.trim().toUpperCase())) return true;
  for (const key of ['checks', 'cases', 'results']) {
    const container = value[key];
    if (Array.isArray(container)) {
      if (container.some((entry) => entry === false || (typeof entry === 'string' && FAIL_MARKERS.has(entry.trim().toUpperCase())) || hasFailure(entry, depth + 1))) return true;
    } else if (container !== null && typeof container === 'object') {
      if (Object.values(container).some((entry) => entry === false || (typeof entry === 'string' && FAIL_MARKERS.has(entry.trim().toUpperCase())) || hasFailure(entry, depth + 1))) return true;
    }
  }
  return false;
}
let manifest;
try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch (error) { blockers.push(`manifest unreadable: ${String(error)}`); manifest = undefined; }
let evidenceChecked = 0;
if (manifest !== undefined) {
  if (manifest.schema !== 'pi-workflow-acceptance-v320') blockers.push('schema mismatch');
  const phase = manifest.phase ?? 'H8';
  if (phaseArg !== undefined && phaseArg !== phase) blockers.push(`phase mismatch: requested ${phaseArg}, manifest ${phase}`);
  const candidate = manifest.candidate ?? {};
  if (typeof candidate.version !== 'string' || !/^\d+\.\d+\.\d+$/u.test(candidate.version)) blockers.push('candidate.version invalid');
  if (!/^[0-9a-f]{40}$/u.test(String(candidate.commit ?? ''))) blockers.push('candidate.commit must be 40-hex');
  if (!isHex(candidate.tarballSha256)) blockers.push('candidate.tarballSha256 invalid');
  if (['candidate', 'H9', 'production'].includes(phase)) {
    if (!isHex(candidate.bundleSha256)) blockers.push('candidate.bundleSha256 missing or invalid');
    if (candidate.worktreeDirty === true) blockers.push('candidate worktreeDirty must be false for candidate/production');
  }
  if (candidate.tarball !== null && candidate.tarball !== undefined) {
    const full = path.resolve(path.dirname(manifestPath), candidate.tarball.path);
    if (!existsSync(full)) blockers.push(`tarball missing: ${candidate.tarball.path}`);
    else if (sha(full) !== candidate.tarball.sha256 || sha(full) !== candidate.tarballSha256) blockers.push('tarball sha256 mismatch');
  }
  if (!manifest.environment || typeof manifest.environment !== 'object') blockers.push('environment missing');
  const acceptance = Array.isArray(manifest.acceptance) ? manifest.acceptance : [];
  if (!Array.isArray(manifest.acceptance)) blockers.push('acceptance must be array');
  const seen = new Set();
  const allA = Array.from({ length: 28 }, (_, i) => `A${String(i + 1).padStart(2, '0')}`);
  const required = phase === 'production' ? allA : phase === 'candidate' || phase === 'H9' ? allA : ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16', 'A17', 'A18', 'A19', 'A20', 'A21', 'A22', 'A23', 'A24', 'A25', 'A26'];
  if (phase === 'production') required.push('A01');
  for (const entry of acceptance) {
    const id = String(entry?.id ?? '');
    if (!/^A\d{2}$/u.test(id)) { blockers.push(`invalid acceptance id: ${id}`); continue; }
    if (seen.has(id)) blockers.push(`duplicate acceptance id: ${id}`);
    seen.add(id);
    const status = String(entry?.status ?? '').toUpperCase();
    if (!['PASS', 'FAIL', 'BLOCKED', 'UNTESTED', 'PENDING'].includes(status)) blockers.push(`${id}: invalid status ${status}`);
    if (phase === 'H8' && ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16', 'A17', 'A18', 'A19', 'A20', 'A21', 'A22', 'A23', 'A24', 'A25', 'A26'].includes(id) && status !== 'PASS') blockers.push(`${id}: H8 requires PASS, got ${status}`);
    if (['candidate', 'H9'].includes(phase) && allA.includes(id) && status !== 'PASS') blockers.push(`${id}: candidate/H9 requires PASS, got ${status}`);
    if (phase === 'production' && allA.includes(id) && status !== 'PASS') blockers.push(`${id}: production requires PASS, got ${status}`);
    if (phase === 'production' && id === 'A28' && status !== 'PASS') blockers.push('A28: production requires PASS');
    if (status === 'PASS') {
      const evidence = Array.isArray(entry.evidence) ? entry.evidence : [];
      if (evidence.length === 0) blockers.push(`${id}: PASS requires evidence`);
      for (const item of evidence) {
        if (typeof item?.path !== 'string' || !isHex(item?.sha256)) { blockers.push(`${id}: malformed evidence`); continue; }
        const full = path.resolve(path.dirname(manifestPath), item.path);
        if (!existsSync(full)) { blockers.push(`${id}: evidence missing ${item.path}`); continue; }
        evidenceChecked += 1;
        if (sha(full) !== item.sha256) blockers.push(`${id}: evidence hash mismatch ${item.path}`);
        if (item.kind === 'independent-review') {
          if (!/(?:^|\n)\s*(?:##\s*)?(?:终审)?结论[:：]\s*\**\s*H9 ACCEPTED/iu.test(readFileSync(full, 'utf8'))) blockers.push(`${id}: independent review is not ACCEPTED ${item.path}`);
          continue;
        }
        if (item.kind === 'json' || full.endsWith('.json')) {
          try {
            const value = JSON.parse(readFileSync(full, 'utf8'));
            if (item.kind === 'real-model') {
              if (value?.schema !== 'pi-workflow-h9-real-model@1') blockers.push(`${id}: invalid real-model evidence ${item.path}`);
              const budget = value?.requestBudget ?? {};
              if (budget.capEnforced !== true || budget.stoppedByBudget === true || !(Number(budget.assistantMessagesObserved) <= Number(budget.maxAssistantMessages))) blockers.push(`${id}: real-model budget violation ${item.path}`);
              if (!Array.isArray(value?.results) || value.results.length !== 19) blockers.push(`${id}: real-model matrix must contain exactly 19 scenarios ${item.path}`);
              if (!isHex(value?.workflowBundle?.sha256)) blockers.push(`${id}: real-model missing workflowBundle sha256 ${item.path}`);
              if (!isHex(candidate.bundleSha256) || value?.workflowBundle?.sha256 !== candidate.bundleSha256) blockers.push(`${id}: real-model workflowBundle does not match candidate.bundleSha256 ${item.path}`);
              if (value?.failed !== 0 || (Array.isArray(value?.results) && value.results.some((entry) => entry?.passed !== true))) blockers.push(`${id}: real-model matrix has failed scenarios ${item.path}`);
              if (!Array.isArray(value?.providerFailures)) blockers.push(`${id}: real-model must record providerFailures history ${item.path}`);
              if (value?.budgetLedger?.path === undefined) blockers.push(`${id}: real-model missing budgetLedger reference ${item.path}`);
              else {
                const ledgerFull = path.resolve(path.dirname(manifestPath), value.budgetLedger.path);
                if (!existsSync(ledgerFull)) blockers.push(`${id}: budget ledger missing ${item.path}`);
                else {
                  if (value.budgetLedger.sha256 === undefined || sha(ledgerFull) !== value.budgetLedger.sha256) blockers.push(`${id}: budget ledger hash missing/mismatch ${item.path}`);
                  try {
                    const ledger = JSON.parse(readFileSync(ledgerFull, 'utf8'));
                    let detailSum = 0;
                    for (const phase of Object.values(ledger.phases ?? {})) for (const arr of Object.values(phase?.attemptsDetail ?? {})) for (const attempt of Array.isArray(arr) ? arr : []) detailSum += Number(attempt?.assistantMessages ?? 0);
                    if (Number(ledger.observed) !== Number(budget.assistantMessagesObserved)) blockers.push(`${id}: ledger observed does not match real-model requestBudget ${item.path}`);
                    if (Number(ledger.maxAssistantMessages) !== Number(budget.maxAssistantMessages)) blockers.push(`${id}: ledger max does not match real-model requestBudget ${item.path}`);
                    if (Number(ledger.observed) !== Number(ledger.baselineObserved) + detailSum) blockers.push(`${id}: ledger observed != baseline + summed attempt details ${item.path}`);
                    if (Number(ledger.baselineObserved) !== Number(value?.ledgerReconciliation?.baselineObserved) || detailSum !== Number(value?.ledgerReconciliation?.ledgerDetailMessages)) blockers.push(`${id}: ledger reconciliation does not match ledger file ${item.path}`);
                  } catch { blockers.push(`${id}: budget ledger unreadable ${item.path}`); }
                }
              }
              if (Array.isArray(value?.results) && value?.workflowBundle?.sha256 !== undefined && value.results.some((entry) => entry?.workflowBundleSha256 !== value.workflowBundle.sha256)) blockers.push(`${id}: real-model results missing or mismatching workflow bundle provenance ${item.path}`);
              if (value?.ledgerReconciliation?.reconciled !== true) blockers.push(`${id}: budget ledger not reconciled ${item.path}`);
              if (Number(value?.ledgerReconciliation?.observed) !== Number(value?.ledgerReconciliation?.baselineObserved) + Number(value?.ledgerReconciliation?.ledgerDetailMessages)) blockers.push(`${id}: ledger reconciliation arithmetic mismatch ${item.path}`);
              try {
                const matrix = JSON.parse(readFileSync(path.join(repoRoot, 'docs/v320/model-matrix.json'), 'utf8'));
                const expectedIds = [];
                for (const model of matrix.models) for (const task of matrix.tasks) for (const p of matrix.paths) expectedIds.push(`${model.tier}:${task.id}:${p}`);
                for (const extra of matrix.extraScenarios ?? []) { const model = matrix.models.find((m) => m.tier === extra.modelTier); if (model) expectedIds.push(`${model.tier}:${extra.id}:${extra.path}`); }
                const seenIds = new Set((value?.results ?? []).map((entry) => entry?.id));
                if (expectedIds.some((eid) => !seenIds.has(eid))) blockers.push(`${id}: real-model missing required scenarios ${item.path}`);
                if (Number(budget.maxAssistantMessages) !== Number(matrix.authorization?.maxAssistantMessages)) blockers.push(`${id}: maxAssistantMessages does not match matrix ${item.path}`);
              } catch { blockers.push(`${id}: model-matrix unreadable for validation`); }
            } else if (item.kind === 'blind-review') {
              if (value?.schema !== 'pi-workflow-h9-blind-review@1') blockers.push(`${id}: invalid blind-review evidence ${item.path}`);
              if ((value?.summary?.hardGateFailures ?? 1) !== 0) blockers.push(`${id}: blind-review has hard-gate failures ${item.path}`);
              const samples = Array.isArray(value?.samples) ? value.samples : [];
              if (samples.length !== 19) blockers.push(`${id}: blind-review must contain exactly 19 samples ${item.path}`);
              const expectedSampleIds = Array.from({ length: 19 }, (_, index) => `S${String(index + 1).padStart(2, '0')}`);
              const seenSampleIds = samples.map((sample) => sample?.sampleId);
              if (new Set(seenSampleIds).size !== 19 || expectedSampleIds.some((sid) => !seenSampleIds.includes(sid))) blockers.push(`${id}: blind-review sampleIds must be exactly S01-S19 ${item.path}`);
              for (const sample of samples) {
                const gates = sample?.hardGates ?? sample?.gates;
                const gateKeys = gates !== null && typeof gates === 'object' && !Array.isArray(gates) ? Object.keys(gates) : [];
                const allGateKeys = ['G1','G2','G3','G4','G5','G6','G7'].every((key) => gateKeys.includes(key));
                const allGatesTrue = allGateKeys && Object.values(gates).every((v) => v === true);
                const failed = Array.isArray(sample?.failedGates) ? sample.failedGates : [];
                const passed = sample?.hardGatePassed === undefined ? (failed.length === 0 && allGatesTrue) : sample.hardGatePassed === true;
                if (!passed || failed.length > 0 || !allGatesTrue) blockers.push(`${id}: blind sample ${String(sample?.sampleId)} failed or missing G1-G7 gate evidence ${item.path}`);
              }

            } else if (item.kind === 'candidate-freeze') {
              if (value?.status !== 'CANDIDATE_FROZEN' || value?.worktreeDirty !== false) blockers.push(`${id}: candidate freeze is not clean/frozen ${item.path}`);
              if (!isHex(candidate.bundleSha256) || value?.bundle?.sha256 !== candidate.bundleSha256) blockers.push(`${id}: candidate-freeze bundle hash does not match candidate ${item.path}`);
              if (!isHex(value?.bundle?.tarballSha256) || value.bundle.tarballSha256 !== value.bundle.sha256) blockers.push(`${id}: tarball bundle hash missing or mismatch ${item.path}`);
              if (!isHex(candidate.tarballBundleSha256) || value?.bundle?.tarballSha256 !== candidate.tarballBundleSha256) blockers.push(`${id}: candidate-freeze tarball bundle hash does not match candidate ${item.path}`);
              if (!isHex(candidate.tarballSha256) || value?.tarball?.sha256 !== candidate.tarballSha256) blockers.push(`${id}: candidate-freeze tarball hash does not match candidate ${item.path}`);
              if (value?.commit !== candidate.commit || value?.version !== candidate.version) blockers.push(`${id}: candidate-freeze commit/version does not match candidate ${item.path}`);
            } else if (hasFailure(value)) {
              blockers.push(`${id}: PASS evidence contains failure marker: ${item.path}`);
            }
          } catch { blockers.push(`${id}: invalid json evidence ${item.path}`); }
        }
      }
      if (['candidate', 'H9', 'production'].includes(phase) && ['A03', 'A13', 'A27'].includes(id)) {
        const kinds = evidence.map((item) => item.kind);
        if (!kinds.some((kind) => ['real-model', 'real-session', 'artifact', 'blind-review', 'independent-review'].includes(kind))) blockers.push(`${id}: ${phase} requires real evidence kind`);
        if (id === 'A27' && (!kinds.includes('real-model') || !kinds.includes('blind-review'))) blockers.push('A27: requires both real-model and blind-review evidence kinds');
      }
      if (['candidate', 'H9'].includes(phase) && id === 'A28') {
        const kinds = evidence.map((item) => item.kind);
        if (!kinds.includes('independent-review') || !kinds.includes('candidate-freeze')) blockers.push(`A28: candidate requires independent-review and candidate-freeze evidence`);
      }
      if (phase === 'production' && id === 'A28') {
        const kinds = evidence.map((item) => item.kind);
        if (!kinds.includes('independent-review') || !kinds.includes('candidate-freeze') || !kinds.includes('production')) blockers.push(`A28: production requires independent-review, candidate-freeze and production evidence`);
      }
    }
  }
  for (const id of required) if (!seen.has(id)) blockers.push(`missing required acceptance id ${id}`);
  if (phase === 'candidate' || phase === 'H9') for (const id of ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16', 'A17', 'A18', 'A19', 'A20', 'A21', 'A22', 'A23', 'A24', 'A25', 'A26']) if (!seen.has(id)) blockers.push(`missing acceptance id ${id}`);
  if (phase === 'production') {
    if (manifest.releaseAuthorization === null || manifest.releaseAuthorization === undefined) blockers.push('production requires releaseAuthorization');
    const smokeItems = acceptance.flatMap((entry) => Array.isArray(entry.evidence) ? entry.evidence : []).filter((item) => item?.kind === 'production');
    for (const item of smokeItems) {
      const full = path.resolve(path.dirname(manifestPath), item.path);
      if (existsSync(full) && full.endsWith('.json')) {
        try {
          const smoke = JSON.parse(readFileSync(full, 'utf8'));
          if (smoke?.schema !== 'pi-workflow-v320-production-smoke@1' || smoke?.authorized !== true) blockers.push('production smoke authorization/schema invalid');
          const requiredChecks = ['installedVersionMatches', 'installedBundleMatches', 'workflowLoaded', 'nativePromptSettled', 'noUsageError', 'backupCreated'];
          if (!smoke?.checks || Object.keys(smoke.checks).length === 0 || requiredChecks.some((key) => smoke.checks[key] !== true)) blockers.push('production smoke required checks failed');
        } catch { blockers.push('production smoke unreadable'); }
      }
    }
  }
  const commands = Array.isArray(manifest.commands) ? manifest.commands : [];
  if (commands.length === 0) blockers.push('commands missing');
  for (const command of commands) {
    if (command?.ok !== true || command?.exitCode !== 0) blockers.push(`command failed: ${String(command?.id)}`);
    if (typeof command?.log === 'string') {
      const full = path.resolve(path.dirname(manifestPath), command.log);
      if (!existsSync(full)) blockers.push(`command log missing: ${command.log}`);
      else if (command.logSha256 !== undefined && sha(full) !== command.logSha256) blockers.push(`command log hash mismatch: ${command.log}`);
    }
  }
  if (manifest.gate?.allSourceOk !== undefined && manifest.gate.allSourceOk !== true) blockers.push('gate.allSourceOk is not true');
}
const report = { schema: 'pi-workflow-acceptance-v320-verification', manifest: path.relative(process.cwd(), manifestPath), checkedAt: new Date().toISOString(), ok: blockers.length === 0, blockers, evidenceChecked };
if (outPath !== undefined) writeFileSync(path.resolve(outPath), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exit(1);
