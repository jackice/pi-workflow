export default async function r4PackedVariantsDriver(pi) {
  const { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  const logFile = process.env.R4V_LOG;
  const resultFile = process.env.R4V_RESULT;
  const log = (event, data = {}) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ ms: Date.now(), event, ...data })}\n`); };
  const result = { version: 1, calls: [], providerContexts: [] };
  const maybeWrite = () => { if (resultFile) writeFileSync(resultFile, JSON.stringify(result, null, 2)); };
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.R4_PI_AI);
  const faux = fauxProvider({ provider: 'r4v-faux', api: 'faux', models: [{ id: 'r4v-1', reasoning: false }] });
  const kind = process.env.R4V_KIND ?? 'standard';
  const submit = (params = {}) => fauxAssistantMessage([fauxToolCall('workflow', { action: 'submit', ...params })], { stopReason: 'toolUse' });
  const requirements = { goal: 'feature work', acceptance: ['a'], scopeProposal: ['README.md'] };
  const documentContent = { body: 'written document', coverage: ['README.md'], evidenceRefs: ['README.md'] };
  let responses;
  if (process.env.R4V_WORKFLOW === 'writing') {
    if (kind === 'writing-simple-project') {
      responses = [submit({ content: documentContent }), fauxAssistantMessage('R4V_DONE')];
    } else if (kind === 'writing-complex-response') {
      responses = [submit({}), submit({ content: documentContent }), fauxAssistantMessage('R4V_DONE')];
    } else if (kind === 'writing-standard-project') {
      responses = [submit({}), submit({ content: documentContent }), fauxAssistantMessage('R4V_DONE')];
    } else if (kind === 'writing-complex-project') {
      responses = [submit({}), submit({ content: documentContent }), fauxAssistantMessage('WAITING_SPEC_APPROVAL'), fauxAssistantMessage('R4V_DONE')];
    } else {
      responses = [submit({}), submit({ content: documentContent }), fauxAssistantMessage('R4V_DONE')];
    }
  } else if (process.env.R4V_WORKFLOW === 'review') {
    const reconcile = { body: 'review report', coverage: ['primary', 'independent', 'first', 'second'], evidenceRefs: [] };
    if (kind === 'review-standard') responses = [submit({ content: { body: 'primary report', coverage: ['README.md'], evidenceRefs: [] } }), submit({ content: reconcile }), fauxAssistantMessage('R4V_DONE')];
    else responses = [submit({}), submit({ content: reconcile }), fauxAssistantMessage('R4V_DONE')];
  } else if (process.env.R4V_WORKFLOW === 'investigation') {
    if (kind === 'investigation-complex') responses = [submit({}), submit({ content: { body: 'investigation report m0:f1 m1:f1', coverage: ['README.md', 'm0:f1', 'm1:f1'], evidenceRefs: ['README.md'] } }), fauxAssistantMessage('R4V_DONE')];
    else responses = [submit({}), fauxAssistantMessage('R4V_DONE')];
  } else if (kind === 'complex') {
    responses = [submit({ content: requirements }), fauxAssistantMessage('WAITING_SPEC_APPROVAL'), fauxAssistantMessage('R4V_DONE')];
  } else {
    responses = [submit({ content: requirements }), fauxAssistantMessage('R4V_DONE')];
  }
  faux.setResponses(responses);
  pi.registerProvider('r4v-faux', {
    name: 'R4V Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api, models: [{ id: 'r4v-1', name: 'R4V Faux', reasoning: false }],
    streamSimple: (model, context, options) => { result.providerContexts.push(JSON.stringify(context ?? {}).slice(0, 4000)); maybeWrite(); return faux.provider.streamSimple(model, context, options); },
  });
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); log('tool_call', { toolName: event?.toolName }); maybeWrite(); return undefined; });
  pi.on('tool_execution_end', (event) => { log('tool_execution_end', { toolName: event?.toolName, isError: event?.isError }); return undefined; });
}
