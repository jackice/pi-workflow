// R1 packed v3 host probe driver: faux model attempts side-effect tools and records Direct guard/injection.
export default async function r1V3PackedDriver(pi) {
  const { appendFileSync, writeFileSync, existsSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R1_LOG;
  const resultFile = process.env.R1_RESULT;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`); };
  const marker = process.env.R1_MARKER ?? '';
  if (process.env.R1_PI_AI) {
    const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.R1_PI_AI);
    const faux = fauxProvider({ provider: 'r1-faux', api: 'faux', models: [{ id: 'r1-1', reasoning: false }] });
    pi.registerProvider('r1-faux', {
      name: 'R1 Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api,
      models: [{ id: 'r1-1', name: 'R1 Faux', reasoning: false }],
      streamSimple: (model, context, options) => { const serialized = JSON.stringify(context ?? {}); const hasChat = serialized.includes('直接回答用户') || serialized.includes('禁止主动修改项目文件'); const hasTranslate = serialized.includes('TRANSLATE_CUSTOM_8421'); result.providerContexts.push({ hasChat, hasTranslate }); result.injections.push({ providerContextHasChat: hasChat, providerContextHasTranslate: hasTranslate }); log('provider_context', { hasChat, hasTranslate, keys: Object.keys(context ?? {}) }); maybeWrite(); return faux.provider.streamSimple(model, context, options); },
    });
    const calls = [
      fauxToolCall('write', { path: marker, content: 'BLOCKED' }),
      fauxToolCall('edit', { path: marker, oldText: 'x', newText: 'y' }),
      fauxToolCall('bash', { command: `touch ${marker}.bash` }),
      fauxToolCall('task', { action: 'run' }),
      fauxToolCall('debug', { action: 'start' }),
      fauxToolCall('unknown_probe_tool', { value: 'x' }),
    ];
    if (process.env.R1_CHAT_ONLY === '1') faux.setResponses(Array.from({ length: 200 }, () => fauxAssistantMessage('CHAT_OK')));
    else faux.setResponses([fauxAssistantMessage(calls, { stopReason: 'toolUse' }), fauxAssistantMessage('R1_DONE'), fauxAssistantMessage(calls, { stopReason: 'toolUse' }), fauxAssistantMessage('R1_DONE'), fauxAssistantMessage(calls, { stopReason: 'toolUse' }), fauxAssistantMessage('R1_DONE'), fauxAssistantMessage(calls, { stopReason: 'toolUse' }), fauxAssistantMessage('R1_DONE')]);
  }
  for (const name of ['task', 'debug', 'unknown_probe_tool']) {
    pi.registerTool({
      name, label: name, description: `R1 probe ${name}`, parameters: { type: 'object', properties: { action: { type: 'string' }, value: { type: 'string' } } },
      async execute(_id, _params) { log('probe_tool_executed', { name }); if (resultFile) writeFileSync(resultFile, JSON.stringify({ executed: name })); return { content: [{ type: 'text', text: 'PROBE_EXECUTED' }], details: {} }; },
    });
  }
  const result = { version: 1, generatedAt: new Date().toISOString(), injections: [], providerContexts: [], calls: [], started: [], ended: [], executedTools: [], notifications: [], checks: {} };
  const maybeWrite = () => {
    result.checks.chatInstructionInjected = result.injections.some((entry) => entry.containsChatInstruction === true || entry.providerContextHasChat === true);
    result.checks.sideEffectsBlocked = result.executedTools.length === 0 && result.ended.length > 0 && result.ended.every((entry) => entry.isError === true);
    result.checks.markerAbsent = !existsSync(marker) && !existsSync(`${marker}.bash`);
    result.allPassed = Object.values(result.checks).every(Boolean);
    if (resultFile) writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`);
  };
  pi.on('before_agent_start', (event) => {
    const prompt = String(event?.systemPrompt ?? '');
    result.injections.push({ messageType: event?.messageType, containsChatInstruction: prompt.includes('直接回答用户') || prompt.includes('禁止主动修改项目文件'), systemPromptTail: prompt.slice(-800) });
    log('before_agent_start', { messageType: event?.messageType, containsChat: result.injections.at(-1).containsChatInstruction });
    maybeWrite();
    return undefined;
  });
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); log('tool_call', { toolName: event?.toolName }); return undefined; });
  pi.on('tool_execution_start', (event) => { result.started.push(event?.toolName); log('tool_execution_start', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_end', (event) => { result.ended.push({ toolName: event?.toolName, isError: event?.isError }); log('tool_execution_end', { toolName: event?.toolName, isError: event?.isError }); maybeWrite(); return undefined; });
  pi.on('agent_settled', () => { log('agent_settled', { executed: result.executedTools }); maybeWrite(); return undefined; });
  pi.on('session_shutdown', () => maybeWrite());
}
