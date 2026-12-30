// V3.2.0 H9 证据聚合：从当前 runs、持久预算账本、provider-failover 归档生成可审计 real-model.json。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const outDir = path.resolve(args.includes('--out-dir') ? args[args.indexOf('--out-dir') + 1] : path.join(repo, 'docs/v320/h9-evidence'));
const shaFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const runsDir = path.join(outDir, 'runs');
const results = [];
for (const name of (await import('node:fs')).readdirSync(runsDir)) {
  if (name.includes('_attempt')) continue;
  const file = path.join(runsDir, name, 'result.json');
  if (!existsSync(file)) continue;
  results.push(JSON.parse(readFileSync(file, 'utf8')));
}
const unique = [...new Map(results.map((r) => [r.id, r])).values()].map((r) => ({
  ...r,
  failure: r.passed === true ? null : (r.failure ?? r.run?.blockReason ?? 'CHECKS_FAILED'),
})).sort((a, b) => a.id.localeCompare(b.id));
const ledger = JSON.parse(readFileSync(path.join(outDir, 'budget-ledger.json'), 'utf8'));
const matrixPath = path.join(repo, 'docs/v320/model-matrix.json');
const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
// 对归档结果按 (id, startedAt) 去重复算，缺失/覆盖结果标记为未对账。
const archivedResults = [];
const scan = (dir) => {
  if (!existsSync(dir)) return;
  for (const name of (readdirSync(dir))) {
    const full = path.join(dir, name);
    let stat; try { stat = statSync(full); } catch { continue; }
    if (stat.isDirectory()) {
      const rf = path.join(full, 'result.json');
      if (existsSync(rf)) { try { archivedResults.push(JSON.parse(readFileSync(rf, 'utf8'))); } catch { /* ignore */ } }
      else scan(full);
    }
  }
};
for (const d of ['runs', 'before-fix', 'before-fix2', 'attempts', 'provider-failures']) scan(path.join(outDir, d));
const uniqueArchived = [...new Map(archivedResults.map((r) => [`${r.id}|${r.startedAt ?? ''}`, r])).values()];
const archivedResultMessages = uniqueArchived.reduce((sum, r) => sum + Number(r.assistantMessages ?? 0), 0);
const ledgerDetailMessages = Object.values(ledger.phases ?? {}).flatMap((phase) => Object.values(phase.attemptsDetail ?? {})).flat().reduce((sum, entry) => sum + Number(entry.assistantMessages ?? 0), 0);
const baselineObserved = Number(ledger.baselineObserved ?? ledger.historicalObserved ?? 0);
const ledgerReconciliation = {
  observed: Number(ledger.observed),
  baselineObserved,
  ledgerDetailMessages,
  expectedObserved: baselineObserved + ledgerDetailMessages,
  archivedUniqueAttempts: uniqueArchived.length,
  archivedResultMessages,
  historicalDelta: Number(ledger.observed) - archivedResultMessages,
  reconciled: Number(ledger.observed) === baselineObserved + ledgerDetailMessages && Number(ledger.observed) <= Number(ledger.maxAssistantMessages ?? matrix.authorization.maxAssistantMessages),
  note: 'clean ledger: observed must equal baselineObserved + per-attempt detail sum and be <= authorized max; prior ledger archived as budget-ledger-through-684.json',
};
const failoverPath = path.join(outDir, 'provider-failover.json');
const providerFailures = existsSync(failoverPath) ? (JSON.parse(readFileSync(failoverPath, 'utf8')).failures ?? []) : [];
const summary = {
  schema: 'pi-workflow-h9-real-model@1',
  generatedAt: new Date().toISOString(),
  mergedBy: 'scripts/v320-h9-merge.mjs',
  authorization: matrix.authorization,
  matrix: path.relative(repo, matrixPath),
  matrixSha256: shaFile(matrixPath),
  rubric: { path: 'docs/v320/h9-rubric.md', sha256: shaFile(path.resolve(repo, 'docs/v320/h9-rubric.md')) },
  workflowBundle: { path: 'bundle/index.js', sha256: shaFile(path.join(repo, 'bundle/index.js')) },
  budgetLedger: { path: 'budget-ledger.json', sha256: shaFile(path.join(outDir, 'budget-ledger.json')), phases: ledger.phases ?? {} },
  ledgerReconciliation,
  providerFailover: existsSync(failoverPath) ? { path: 'provider-failover.json', sha256: shaFile(failoverPath) } : null,
  providerFailures,
  requestBudget: {
    maxAssistantMessages: Number(matrix.authorization.maxAssistantMessages),
    priorAssistantMessages: Number(ledger.baselineObserved ?? ledger.historicalObserved ?? 0),
    assistantMessagesObserved: Number(ledger.observed),
    stoppedByBudget: ledger.stoppedByBudget === true || Number(ledger.observed) >= Number(matrix.authorization.maxAssistantMessages),
    capEnforced: Number(ledger.observed) <= Number(matrix.authorization.maxAssistantMessages) && ledger.capEnforced !== false,
  },
  totalScenarios: unique.length,
  noException: unique.filter((r) => r.failure === null).length,
  passed: unique.filter((r) => r.passed === true).length,
  failed: unique.filter((r) => r.passed !== true).length,
  results: unique,
};
writeFileSync(path.join(outDir, 'real-model.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ totalScenarios: summary.totalScenarios, passed: summary.passed, failed: summary.failed, budget: summary.requestBudget }, null, 2));
