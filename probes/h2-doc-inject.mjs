// A34 fixture: another extension injects a document section into the system prompt.
export default function h2DocInject(pi) {
  pi.on('before_agent_start', (event) => ({
    systemPrompt: `${event.systemPrompt}\n\n<docs>\nDOC_INJECTION_FIXTURE\n</docs>`,
  }));
}
