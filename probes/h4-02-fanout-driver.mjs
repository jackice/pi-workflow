export default async function h4FanoutDriver(pi) {
  const { appendFileSync } = await import('node:fs');
  const log = (event, data = {}) => { if (process.env.H4_LOG) appendFileSync(process.env.H4_LOG, `${JSON.stringify({ event, ...data })}\n`); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
  const faux = fauxProvider({ provider: 'faux-h1', api: 'faux', models: [{ id: 'faux-1', reasoning: false }] });
  pi.registerProvider('faux-h1', { name: 'H4 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api, models: [{ id: 'faux-1', name: 'Faux', reasoning: false }], streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options) });
  let step = 0;
  const source = 'a'.repeat(64);
  const lastWorkflow = (context) => {
    const results = context.messages.filter((message) => message.role === 'toolResult' && message.toolName === 'workflow');
    const last = results[results.length - 1];
    return Array.isArray(last?.content) ? last.content.map((item) => item.text ?? '').join('\n') : '';
  };
  faux.setResponses(Array.from({ length: 6 }, () => async (context) => {
    const current = step++;
    if (current === 0) return fauxAssistantMessage([fauxToolCall('workflow', { action: 'fanout_start', data: { budget: 10, members: [{ id: 'm1', question: 'q1', sourceDigest: source, required: true }, { id: 'm2', question: 'q2', sourceDigest: source, required: true }] } })], { stopReason: 'toolUse' });
    if (current === 1) return fauxAssistantMessage([fauxToolCall('workflow', { action: 'fanout_dispatch', data: { agent: 'oracle' } })], { stopReason: 'toolUse' });
    if (current === 2) return fauxAssistantMessage([fauxToolCall('workflow', { action: 'fanout_synthesize' })], { stopReason: 'toolUse' });
    if (current === 3) { log('result', { text: lastWorkflow(context) }); return fauxAssistantMessage('H4_FANOUT_DONE'); }
    return fauxAssistantMessage('H4_FANOUT_DONE');
  }));
}
