export default async function v311PackedVariantsDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.V311_LOG;
  const resultFile = process.env.V311_RESULT;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`); };
  const result = { version: 1, calls: [], providerContexts: [] };
  const maybeWrite = () => { if (resultFile) writeFileSync(resultFile, JSON.stringify(result, null, 2)); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.V311_PI_AI ?? process.env.R4_PI_AI);
  const faux = fauxProvider({ provider: 'v311-faux', api: 'faux', models: [{ id: 'v311-1', reasoning: false }] });
  const workflow = process.env.V311_WORKFLOW ?? 'feature';
  const risk = process.env.V311_RISK ?? 'simple';
  const target = process.env.V311_TARGET ?? 'response';
  const submit = (content) => fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', ...(content === undefined ? {} : { content }) })], { stopReason: 'toolUse' });
  const submitPhase = (phase) => fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', phase })], { stopReason: 'toolUse' });
  const writeFiles = (files) => fauxAssistantMessage(files.map((file) => fauxToolCall('write', { path: file.path, content: file.content })), { stopReason: 'toolUse' });
  const done = (text = 'V311_DONE') => fauxAssistantMessage(text);
  const waiting = () => fauxAssistantMessage('WAITING_SPEC_APPROVAL');
  const tap = (id, caseName) => `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';\nconst ok = (() => { try { return readFileSync(new URL('./${id}.impl', import.meta.url), 'utf8').trim() === 'ok'; } catch { return false; } })();\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/${id}.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - ${caseName}' : 'not ok 1 - ${caseName}\\n# ${caseName} broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
  const requirements = { goal: `${workflow} ${risk}`, acceptance: ['a'], scopeProposal: ['README.md'] };
  const report = { body: 'research report', coverage: ['README.md'], evidenceRefs: ['README.md'] };
  const primaryReport = { body: 'primary report', coverage: ['README.md'], evidenceRefs: [] };
  const reconcileReport = { body: 'review report', coverage: ['README.md', 'primary', 'independent', 'first', 'second'], evidenceRefs: [] };
  const investigationReport = { body: 'investigation report m0:f1 m1:f1', coverage: ['README.md', 'm0:f1', 'm1:f1'], evidenceRefs: ['README.md'] };
  const documentContent = { body: 'written document', coverage: ['README.md'], evidenceRefs: ['README.md'] };
  const redFiles = [
    { path: 'test/task1.mjs', content: tap('task1', 'task1 adds') },
    { path: 'test/task1.impl', content: 'fail' },
    { path: 'test/task2.mjs', content: tap('task2', 'task2 adds') },
    { path: 'test/task2.impl', content: 'fail' },
  ];
  const greenFiles = [
    { path: 'test/task1.impl', content: 'ok' },
    { path: 'test/task2.impl', content: 'ok' },
    ...(workflow === 'writing' ? [{ path: 'README.md', content: 'written document' }] : []),
  ];

  let responses;
  if (workflow === 'writing') {
    const writeLoop = [writeFiles([{ path: 'README.md', content: 'written document' }]), submitPhase('green')];
    if (risk === 'simple') {
      responses = target === 'response'
        ? [submit(report), submit(report), submit(documentContent), submit(documentContent), done('written document')]
        : [submit(report), submit(report), submit(documentContent), submit(documentContent), ...writeLoop, done('written document')];
    } else if (risk === 'standard') {
      responses = target === 'response'
        ? [submit(report), submit(report), waiting(), submit(documentContent), submit(documentContent), done('written document')]
        : [submit(report), submit(report), waiting(), submit(documentContent), submit(documentContent), ...writeLoop, done('written document')];
    } else {
      responses = target === 'response'
        ? [submit(report), submit(report), waiting(), submit(documentContent), waiting(), submit(documentContent), done('written document')]
        : [submit(report), submit(report), waiting(), submit(documentContent), waiting(), submit(documentContent), ...writeLoop, done('written document')];
    }
  } else if (workflow === 'review') {
    if (risk === 'simple') responses = [submit(report), done('research report')];
    else if (risk === 'standard') responses = [submit(primaryReport), submit(reconcileReport), done('review report')];
    else responses = [submit(reconcileReport), done('review report')];
  } else if (workflow === 'investigation') {
    if (risk === 'simple') responses = [submit(report), done('research report')];
    else if (risk === 'standard') responses = [done('investigation report')];
    else responses = [submit(investigationReport), done('investigation report m0:f1 m1:f1')];
  } else if (risk === 'simple') {
    responses = [submit(requirements), writeFiles(redFiles), submitPhase('red'), writeFiles(greenFiles), submitPhase('green'), done()];
  } else if (risk === 'standard') {
    responses = [submit(requirements), done()];
  } else {
    responses = [submit(requirements), waiting(), done()];
  }
  faux.setResponses([...responses, ...Array.from({ length: 8 }, () => done())]);
  pi.registerProvider('v311-faux', {
    name: 'V311 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api, models: [{ id: 'v311-1', name: 'V311 Faux', reasoning: false }],
    streamSimple: (model, context, options) => { result.providerContexts.push(JSON.stringify(context ?? {}).slice(0, 4000)); maybeWrite(); return faux.provider.streamSimple(model, context, options); },
  });
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); log('tool_call', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_end', (event) => { log('tool_execution_end', { toolName: event?.toolName, isError: event?.isError }); return undefined; });
}
