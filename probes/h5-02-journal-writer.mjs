const [packageDir, agentDir, runId] = process.argv.slice(2);
if (packageDir === undefined || agentDir === undefined || runId === undefined) throw new Error('usage: writer <packageDir> <agentDir> <runId>');
const { Journal } = await import(`${packageDir}/src/storage/journal.ts`);
const { startRun } = await import(`${packageDir}/src/core/reducer.ts`);
const { builtinPlaybook } = await import(`${packageDir}/src/playbooks/builtin.ts`);
const path = await import('node:path');
const fs = await import('node:fs');
const runDir = path.join(agentDir, 'workflows', 'v2', 'runs', runId);
fs.mkdirSync(runDir, { recursive: true });
const journal = new Journal(runDir);
const playbook = builtinPlaybook('feature', 'standard');
const run = startRun({ id: runId, sessionId: 'h5-journal', goal: 'journal crash', mode: 'coding', risk: 'standard', playbook }).run;
journal.append({ kind: 'start', run });
journal.checkpoint(run);
process.stdout.write(`READY ${runId}\n`);
let revision = run.revision;
for (;;) {
  revision += 1;
  journal.append({ kind: 'transition', event: { type: 'PAUSE', expectedRevision: revision - 1 }, run: { ...run, revision, goal: 'J'.repeat(8_000) } });
}
