const { fauxAssistantMessage, fauxProvider, fauxToolCall } = await import(process.env.R4_PI_AI);
function tapScript(id, caseName) {
  return `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';\nconst ok = (() => { try { return readFileSync(new URL('./${id}.impl', import.meta.url), 'utf8').trim() === 'ok'; } catch { return false; } })();\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/${id}.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - ${caseName}' : 'not ok 1 - ${caseName}\\n# ${caseName} broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
}
export async function register(runtime, manifest) {
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  let calls = 0;
  const tasks = [
    { id: 't1', title: 'task1', brief: 'first task', dependencies: [], ownedPaths: ['README.md'], acceptance: ['a'], checkIds: ['task1'] },
    { id: 't2', title: 'task2', brief: 'second task', dependencies: ['t1'], ownedPaths: ['README.md'], acceptance: ['b'], checkIds: ['task2'] },
  ];
  const respond = (context) => {
    calls += 1;
    const text = JSON.stringify(context ?? {});
    const digest = /packageDigest=([0-9a-f]{64})/u.exec(text)?.[1] ?? '0'.repeat(64);
    const changed = (/changedPaths=(.*?)\.(?: Return| targetArtifact| inputs| reviewContext|$)/u.exec(text)?.[1] ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const target = /Independently review ([^ ]+)/u.exec(text)?.[1]?.split('@')[0] ?? 'review';
    const coverage = [...new Set([...changed, target, 'spec', 'plan', 'final-doc', 'review-input'])];
    const id = manifest.agent.id;
    if (id === 'architect' || id === 'db-architect') return fauxAssistantMessage(JSON.stringify({ summary: 'design', design: 'design body', acceptance: ['a'], risks: [] }));
    if (id === 'planner') return fauxAssistantMessage(JSON.stringify({ tasks }));
    if (id === 'writer') return fauxAssistantMessage(JSON.stringify({ body: 'draft body', coverage: ['README.md'], evidenceRefs: ['README.md'] }));
    if (id === 'editorial-reviewer') {
      const document = text.includes('final-doc') || text.includes('targetArtifact={"id":"final-doc"');
      return fauxAssistantMessage(JSON.stringify({ version: 1, verdict: 'pass', dimensions: document ? { spec: 'pass', quality: 'not_applicable' } : { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage, reviewedPackageDigest: digest }));
    }
    if (id === 'design-reviewer' || id === 'reviewer') {
      return fauxAssistantMessage(JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage, reviewedPackageDigest: digest }));
    }
    if (id === 'evidence-verifier' || text.includes('verify findings')) {
      const ids = (text.match(/m[0-9]+:f[0-9]+/gu) ?? [...new Set(text.match(/m[0-9]+:f[0-9]+/gu) ?? [])]).filter((value, index, array) => array.indexOf(value) === index);
      return fauxAssistantMessage(JSON.stringify({ results: ids.map((globalId) => ({ globalId, status: 'confirmed' })) }));
    }
    if (id === 'investigator') {
      if (text.includes('artifact type findings')) return fauxAssistantMessage(JSON.stringify({ findings: [{ id: 'f1', severity: 'low', message: 'evidence finding' }] }));
      return fauxAssistantMessage(JSON.stringify({ body: 'investigation report', coverage: ['README.md'], evidenceRefs: ['README.md'] }));
    }
    if (id === 'implementer') {
      const red = text.includes('write failing test');
      const t2 = text.includes('[t2]');
      const taskId = t2 ? 'task2' : 'task1';
      if (calls === 1) {
        const callsList = [
          fauxToolCall('write', { path: `test/${taskId}.mjs`, content: tapScript(taskId, `${taskId} adds`) }),
          fauxToolCall('write', { path: `test/${taskId}.impl`, content: red ? 'fail' : 'ok' }),
        ];
        if (t2) {
          callsList.push(fauxToolCall('write', { path: 'test/integration.mjs', content: tapScript('integration', 'integration adds') }));
          callsList.push(fauxToolCall('write', { path: 'test/integration.impl', content: 'ok' }));
        }
        if (t2 && !red && process.env.R4V_WORKFLOW === 'writing') callsList.push(fauxToolCall('write', { path: 'README.md', content: 'written project document\n' }));
        return fauxAssistantMessage(callsList, { stopReason: 'toolUse' });
      }
      return fauxAssistantMessage(JSON.stringify({ body: 'implementer done', coverage: [], evidenceRefs: [] }));
    }
    return fauxAssistantMessage(JSON.stringify({ body: 'ok', coverage: [], evidenceRefs: [] }));
  };
  faux.setResponses(Array.from({ length: 16 }, () => respond));
}
