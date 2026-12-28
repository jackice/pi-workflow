import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}
const bundle = path.resolve(arg('--bundle', path.join('bundle', 'index.js')));
const blockers = [];
if (!existsSync(bundle)) blockers.push(`bundle missing: ${bundle}`);
else {
  const source = readFileSync(bundle, 'utf8');
  if (!source.includes('createV3WorkflowHost')) blockers.push('bundle missing v3 host export');
  for (const forbidden of ['playbooks/schema', 'registry/v2', 'integrations/host.ts', 'bugFixFixture', 'autoBugFix']) {
    if (source.includes(forbidden)) blockers.push(`bundle contains legacy marker: ${forbidden}`);
  }
  const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
  if (pkg.exports?.['.'] !== './bundle/index.js') blockers.push('package exports . is not ./bundle/index.js');
  const expectedWorkflows = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'];
  const workflowFiles = readdirSync(path.resolve('workflows')).filter((name) => name.endsWith('.yaml')).sort();
  const workflowIds = [];
  for (const file of workflowFiles) {
    const content = readFileSync(path.resolve('workflows', file), 'utf8');
    const match = content.match(/^id:\s*([A-Za-z0-9_-]+)\s*$/m);
    if (!match) blockers.push(`workflow ${file} missing canonical id`);
    else {
      workflowIds.push(match[1]);
      if (`${match[1]}.yaml` !== file) blockers.push(`workflow file ${file} does not match id ${match[1]}`);
    }
  }
  const actualWorkflows = [...workflowIds].sort();
  if (actualWorkflows.length !== expectedWorkflows.length || actualWorkflows.some((id, index) => id !== expectedWorkflows[index])) {
    blockers.push(`expected canonical workflows ${expectedWorkflows.join(',')}, got ${actualWorkflows.join(',') || '(none)'}`);
  }
}
const result = { version: 1, bundle: path.relative(process.cwd(), bundle), ok: blockers.length === 0, blockers, bundleSha256: existsSync(bundle) ? createHash('sha256').update(readFileSync(bundle)).digest('hex') : null };
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
