// H9 convergence parent probe: dynamic faux provider driven by CONV_ACTION markers; independent of real model.
export default async function h9ConvergenceParentProbe(pi) {
  const { appendFileSync } = await import('node:fs');
  const logFile = process.env.H9_LOG;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ event, ms: Date.now(), ...data })}\n`); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
  const faux = fauxProvider({ provider: 'faux-conv', api: 'faux', models: [{ id: 'conv-1', reasoning: false }] });
  pi.registerProvider('faux-conv', {
    name: 'H9 Convergence Faux',
    baseUrl: 'http://127.0.0.1:1',
    apiKey: 'faux-key',
    api: faux.api,
    models: [{ id: 'conv-1', name: 'Conv 1', reasoning: false }],
    streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
  });
  const lastUserText = (context) => {
    const messages = Array.isArray(context?.messages) ? context.messages : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role !== 'user') continue;
      const content = message.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) return content.map((item) => (typeof item?.text === 'string' ? item.text : '')).join('\n');
    }
    return '';
  };
  const seen = new Map();
  const factory = async (context) => {
    const prompt = lastUserText(context);
    const match = /CONV_ACTION:([A-Za-z0-9_-]+):(\{[\s\S]*\})/u.exec(prompt);
    if (match === null) {
      log('model_done', { reason: 'no marker' });
      return fauxAssistantMessage('DONE');
    }
    const marker = match[1];
    const count = seen.get(marker) ?? 0;
    if (count > 0) {
      log('model_done', { marker, count });
      return fauxAssistantMessage('DONE');
    }
    seen.set(marker, 1);
    let args;
    try { args = JSON.parse(match[2]); } catch { return fauxAssistantMessage('DONE'); }
    log('model_tool_call', { marker, args });
    return fauxAssistantMessage([fauxToolCall('workflow', args)], { stopReason: 'toolUse' });
  };
  faux.setResponses(Array.from({ length: 2000 }, () => factory));
  for (const event of ['session_start', 'agent_settled', 'tool_execution_end', 'session_shutdown']) {
    pi.on(event, (payload) => {
      if (event === 'tool_execution_end') log(event, { toolName: payload?.toolName, isError: payload?.isError, text: String(payload?.result?.content?.map?.((item) => item?.text ?? '').join('') ?? '').slice(0, 1000) });
      else log(event, { reason: payload?.reason });
      return undefined;
    });
  }
}
