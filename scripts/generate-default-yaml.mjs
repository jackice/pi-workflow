import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { builtinPlaybooks } from '../src/playbooks/builtin.ts';
const dir = path.resolve('workflows');
mkdirSync(dir, { recursive: true });
for (const playbook of builtinPlaybooks()) {
  const lines = [`version: 1`, `id: ${playbook.id}`, `mode: ${playbook.mode}`, `risk: ${playbook.risk}`, 'stages:'];
  for (const stage of playbook.stages) {
    lines.push(`  - id: ${stage.id}`);
    lines.push(`    kind: ${stage.kind}`);
    for (const [key, value] of Object.entries(stage)) {
      if (key === 'id' || key === 'kind') continue;
      if (typeof value === 'string') lines.push(`    ${key}: ${value}`);
    }
  }
  writeFileSync(path.join(dir, `${playbook.id}.yaml`), `${lines.join('\n')}\n`);
}
writeFileSync(path.join(dir, 'chat.yaml'), `version: 2\nkind: direct\nid: chat\nname: Chat\nreadOnly: true\ninstructions: Answer the user directly without creating a managed run.\n`);
