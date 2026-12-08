#!/usr/bin/env node
import { doctor } from './doctor.ts';

const args = process.argv.slice(2);
const value = (flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const agentDir = value('--agent-dir');
const runId = value('--run');
if (agentDir === undefined || runId === undefined) {
  console.error('usage: pi-workflow-doctor --agent-dir <dir> --run <id> [--dry-run]');
  process.exit(2);
}
if (!args.includes('--dry-run')) {
  console.error('H2-01 doctor is read-only; pass --dry-run');
  process.exit(2);
}
const report = doctor({ agentDir, runId });
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.ok ? 0 : 1);
