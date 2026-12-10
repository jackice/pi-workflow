// H2-06 payload probe: record the effective system prompt at before_agent_start.
export default function h2PayloadProbe(pi) {
  const { appendFileSync } = process.getBuiltinModule('node:fs');
  const file = process.env.H2_PAYLOAD_LOG;
  pi.on('before_agent_start', (event) => {
    if (file === undefined) return undefined;
    appendFileSync(file, `${JSON.stringify({ event: 'before_agent_start', messageType: event?.messageType, prompt: event?.prompt, systemPrompt: event?.systemPrompt })}\n`);
    return undefined;
  });
}
