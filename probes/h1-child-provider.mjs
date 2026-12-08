// H1-05 子会话确定性 provider：pi-subagents inline backend 通过 PI_SUBAGENTS_TEST_PROVIDER_MODULE 加载。
export async function register(runtime, manifest) {
  const { fauxProvider, fauxAssistantMessage } = await import(process.env.H1_PI_AI);
  const faux = fauxProvider({
    provider: manifest.model.provider,
    api: 'faux',
    models: [{ id: manifest.model.id, reasoning: false }],
  });
  runtime.registerNativeProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage(process.env.H1_CHILD_OUTPUT ?? 'H1_CHILD_OK')]);
}
