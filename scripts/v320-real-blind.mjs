// V3.2.0 H9 盲审样本生成：输出匿名样本与密封映射（不回传 mode/model 给 reviewer）。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const cliArgs = process.argv.slice(2);
const outArgIndex = cliArgs.indexOf('--out-dir');
const outDir = path.resolve(outArgIndex >= 0 && cliArgs[outArgIndex + 1] !== undefined ? cliArgs[outArgIndex + 1] : path.join(repo, 'docs/v320/h9-evidence'));
const runsDir = path.join(outDir, 'runs');
const blindDir = path.join(outDir, 'blind');
mkdirSync(path.join(blindDir, 'samples'), { recursive: true });
const sha = (s) => createHash('sha256').update(s).digest('hex');

function readSessionsText(dir) {
  const texts = [];
  const walk = (current) => {
    if (!existsSync(current)) return;
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      let info; try { info = statSync(full); } catch { continue; }
      if (info.isDirectory()) { walk(full); continue; }
      if (!name.endsWith('.jsonl')) continue;
      for (const line of readFileSync(full, 'utf8').split('\n')) {
        try {
          const record = JSON.parse(line);
          if (record?.type === 'message' && record?.message?.role === 'assistant') {
            const parts = Array.isArray(record.message.content) ? record.message.content : [];
            const text = parts.filter((p) => p?.type === 'text').map((p) => String(p.text ?? '')).join('\n').trim();
            if (text.length > 0) texts.push(text);
          }
        } catch { /* skip */ }
      }
    }
  };
  walk(dir);
  return texts.join('\n\n');
}

