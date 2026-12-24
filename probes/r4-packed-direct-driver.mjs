export default async function r4PackedDirectDriver(pi) {
  const { writeFileSync } = process.getBuiltinModule('node:fs');
  const { fauxProvider, fauxAssistantMessage } = await import(process.env.R4_PI_AI);
  const faux = fauxProvider({ provider: 'r4d-faux', api: 'faux', models: [{ id: 'r4d-1', reasoning: false }] });
  const result = { version: 1, providerContexts: [], calls: [] };
  const maybe = () => { if (process.env.R4D_RESULT) writeFileSync(process.env.R4D_RESULT, JSON.stringify(result, null, 2)); };
  pi.registerProvider('r4d-faux', {
    name: 'R4D Faux', baseUrl: 'http://127.0.0.1:1', apiKey: 'faux', api: faux.api, models: [{ id: 'r4d-1', name: 'R4D Faux', reasoning: false }],
    streamSimple: (model, context, options) => { result.providerContexts.push(JSON.stringify(context ?? {}).slice(0, 6000)); maybe(); return faux.provider.streamSimple(model, context, options); },
  });
  faux.setResponses([fauxAssistantMessage('R4D_DONE')]);
  pi.on('tool_call', (event) => { result.calls.push({ toolName: event?.toolName }); maybe(); return undefined; });
}
