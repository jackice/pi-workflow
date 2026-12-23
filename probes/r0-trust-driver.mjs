// R0 宿主信任与输入来源探针：记录 ctx.isProjectTrusted() 与 input.source。
export default async function r0TrustDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R0_TRUST_LOG;
  const resultFile = process.env.R0_TRUST_RESULT;
  const log = (event, data = {}) => {
    if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`);
  };
  if (process.env.R0_PI_AI) {
    const { fauxProvider, fauxAssistantMessage } = await import(process.env.R0_PI_AI);
    const faux = fauxProvider({ provider: 'r0-faux', api: 'faux', models: [{ id: 'r0-1', reasoning: false }] });
    pi.registerProvider('r0-faux', {
      name: 'R0 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api,
      models: [{ id: 'r0-1', name: 'R0 Faux', reasoning: false }],
      streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
    });
    faux.setResponses([fauxAssistantMessage('R0_ONE'), fauxAssistantMessage('R0_TWO'), fauxAssistantMessage('R0_THREE'), fauxAssistantMessage('R0_FOUR')]);
  }
  const result = { version: 1, generatedAt: new Date().toISOString(), trusted: null, cwd: null, inputs: [], checks: {}, allPassed: false };
  let sentExtension = false;
  const maybeWrite = () => {
    const sources = new Set(result.inputs.map((entry) => entry.source));
    result.checks.trustedObservation = typeof result.trusted === 'boolean';
    result.checks.rpcInput = sources.has('rpc');
    result.checks.extensionInput = sources.has('extension');
    result.allPassed = Object.values(result.checks).every(Boolean);
    if (resultFile && result.checks.trustedObservation && (result.checks.rpcInput || result.checks.extensionInput)) writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`);
  };
  pi.on('session_start', (_event, ctx) => {
    result.trusted = typeof ctx?.isProjectTrusted === 'function' ? ctx.isProjectTrusted() : null;
    result.cwd = ctx?.cwd ?? process.cwd();
    log('session_start', { trusted: result.trusted, cwd: result.cwd });
    maybeWrite();
    return undefined;
  });
  pi.on('input', (event) => {
    result.inputs.push({ source: event.source, text: event.text, streamingBehavior: event.streamingBehavior ?? null });
    log('input', { source: event.source, text: event.text, streamingBehavior: event.streamingBehavior ?? null });
    maybeWrite();
    return undefined;
  });
  pi.on('agent_settled', () => {
    log('agent_settled', { sentExtension });
    if (!sentExtension && result.inputs.some((entry) => entry.source === 'rpc')) {
      sentExtension = true;
      void pi.sendUserMessage('R0_EXTENSION_INPUT');
    }
    return undefined;
  });
}
