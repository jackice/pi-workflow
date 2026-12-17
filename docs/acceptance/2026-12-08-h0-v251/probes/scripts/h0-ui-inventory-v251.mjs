// H0-05 UI 复用清单：固定 pi-ui 实际导出、跨包解析版本与主题能力，作为 Workflow UI 的复用基线。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const evidenceDir = '/Users/jackice/dev/src/github.com/jackice/pi-workflow/docs/acceptance/2026-12-08-h0-v251/probes/ui-inventory';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const agentNpm = path.resolve(repo, '../dotfiles/pi/.pi/agent/npm/node_modules');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const piUiRoot = path.join(agentNpm, '@jackice/pi-ui');
const piUiPkg = readJson(path.join(piUiRoot, 'package.json'));
const piUiModule = await import(path.join(piUiRoot, 'dist/index.js'));
const exportsList = Object.keys(piUiModule).sort();

const consumers = ['@jackice/pi-subagents', '@jackice/pi-tool-ui', '@jackice/pi-session-todo', '@jackice/pi-prompt', '@jackice/pi-annotate', '@jackice/pi-ask', '@jackice/pi-approval-gate'].map((name) => {
  const root = path.join(agentNpm, name);
  const pkg = readJson(path.join(root, 'package.json'));
  const nested = path.join(root, 'node_modules/@jackice/pi-ui/package.json');
  return {
    name,
    version: pkg.version,
    dependency: pkg.dependencies?.['@jackice/pi-ui'] ?? pkg.peerDependencies?.['@jackice/pi-ui'] ?? null,
    nestedPiUi: existsSync(nested) ? readJson(nested).version : null,
    hasPiTuiPeer: pkg.peerDependencies?.['@earendil-works/pi-tui'] ?? pkg.dependencies?.['@earendil-works/pi-tui'] ?? null,
  };
});

// workflow 自身：无 pi-tui 依赖，pi-ui 为可选展示依赖。
const workflowPkg = readJson(path.join(repo, 'package.json'));
const workflow = {
  dependencies: workflowPkg.dependencies ?? {},
  peerDependencies: workflowPkg.peerDependencies ?? {},
  hasPiUi: Object.keys({ ...workflowPkg.dependencies, ...workflowPkg.peerDependencies }).includes('@jackice/pi-ui'),
  hasPiTui: Object.keys({ ...workflowPkg.dependencies, ...workflowPkg.peerDependencies }).includes('@earendil-works/pi-tui'),
};

const requiredPrimitives = ['StatusLine', 'Panel', 'ToolCard', 'TreeList', 'SegmentBar', 'InlineGauge', 'TodoView', 'ApprovalView', 'AskView', 'fromPiTheme', 'displayWidth', 'wrap', 'fitLine', 'Inset', 'OutputBlock', 'CodeBlock'];
const primitives = Object.fromEntries(requiredPrimitives.map((name) => [name, typeof piUiModule[name]]));

const statusLineSource = path.join(piUiRoot, 'dist/components/status-line.js');
const approvalSource = path.join(piUiRoot, 'dist/views/approval.js');

const result = {
  name: 'ui-inventory',
  ok: exportsList.length > 0 && requiredPrimitives.every((name) => primitives[name] !== 'undefined') && !workflow.hasPiTui,
  piUi: {
    version: piUiPkg.version,
    path: piUiRoot,
    exportsHash: createHash('sha256').update(exportsList.join(',')).digest('hex'),
    exports: exportsList,
    requiredPrimitives: primitives,
    statusLineExists: existsSync(statusLineSource),
    approvalViewExists: existsSync(approvalSource),
  },
  consumers,
  workflow,
  hostCombination: {
    theme: 'catppuccin-mocha',
    tuiMode: 'fullscreen',
    terminal: 'Ghostty + tmux 3.8',
    note: '实际视觉验收（40–240 列/CJK/透明背景/主题切换）在 H5 UI01–UI15；H0 只冻结导出与解析。',
  },
};
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ ok: result.ok, piUi: result.piUi.version, consumers, workflow }, null, 2));
