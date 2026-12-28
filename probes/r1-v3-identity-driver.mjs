import { appendFileSync } from 'node:fs';

const piAi = process.env.R1_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';

export default async function identityDriver(pi) {
  const logFile = process.env.R1_IDENTITY_LOG;
  const t0 = Date.now();
  const log = (event, data = {}) => {
    if (!logFile) return;
    appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`);
  };
  const { fauxProvider, fauxAssistantMessage } = await import(piAi);
  const faux = fauxProvider({
    provider: 'r1-identity-faux',
    api: 'faux',
    models: [{ id: 'identity-1', reasoning: false, contextWindow: 128000, maxTokens: 8192 }],
  });
  pi.registerProvider('r1-identity-faux', {
    name: 'R1 Identity Faux',
    baseUrl: 'http://127.0.0.1:1',
    apiKey: 'faux-key',
    api: faux.api,
    models: [{ id: 'identity-1', name: 'Identity 1', reasoning: false, contextWindow: 128000, maxTokens: 8192 }],
    streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
  });
  faux.setResponses(['ONE', 'TWO', 'THREE'].map((text) => fauxAssistantMessage(text)));

  pi.on('session_start', (payload, ctx) => {
    log('session_start', {
      reason: payload?.reason,
      sessionId: ctx?.sessionManager?.getSessionId?.(),
      leaf: ctx?.sessionManager?.getLeafId?.(),
    });
  });
  pi.on('input', (payload, ctx) => {
    log('input', {
      source: payload?.source,
      text: payload?.text,
      streamingBehavior: payload?.streamingBehavior,
      leaf: ctx?.sessionManager?.getLeafId?.(),
      hasRequestId: payload?.requestId !== undefined,
    });
  });
  pi.on('before_agent_start', (payload, ctx) => {
    const prompt = String(payload?.systemPrompt ?? '');
    log('before_agent_start', {
      messageType: payload?.messageType,
      leaf: ctx?.sessionManager?.getLeafId?.(),
      hasAutoRouting: prompt.includes('Workflow Auto routing'),
      hasIdentityUnavailable: prompt.includes('Workflow identity unavailable'),
    });
  });
  pi.on('session_tree', (payload, ctx) => {
    log('session_tree', {
      newLeafId: payload?.newLeafId,
      oldLeafId: payload?.oldLeafId,
      leaf: ctx?.sessionManager?.getLeafId?.(),
    });
  });
  pi.registerCommand('probe-nav-reused-leaf', {
    description: 'Navigate to the second user message so its parent leaf is reused',
    handler: async (_args, ctx) => {
      const entries = ctx.sessionManager?.getEntries?.() ?? [];
      const userEntries = entries.filter((entry) => entry.type === 'message' && entry.message?.role === 'user');
      const target = userEntries[1] ?? userEntries[0];
      if (target === undefined) {
        log('probe_nav', { ok: false, reason: 'user message not found' });
        return;
      }
      try {
        const result = await ctx.navigateTree(target.id, { summarize: false });
        log('probe_nav', { ok: true, target: target.id, userCount: userEntries.length, cancelled: result?.cancelled, leaf: ctx.sessionManager?.getLeafId?.() });
      } catch (error) {
        log('probe_nav', { ok: false, target: target.id, error: String(error) });
      }
    },
  });
}
