const { fauxAssistantMessage, fauxProvider } = await import(process.env.R4_PI_AI);
export async function register(runtime, manifest) {
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  const response = manifest.agent.id === 'evidence-verifier'
    ? JSON.stringify({ results: [{ globalId: 'm0:f1', status: 'confirmed' }, { globalId: 'm1:f1', status: 'confirmed' }] })
    : JSON.stringify({ findings: [{ id: 'f1', severity: 'low', message: 'evidence finding' }] });
  faux.setResponses([fauxAssistantMessage(response)]);
}
