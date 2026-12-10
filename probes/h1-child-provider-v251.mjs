// H1-05 Task 八 action：可延迟的子会话 provider，用于 steer/cancel。
export async function register(runtime, manifest) {
  const { fauxProvider, fauxAssistantMessage } = await import(process.env.H1_PI_AI);
  const { appendFileSync } = await import('node:fs');
  const faux = fauxProvider({
    provider: manifest.model.provider,
    api: 'faux',
    models: [{ id: manifest.model.id, reasoning: false }],
  });
  runtime.registerNativeProvider(faux.provider);
  const configuredDelay = Number(process.env.H1_CHILD_DELAY_MS ?? '0');
  const delay = Number.isFinite(configuredDelay) && configuredDelay > 0 ? configuredDelay : (typeof manifest.task === 'string' && manifest.task.includes('H1_DELAY') ? 4000 : 0);
  faux.setResponses([async (context) => {
    if (process.env.H1_CHILD_LOG) appendFileSync(process.env.H1_CHILD_LOG, `${JSON.stringify({ task: manifest.task, messages: context.messages })}\n`);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    if (process.env.H2_DRIFT_PATH) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(process.env.H2_DRIFT_PATH, 'PLAN_INPUT_DRIFT\n');
    }
    return fauxAssistantMessage(process.env.H1_CHILD_OUTPUT ?? 'H1_CHILD_OK');
  }]);
}
