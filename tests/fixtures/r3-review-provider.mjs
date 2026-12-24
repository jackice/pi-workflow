import { appendFileSync } from 'node:fs';
const { fauxAssistantMessage, fauxProvider } = await import(process.env.R3_PI_AI);
export async function register(runtime, manifest) {
  const log = process.env.R3_REVIEW_LOG;
  if (log) appendFileSync(log, `${JSON.stringify({ event: 'register', manifest })}\n`);
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  const report = JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'independent review passed', findings: [] });
  faux.setResponses([(context) => { if (log) appendFileSync(log, `${JSON.stringify({ event: 'response', hasPrompt: JSON.stringify(context).includes('Independently review') })}\n`); return fauxAssistantMessage(report); }]);
}
