export default async function r4PackedMatrixDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R4_LOG;
  const resultFile = process.env.R4_RESULT;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`); };
  const result = { version: 1, calls: [], started: [], ended: [], providerContexts: [] };
  const maybeWrite = () => { if (resultFile) writeFileSync(resultFile, JSON.stringify(result, null, 2)); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.R4_PI_AI);
  const faux = fauxProvider({ provider: 'r4-faux', api: 'faux', models: [{ id: 'r4-1', reasoning: false }] });
  const kind = process.env.R4_KIND ?? 'code';
  const testContent = `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
  const fixingContent = 'export function add(a, b) { return a + b; }\n';
  const submit = (params) => fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', ...params })], { stopReason: 'toolUse' });
  let responses;
  if (kind === 'code') {
    responses = [
      submit({ content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } }),
      fauxAssistantMessage([fauxToolCall('write', { path: 'test/calc.mjs', content: testContent })], { stopReason: 'toolUse' }),
      submit({ phase: 'red' }),
      fauxAssistantMessage([fauxToolCall('write', { path: 'calc.js', content: fixingContent })], { stopReason: 'toolUse' }),
      submit({ phase: 'green' }),
      fauxAssistantMessage('R4_DONE'),
    ];
  } else if (kind === 'writing-response') {
    responses = [
      submit({ content: { body: 'written response', coverage: ['README.md'], evidenceRefs: ['README.md'] } }),
      fauxAssistantMessage('R4_DONE'),
    ];
  } else if (kind === 'writing-project') {
    responses = [
      submit({ content: { body: 'written document', coverage: ['README.md'], evidenceRefs: ['README.md'] } }),
      fauxAssistantMessage([fauxToolCall('write', { path: 'test/calc.mjs', content: testContent })], { stopReason: 'toolUse' }),
      submit({ phase: 'red' }),
      fauxAssistantMessage([fauxToolCall('write', { path: 'calc.js', content: fixingContent }), fauxToolCall('write', { path: 'README.md', content: 'written project document\n' })], { stopReason: 'toolUse' }),
      submit({ phase: 'green' }),
      fauxAssistantMessage('R4_DONE'),
    ];
  } else if (kind === 'review') {
    responses = [
      submit({}),
      submit({ content: { body: 'review report', coverage: ['independent'], evidenceRefs: [] } }),
      fauxAssistantMessage('R4_DONE'),
    ];
  } else {
    responses = [
      submit({ content: { body: 'investigation report', coverage: ['README.md'], evidenceRefs: ['README.md'] } }),
      fauxAssistantMessage('R4_DONE'),
    ];
  }
  faux.setResponses(responses);
  pi.registerProvider('r4-faux', {
    name: 'R4 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api, models: [{ id: 'r4-1', name: 'R4 Faux', reasoning: false }],
    streamSimple: (model, context, options) => { result.providerContexts.push({ hasStage: JSON.stringify(context ?? {}).includes('stage=') }); maybeWrite(); return faux.provider.streamSimple(model, context, options); },
  });
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); log('tool_call', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_start', (event) => { result.started.push(event?.toolName); log('tool_execution_start', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_end', (event) => { result.ended.push({ toolName: event?.toolName, isError: event?.isError }); log('tool_execution_end', { toolName: event?.toolName, isError: event?.isError }); maybeWrite(); return undefined; });
}
