const { fauxAssistantMessage, fauxProvider, fauxToolCall } = await import(process.env.R4_PI_AI);
function tapScript(id, caseName) {
  return `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';\nconst ok = (() => { try { return readFileSync(new URL('./${id}.impl', import.meta.url), 'utf8').trim() === 'ok'; } catch { return false; } })();\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/${id}.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - ${caseName}' : 'not ok 1 - ${caseName}\\n# ${caseName} broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
}
export async function register(runtime, manifest) {
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  let calls = 0;
  let wroteIntegration = false;
  const tasks = [
    { id: 't1', title: 'task1', brief: 'first task', dependencies: [], ownedPaths: ['README.md'], acceptance: ['a'], checkIds: ['task1'] },
    { id: 't2', title: 'task2', brief: 'second task', dependencies: ['t1'], ownedPaths: ['README.md'], acceptance: ['b'], checkIds: ['task2'] },
  ];
  const respond = (context) => {
    calls += 1;
    const text = JSON.stringify(context ?? {});
    // R4 child agent prompt is echoed in user message; determine task id/phase from text.

    const digest = /packageDigest=([0-9a-f]{64})/u.exec(text)?.[1] ?? '0'.repeat(64);
    if (manifest.agent.id === 'architect') return fauxAssistantMessage(JSON.stringify({ summary: 'design', design: 'design body', acceptance: ['a'], risks: [] }));
    if (manifest.agent.id === 'planner') return fauxAssistantMessage(JSON.stringify({ tasks }));
    if (manifest.agent.id === 'design-reviewer' || manifest.agent.id === 'reviewer') {
      const changedRaw = /changedPaths=(.*?)\.(?: Return| targetArtifact| inputs| reviewContext|$)/u.exec(text)?.[1] ?? '';
      const changed = changedRaw.split(',').map((item) => item.trim()).filter(Boolean);
      const target = /Independently review ([^ ]+)/u.exec(text)?.[1]?.split('@')[0] ?? 'review';
      const coverage = [...new Set([...changed, target, 'spec', 'plan'])];
      return fauxAssistantMessage(JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage, reviewedPackageDigest: digest }));
    }
    if (manifest.agent.id === 'implementer') {
      if (calls === 1) {
        const red = text.includes('write failing test');
        const t2 = text.includes('[t2]');
        const id = t2 ? 'task2' : 'task1';
        const callsList = [
          fauxToolCall('write', { path: `test/${id}.mjs`, content: tapScript(id, `${id} adds`) }),
          fauxToolCall('write', { path: `test/${id}.impl`, content: red ? 'fail' : 'ok' }),
        ];
        if (t2) {
          callsList.push(fauxToolCall('write', { path: 'test/integration.mjs', content: tapScript('integration', 'integration adds') }));
          callsList.push(fauxToolCall('write', { path: 'test/integration.impl', content: 'ok' }));
        }
        wroteIntegration = t2;
        return fauxAssistantMessage(callsList, { stopReason: 'toolUse' });
      }
      return fauxAssistantMessage(JSON.stringify({ body: 'implementer done', coverage: [], evidenceRefs: [] }));
    }
    return fauxAssistantMessage(JSON.stringify({ body: 'ok', coverage: [], evidenceRefs: [] }));
  };
  faux.setResponses(Array.from({ length: 12 }, () => respond));
}
