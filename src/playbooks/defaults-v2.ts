import { PLAYBOOK_FAMILIES, RISK_VARIANTS, builtinPlaybook } from './builtin.ts';
import { validateWorkflowV2, type EvidenceRequirement, type ManagedWorkflowV2, type WorkflowV2 } from './schema-v2.ts';
import { CHAT_DIRECT, type ManagedDefinition } from '../registry/v2.ts';

const commonEvidence = (family: string): EvidenceRequirement[] => [
  { id: 'scope', kind: 'scope', required: true, description: `${family} scope authorization` },
  { id: 'checks', kind: 'check', required: true, description: `${family} real checks` },
  { id: 'review', kind: 'review', required: true, description: `${family} independent fresh review` },
];

function familyEvidence(family: string, risk: string): EvidenceRequirement[] {
  const evidence = commonEvidence(family);
  if (family === 'bug-fix') evidence.push({ id: 'reproduce', kind: 'check', required: true, description: 'reproduce the defect before fixing' });
  if (family === 'refactoring') evidence.push({ id: 'equivalence', kind: 'equivalence', required: true, description: 'behavior equivalence check' });
  if (family === 'performance') evidence.push({ id: 'target', kind: 'performance', required: true, description: 'performance target and measured experiment' });
  if (risk === 'complex') evidence.push({ id: 'approvals', kind: 'approval', required: true, description: 'spec and plan approvals' });
  return evidence;
}

export function registryManagedDefaults(): ManagedDefinition[] {
  return bundledWorkflowsV2().filter((workflow): workflow is ManagedWorkflowV2 => workflow.kind === 'managed' && workflow.id !== 'bug-fix').map((workflow) => ({
    version: 1 as const,
    kind: 'managed' as const,
    id: workflow.id,
    name: workflow.name,
    playbook: workflow.variants.standard as ManagedDefinition['playbook'],
    variants: workflow.variants,
  }));
}

export function bundledWorkflowsV2(): WorkflowV2[] {
  const managed: ManagedWorkflowV2[] = PLAYBOOK_FAMILIES.map((family) => {
    const variants = Object.fromEntries(RISK_VARIANTS.map((risk) => [risk, builtinPlaybook(family, risk)]));
    return validateWorkflowV2({ version: 2, kind: 'managed', id: family, name: family, variants, evidence: familyEvidence(family, 'complex') }) as ManagedWorkflowV2;
  });
  return [
    validateWorkflowV2({ version: 2, kind: 'direct', id: 'chat', name: 'Chat', readOnly: true, instructions: CHAT_DIRECT.instructions }),
    ...managed,
  ];
}
