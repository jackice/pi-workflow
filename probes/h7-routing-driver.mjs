export default function routingDriver(pi) {
  const { appendFileSync } = process.getBuiltinModule('node:fs');
  const file = process.env.H7_ROUTING_LOG;
  if (file === undefined) return;
  pi.events?.on('jackice:workflow:selection:v1', (event) => {
    appendFileSync(file, `${JSON.stringify({ kind: 'selection', workflowId: event?.workflowId, source: event?.source, mode: event?.mode })}\n`);
  });
  pi.events?.on('jackice:workflow:activated:v1', (event) => {
    appendFileSync(file, `${JSON.stringify({ kind: 'activated', workflowId: event?.workflowId, mode: event?.mode, runId: event?.runId })}\n`);
  });
  pi.events?.on('jackice:workflow:projection:v2', (event) => {
    appendFileSync(file, `${JSON.stringify({ kind: 'projection', workflowId: event?.workflowId, runId: event?.runId, terminal: event?.terminal })}\n`);
  });
}
