import { fauxProvider, fauxAssistantMessage } from '@earendil-works/pi-ai';

export default function workflowFauxExtension(pi) {
  const faux = fauxProvider({ provider: 'faux-workflow', api: 'faux', models: [{ id: 'faux-1', reasoning: false }] });
  pi.registerProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage('WORKFLOW_FAUX_READY')]);
}
