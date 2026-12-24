export default async function r4PackedDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R4_LOG; const resultFile = process.env.R4_RESULT;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`); };
  const result = { version: 1, checks: {}, calls: [], notifications: [] };
  const maybe = () => { if (resultFile) writeFileSync(resultFile, JSON.stringify(result, null, 2)); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.R4_PI_AI);
  const faux = fauxProvider({ provider: 'r4-faux', api: 'faux', models: [{ id: 'r4-1', reasoning: false }] });
  pi.registerProvider('r4-faux', {
    name: 'R4 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api,
    models: [{ id: 'r4-1', name: 'R4 Faux', reasoning: false }],
    streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
  });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', content: { body: 'investigation report m0:f1 m1:f1', coverage: ['README.md', 'm0:f1', 'm1:f1'], evidenceRefs: ['README.md'] } })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('R4_DONE'),
  ]);
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); log('tool_call', { toolName: event?.toolName }); maybe(); return undefined; });
  pi.on('agent_settled', () => { log('agent_settled'); maybe(); return undefined; });
}
