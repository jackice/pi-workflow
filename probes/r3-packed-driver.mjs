export default async function r3PackedDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R3_LOG;
  const resultFile = process.env.R3_RESULT;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`); };
  const result = { version: 1, checks: {}, calls: [], started: [], ended: [], notifications: [], providerContexts: [] };
  const maybeWrite = () => { if (resultFile) writeFileSync(resultFile, JSON.stringify(result, null, 2)); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.R3_PI_AI);
  const faux = fauxProvider({ provider: 'r3-faux', api: 'faux', models: [{ id: 'r3-1', reasoning: false }] });
  const fixtureRoot = process.env.R3_PROJECT;
  const testContent = `import { mkdirSync, writeFileSync } from 'node:fs';\nimport { add } from '../calc.js';\nconst ok = add(1, 2) === 3;\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/unit.tap', 'TAP version 13\\n' + (ok ? 'ok 1 - calc adds' : 'not ok 1 - calc adds\\n# calc broken') + '\\n1..1\\n');\nprocess.exit(ok ? 0 : 1);\n`;
  const fixingContent = 'export function add(a, b) { return a + b; }\n';
  pi.registerProvider('r3-faux', {
    name: 'R3 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api,
    models: [{ id: 'r3-1', name: 'R3 Faux', reasoning: false }],
    streamSimple: (model, context, options) => {
      result.providerContexts.push({ hasStage: JSON.stringify(context ?? {}).includes('stage=') });
      maybeWrite();
      return faux.provider.streamSimple(model, context, options);
    },
  });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', content: { goal: 'fix add', acceptance: ['add(1,2) is 3'], scopeProposal: ['calc.js'] } })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('write', { path: 'test/calc.mjs', content: testContent })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', phase: 'red' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('write', { path: 'calc.js', content: fixingContent })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', phase: 'green' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('R3_DONE'),
  ]);
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); log('tool_call', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_start', (event) => { result.started.push(event?.toolName); log('tool_execution_start', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_end', (event) => { result.ended.push({ toolName: event?.toolName, isError: event?.isError }); log('tool_execution_end', { toolName: event?.toolName, isError: event?.isError }); maybeWrite(); return undefined; });
  pi.on('agent_settled', () => { log('agent_settled'); maybeWrite(); return undefined; });
}
