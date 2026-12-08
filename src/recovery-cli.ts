#!/usr/bin/env node
import { recoverWorkflowRun } from './integrations/recovery.ts';
import { doctor } from './doctor.ts';
import { ControllerLock } from './storage/controller-lock.ts';
import path from 'node:path';

function usage(message: string): never {
  console.error(`pi-workflow-recover: ${message}`);
  console.error('usage: pi-workflow-recover --agent-dir <dir> --run <id> [--apply --offline-confirm] [--dry-run]');
  process.exit(2);
}

const args = process.argv.slice(2);
const value = (flag: string): string | undefined => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
if (args.includes('--help') || args.includes('-h')) {
  console.log('usage: pi-workflow-recover --agent-dir <dir> --run <id> [--apply --offline-confirm] [--dry-run]');
  process.exit(0);
}
const agentDir = value('--agent-dir') ?? usage('--agent-dir is required');
const runId = value('--run') ?? usage('--run is required');
const apply = args.includes('--apply');
if (!apply && !args.includes('--dry-run')) usage('pass --dry-run or --apply');
if (apply && !args.includes('--offline-confirm')) {
  console.error('OFFLINE_CONFIRM_REQUIRED: stop all Pi/Runner processes before --apply');
  process.exit(3);
}
const runDir = path.join(agentDir, 'workflows', 'v2', 'runs', runId);
if (!apply) {
  const report = doctor({ agentDir, runId });
  let lock: { exists: boolean; stale: boolean; reason: string; pid?: number; sessionId?: string } = { exists: false, stale: false, reason: 'no controller lock' };
  try {
    const record = new ControllerLock(runDir).inspect();
    if (record !== undefined) {
      const alive = (() => { try { process.kill(record.pid, 0); return true; } catch { return false; } })();
      lock = {
        exists: true, stale: !alive, reason: alive ? 'lock owner is alive' : 'lock owner process is gone',
        pid: record.pid, sessionId: record.sessionId,
      };
    }
  } catch (error) {
    lock = { exists: true, stale: false, reason: error instanceof Error ? error.message : String(error) };
  }
  console.log(JSON.stringify({ mode: 'dry-run', runId, doctor: report, lock }, null, 2));
  process.exit(report.ok || (report.issues.length > 0 && lock.stale) ? 0 : 1);
}
const result = recoverWorkflowRun({ runDir });
console.log(JSON.stringify({ mode: 'apply', runId, result }, null, 2));
process.exit(result.status === 'blocked' ? 1 : 0);
