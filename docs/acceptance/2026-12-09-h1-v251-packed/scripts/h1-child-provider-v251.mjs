// H1-05 Task 八 action：可延迟的子会话 provider，用于 steer/cancel。
export async function register(runtime, manifest) {
  const { fauxProvider, fauxAssistantMessage } = await import(process.env.H1_PI_AI);
  const faux = fauxProvider({
    provider: manifest.model.provider,
    api: 'faux',
    models: [{ id: manifest.model.id, reasoning: false }],
  });
  runtime.registerNativeProvider(faux.provider);
  const delay = typeof manifest.task === 'string' && manifest.task.includes('H1_DELAY') ? 4000 : 0;
  faux.setResponses([async () => {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    return fauxAssistantMessage(process.env.H1_CHILD_OUTPUT ?? 'H1_CHILD_OK');
  }]);
}
