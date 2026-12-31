import { appendFileSync } from 'node:fs';
const { fauxAssistantMessage, fauxProvider } = await import(process.env.R3_PI_AI);
export async function register(runtime, manifest) {
  const log = process.env.R3_REVIEW_LOG;
  if (log) appendFileSync(log, `${JSON.stringify({ event: 'register', manifest })}\n`);
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  faux.setResponses([(context) => {
    const serialized = JSON.stringify(context ?? {});
    const digest = /packageDigest=([0-9a-f]{64})/u.exec(serialized)?.[1] ?? '0'.repeat(64);
    const changed = /changedPaths=(.*?)\.(?: Return| targetArtifact| inputs| reviewContext|$)/u.exec(serialized)?.[1]?.split(',').map((item) => item.trim()).filter(Boolean) ?? [];
    const target = /Independently review ([^ ]+)/u.exec(serialized)?.[1]?.split('@')[0] ?? 'review';
    const coverage = [...new Set([...changed, target])];
    const report = JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'independent review passed', findings: [], coverage, reviewedPackageDigest: digest });
    if (log) appendFileSync(log, `${JSON.stringify({ event: 'response', hasPrompt: serialized.includes('Independently review'), digest, changed, target, coverage })}\n`);
    return fauxAssistantMessage(report);
  }]);
}
