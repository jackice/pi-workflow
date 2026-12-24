export default function r6RealDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R6_REAL_LOG;
  const resultFile = process.env.R6_REAL_RESULT;
  const result = { version: 1, calls: [], toolResults: [], notifications: [], providerRequests: [], agentStarts: [], startedAt: new Date().toISOString() };
  const save = () => { if (resultFile) writeFileSync(resultFile, JSON.stringify(result, null, 2)); };
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), event, ...data })}\n`); };
  pi.on('tool_call', (event) => {
    const args = event?.arguments ?? event?.args;
    result.calls.push({ toolName: event?.toolName, args: args === undefined ? null : JSON.parse(JSON.stringify(args).slice(0, 4000)) });
    log('tool_call', { toolName: event?.toolName });
    save();
    return undefined;
  });
  pi.on('tool_execution_end', (event) => {
    result.toolResults.push({ toolName: event?.toolName, isError: event?.isError === true });
    log('tool_execution_end', { toolName: event?.toolName, isError: event?.isError === true });
    save();
    return undefined;
  });
  pi.on('agent_end', (event) => {
    result.agentStarts.push({ type: 'agent_end', messages: Array.isArray(event?.messages) ? event.messages.length : 0 });
    save();
    return undefined;
  });
  pi.on('before_provider_request', (event) => {
    const text = JSON.stringify(event?.payload ?? {});
    const flags = {
      hasWorkflowInstruction: text.includes('## Workflow:'),
      hasCatalog: text.includes('Available workflows:'),
      hasStage: /stage=[a-z0-9-]+/u.test(text),
      hasChatInstructions: text.includes('直接回答用户') || text.includes('禁止主动修改项目文件'),
      hasCustomTranslate: text.includes('CUSTOM_TRANSLATE_R6_MARKER'),
      hasTranslatePrompt: text.includes('Translate the user text'),
    };
    const workflowIndex = text.indexOf('## Workflow:');
    result.providerRequests.push({
      at: new Date().toISOString(),
      bytes: text.length,
      flags,
      snippet: workflowIndex >= 0 ? text.slice(workflowIndex, workflowIndex + 500) : text.includes('CUSTOM_TRANSLATE_R6_MARKER') ? 'CUSTOM_TRANSLATE_R6_MARKER' : '',
    });
    log('provider_request', { flags, bytes: text.length });
    save();
    return undefined;
  });
  pi.on('extension_ui_request', (event) => {
    if (event?.method === 'notify') result.notifications.push(String(event.message ?? ''));
    save();
    return undefined;
  });
}