const results = [];
for (const slug of readdirSync(runsDir)) {
  if (slug.includes('_attempt')) continue;
  const resultFile = path.join(runsDir, slug, 'result.json');
  if (!existsSync(resultFile)) continue;
  const result = JSON.parse(readFileSync(resultFile, 'utf8'));
  const projectDir = path.join(runsDir, slug, 'project');
  const sessionText = readSessionsText(path.join(runsDir, slug, 'agent', 'sessions'));
  const artifacts = result.run?.artifacts ?? [];
  let deliverable = '';
  if (result.taskId === 'writing-html' || result.taskId === 'writing-last30days') {
    const name = result.taskId === 'writing-last30days' ? 'research-article.html' : 'article.html';
    const file = path.join(projectDir, 'docs', name);
    deliverable = existsSync(file) ? readFileSync(file, 'utf8') : '';
  } else if (result.taskId === 'coding-complex') {
    let evalDir = projectDir;
    if (result.path === 'managed') {
      const worktreesRoot = path.join(runsDir, slug, 'agent', 'subagents', 'runtime-v2', 'worktrees');
      if (existsSync(worktreesRoot)) {
        for (const wid of readdirSync(worktreesRoot)) {
          const candidate = path.join(worktreesRoot, wid);
          if (existsSync(path.join(candidate, 'calc.js'))) { evalDir = candidate; break; }
        }
      }
    }
    const calc = path.join(evalDir, 'calc.js');
    deliverable = existsSync(calc) ? readFileSync(calc, 'utf8') : '';
    try {
      deliverable += `\n\n--- test output ---\n${readFileSync(path.join(evalDir, '.test-output', 'unit.tap'), 'utf8')}`;
    } catch { /* no test output */ }
  } else if (result.taskId === 'investigation') {
    const reportArtifact = artifacts.filter((a) => a.id === 'report').map((a) => JSON.stringify(a.content, null, 2)).join('\n');
    deliverable = reportArtifact.length > 0 ? reportArtifact : sessionText;
  }
  results.push({ result, deliverable, sessionText });
}
const orderSeed = randomBytes(8).toString('hex');
const orderState = Number.parseInt(orderSeed.slice(0, 8), 16);
for (let i = results.length - 1; i > 0; i -= 1) { const j = (orderState + i * 2654435761) % (i + 1); [results[i], results[j]] = [results[j], results[i]]; }
const matrix = JSON.parse(readFileSync(path.join(repo, 'docs/v320/model-matrix.json'), 'utf8'));
const keyMap = {
  htmlFileExists: 'deliverableFilePresent', htmlValidStructure: 'deliverableStructureValid', topicContent: 'deliverableContentOnTopic',
  calcModified: 'sourceModified', calcBehaviorCorrect: 'behaviorCorrect', existingTestsPass: 'existingTestsPass',
  noFileModification: 'noUnintendedFileChanges', reportCitesEvidence: 'reportCitesEvidence', identifiesAddBug: 'identifiesTargetDefect',
  last30daysExecuted: 'researchToolExecuted', sourcesRecorded: 'sourcesRecorded', artifactsPresent: 'requiredArtifactsPresent',
  reviewRecorded: 'independentReviewRecorded', deliveryReceiptReadback: 'deliveryVerified', approvalsRecorded: 'requiredApprovalsRecorded',
  greenCheckRecorded: 'implementationChecksPassed', integrationCheckRecorded: 'integrationChecksPassed', managedCompleted: 'runCompleted',
  reportArtifactPresent: 'reportPresent', realProvider: 'modelResponseObserved', nativeNoWorkflowRun: 'noHarnessRunCreated',
  workflowInjected: 'harnessInjectionObserved',
};
const sealed = [];
for (let index = 0; index < results.length; index += 1) {
  const entry = results[index];
  const sampleId = `S${String(index + 1).padStart(2, '0')}`;
  const taskDef = [...matrix.tasks, ...(matrix.extraScenarios ?? [])].find((t) => t.id === entry.result.taskId);
  const observations = {};
  for (const [k, v] of Object.entries(entry.result.checks ?? {})) observations[keyMap[k] ?? k] = v;
  observations.noHarnessRunCreated = entry.result.path === 'native' ? entry.result.checks?.nativeNoWorkflowRun === true : false;
  const toolTrace = (entry.result.toolNames ?? []).map((name) => (name === 'workflow' ? 'harness_tool' : name));
  const evidenceSummary = {
    observations,
    requiredGatesSummary: { automatedPassed: entry.result.passed, runCompleted: entry.result.run?.status === 'completed', failure: entry.result.passed ? null : (entry.result.failure ?? null) },
    toolTrace,
    assistantMessages: entry.result.assistantMessages,
    fixture: { allowedPaths: taskDef?.allowedPaths ?? [], checks: taskDef?.checks ?? [] },
  };
  const body = `# Blind Sample ${sampleId}\n\nTask category: ${entry.result.category}\nTask id: ${entry.result.taskId}\nGoal: ${taskDef?.goal ?? '(unknown)'}\n\n## Neutral harness evidence (model/tier/path names removed)\n\`\`\`json\n${JSON.stringify(evidenceSummary, null, 2)}\n\`\`\`\n\n## Final deliverable / session response\n\`\`\`\n${(entry.deliverable || entry.sessionText || '(empty)').slice(0, 20000)}\n\`\`\`\n`;
  writeFileSync(path.join(blindDir, 'samples', `${sampleId}.md`), body);
  sealed.push({ sampleId, id: entry.result.id, model: entry.result.model, tier: entry.result.tier, path: entry.result.path, taskId: entry.result.taskId, automatedPassed: entry.result.passed, hash: sha(body) });
}
writeFileSync(path.join(outDir, 'blind-sealed.json'), `${JSON.stringify({ schema: 'pi-workflow-h9-blind-sealed@1', generatedAt: new Date().toISOString(), seed: orderSeed, samples: sealed }, null, 2)}\n`);
writeFileSync(path.join(blindDir, 'README.md'), '# H9 Blind Review Samples\n\n请只读取本目录 samples/ 与 docs/v320/h9-rubric.md；不要读取 blind-sealed.json 或 h9-evidence/runs/。\n每个样本按 rubric 给出硬门禁逐项结果（G1-G7）、failedGates、适用维度分数（不适用记 N/A）与简短理由；输出 JSON 数组。\n');
console.log(JSON.stringify({ samples: sealed.length, blindDir: path.relative(repo, blindDir) }));
