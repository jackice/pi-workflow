// V3.2.0 H7 真实 Pi tmux TUI 探针：隔离 agentDir，验证自动 HUD、show overlay、键盘、resize 与关闭清理。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const outDir = process.env.V320_UI_OUT_DIR ? path.resolve(process.env.V320_UI_OUT_DIR) : path.join(repo, 'docs', 'v320', 'h7-evidence');
const piBin = process.env.V320_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.V320_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const workflowBundle = path.join(repo, 'bundle', 'index.js');
if (!existsSync(workflowBundle)) throw new Error('bundle/index.js missing; run bun run build');
mkdirSync(outDir, { recursive: true });
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createEnv() {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h7-ui-'));
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  const sessions = path.join(root, 'sessions');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(project, { recursive: true });
  mkdirSync(sessions, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true }, subagents: { defaultModel: 'v320-faux/h0', defaultThinking: 'medium' } }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [project], preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }], ui: { iconProfile: 'unicode' } }, null, 2));
  execFileSync('git', ['init', '-q'], { cwd: project });
  execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project });
  execFileSync('git', ['config', 'user.name', 'H7'], { cwd: project });
  writeFileSync(path.join(project, 'README.md'), '# V320 H7 UI demo\n\nthe README claims are locally verifiable\n');
  execFileSync('git', ['add', '.'], { cwd: project });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: project });
  return { root, agentDir, project, sessions };
}

const tmuxBin = execFileSync('which', ['tmux'], { encoding: 'utf8' }).trim();
const env = createEnv();
const session = `v320-h7-ui-${process.pid}`;
const logFile = path.join(env.root, 'events.jsonl');
const command = [
  'env',
  `PI_CODING_AGENT_DIR=${env.agentDir}`,
  `V320_LOG=${logFile}`,
  `V320_PI_AI=${piAi}`,
  `V320_RESPONSES=${JSON.stringify(['H7_UI_RESPONSE', 'H7_UI_RESPONSE_2'])}`,
  'PI_OFFLINE=1',
  'TERM=xterm-256color',
  piBin,
  '--agent-dir', env.agentDir,
  '--session-dir', env.sessions,
  '--no-extensions',
  '-e', path.join(repo, 'probes', 'v320-h0-driver.mjs'),
  '-e', workflowBundle,
  '-e', path.resolve(repo, '..', 'pi-subagents', 'bundle', 'index.js'),
  '--offline',
  '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--tui-mode', 'regular',
  '--model', 'v320-faux/h0',
].map((part) => `'${String(part).replace(/'/g, `'\\''`)}'`).join(' ');
const capture = () => {
  try { return execFileSync(tmuxBin, ['capture-pane', '-p', '-t', session, '-S', '-200'], { encoding: 'utf8' }); } catch { return ''; }
};
const waitFor = async (predicate, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pane = capture();
    if (predicate(pane)) return pane;
    await sleep(200);
  }
  return capture();
};
const send = async (text) => {
  execFileSync(tmuxBin, ['send-keys', '-t', session, '-l', text]);
  await sleep(500);
  execFileSync(tmuxBin, ['send-keys', '-t', session, 'Enter']);
  await sleep(500);
};

let result = { available: false };
try {
  execFileSync(tmuxBin, ['new-session', '-d', '-s', session, '-x', '120', '-y', '30', '-c', env.project, 'bash', '-lc', command]);
  await waitFor((pane) => pane.includes('h0') || pane.includes('V320 Faux'), 15000);
  await send('/workflow use investigation');
  await sleep(600);
  const pending = capture();
  await send('investigate the README claims');
  await sleep(2500);
  const active120 = await waitFor((pane) => pane.includes('Investigation') && pane.includes('Analysis') && !pane.includes('Next request'), 10000);
  await send('/workflow show');
  await sleep(1200);
  const overlay = await waitFor((pane) => pane.includes('Workflow / Investigation') || pane.includes('Flow'), 8000);
  execFileSync(tmuxBin, ['send-keys', '-t', session, 'j']);
  await sleep(300);
  const afterNav = capture();
  execFileSync(tmuxBin, ['send-keys', '-t', session, '?']);
  await sleep(300);
  const helpView = capture();
  execFileSync(tmuxBin, ['send-keys', '-t', session, 'Escape']);
  await sleep(300);
  const backFlow = capture();
  execFileSync(tmuxBin, ['send-keys', '-t', session, 'Escape']);
  await sleep(500);
  const afterClose = capture();
  execFileSync(tmuxBin, ['resize-window', '-t', session, '-x', '80', '-y', '30']);
  await sleep(600);
  const active80 = capture();
  execFileSync(tmuxBin, ['resize-window', '-t', session, '-x', '30', '-y', '18']);
  await sleep(600);
  const active30 = capture();
  execFileSync(tmuxBin, ['resize-window', '-t', session, '-x', '120', '-y', '30']);
  await sleep(400);
  await send('/workflow cancel done');
  await sleep(800);
  const terminalPane = capture();
  const log = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return {}; } }) : [];
  const files = {};
  for (const [name, pane] of Object.entries({ pending, active120, overlay, afterNav, helpView, backFlow, afterClose, active80, active30, terminalPane })) {
    const file = path.join(outDir, `${name}.txt`);
    writeFileSync(file, pane);
    files[name] = { file: path.relative(repo, file), sha256: sha256(file), tail: pane.slice(-1200) };
  }
  result = {
    available: true,
    session,
    widthMatrix: [120, 80, 30],
    checks: {
      pendingHud: /Investigation · Next request|Investigation \| Next request/u.test(pending),
      activeHud: active120.includes('Investigation') && active120.includes('Analysis'),
      overlayOpened: overlay.includes('Workflow / Investigation') || overlay.includes('Flow'),
      navigationChanged: afterNav !== overlay,
      helpOpened: helpView !== afterNav && /Help|Navigate|Select|Follow/u.test(helpView),
      escapedBack: backFlow === afterNav,
      overlayClosed: afterClose !== backFlow,
      hudAt80: active80.includes('Investigation') && active80.includes('Analysis') && active80.split('\n').filter((line) => line.includes('◉') || line.includes('○')).every((line) => line.length <= 80),
      hudAt30: active30.includes('Investigation') && active30.includes('Analysis'),
      terminalCleared: !terminalPane.includes('◉ Analysis ─') && terminalPane.includes('Cancelled · done'),
      terminalSingleNotice: (terminalPane.match(/Cancelled · done/gu) ?? []).length === 1 && !/usage: \/workflow|Error:/u.test(terminalPane),
    },
    events: log.filter((event) => ['input', 'before_agent_start', 'agent_start', 'agent_end', 'tool_call', 'projection_v2'].includes(event.event)).map((event) => ({ event: event.event, text: event.text, containsWorkflow: event.containsWorkflow, promptLength: event.promptLength })),
    projectionEvents: log.filter((event) => event.event === 'projection_v2').map((event) => ({ workflowId: event.workflowId, status: event.status, stageId: event.stageId })),
    files,
    bundle: { path: path.relative(repo, workflowBundle), sha256: sha256(workflowBundle) },
  };
} catch (error) {
  result = { available: false, error: String(error?.stderr ?? error?.message ?? error) };
} finally {
  try { execFileSync(tmuxBin, ['kill-session', '-t', session]); } catch { /* ignore */ }
  rmSync(env.root, { recursive: true, force: true });
}
writeFileSync(path.join(outDir, 'probe.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
if (!result.available || Object.values(result.checks ?? {}).some((value) => value !== true)) process.exit(1);
