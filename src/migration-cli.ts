#!/usr/bin/env node
import path from 'node:path';
import { archiveCandidates, inventoryAgentDir, restoreArchive } from './migration/inventory.ts';

function usage(message?: string): never {
  if (message !== undefined) console.error(`pi-workflow-migrate: ${message}`);
  console.error('usage: pi-workflow-migrate --agent-dir <dir> [--project-dir <dir>] [--dry-run | --apply --backup-dir <outside-dir> --archive <id[,id]> | --restore <backup-dir> --archive <id>]');
  process.exit(2);
}
const args = process.argv.slice(2);
const value = (flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
if (args.includes('--help') || args.length === 0) usage();
const agentDir = value('--agent-dir') ?? usage('--agent-dir is required');
const restore = value('--restore');
if (restore !== undefined) {
  const id = value('--archive') ?? usage('--archive <id> is required with --restore');
  console.log(JSON.stringify(restoreArchive({ backupDir: path.resolve(restore), id }), null, 2));
  process.exit(0);
}
const projectDir = value('--project-dir');
const inventory = inventoryAgentDir(path.resolve(agentDir), Date.now(), projectDir === undefined ? undefined : path.resolve(projectDir));
if (!args.includes('--apply')) {
  console.log(JSON.stringify({ mode: 'dry-run', inventory }, null, 2));
  process.exit(0);
}
const backupDir = value('--backup-dir') ?? usage('--backup-dir is required with --apply');
const ids = (value('--archive') ?? usage('--archive <id[,id]> is required with --apply')).split(',').map((id) => id.trim()).filter((id) => id.length > 0);
const result = archiveCandidates({ inventory, ids, backupDir: path.resolve(backupDir) });
console.log(JSON.stringify({ mode: 'apply', inventory, result }, null, 2));
