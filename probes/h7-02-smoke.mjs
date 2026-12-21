import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const models = (process.env.H7_SMOKE_MODELS ?? 'openai-codex/gpt-6-luna,openai-codex/gpt-6.1-sol,zkdn-ds-proxy/deepseek-v4.1-flash').split(',').map((value) => value.trim()).filter(Boolean);
const evidence = path.resolve(process.env.H7_EVIDENCE_ROOT ?? 'docs/acceptance/2026-12-11-h7/h7-02');
mkdirSync(evidence, { recursive: true });
const results = [];
for (const model of models) {
  const root = `/tmp/h7-smoke-${process.pid}-${Date.now()}-${model.replace(/[^a-z0-9]+/giu, '-')}`;
  const agentDir = path.join(root, 'agent'); mkdirSync(agentDir, { recursive: true });
  for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', `h7-smoke-${Date.now()}`, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '--no-tools', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', model, '--mode', 'rpc'], { cwd: root, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  const id = 'smoke-1';
  const response = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('timeout')), 180000); let buffer = ''; const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(parsed); return; } } catch { /* partial */ } } }; child.stdout.on('data', onData); setTimeout(() => child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message: 'Reply exactly H7_SMOKE_OK and nothing else.' })}\n`), 1200); }).catch((error) => ({ error: String(error) }));
  await new Promise((resolve) => { const started = Date.now(); const check = () => { if (out.includes('"type":"agent_end"') || Date.now() - started > 180000) { clearInterval(timer); resolve(); } }; const timer = setInterval(check, 200); check(); });
  child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  const assistant = out.split('\n').filter(Boolean).flatMap((line) => { try { const record = JSON.parse(line); return record?.type === 'message_end' && record.message?.role === 'assistant' ? [record.message] : []; } catch { return []; } }).at(-1);
  results.push({ model, responseOk: response?.success === true, assistantText: Array.isArray(assistant?.content) ? assistant.content.map((item) => item.text ?? '').join('') : undefined, usage: assistant?.usage, stderr: err.slice(-1000) });
  writeFileSync(path.join(evidence, `${model.replace(/[^a-z0-9]+/giu, '-')}.json`), `${JSON.stringify({ model, response, assistant, stdout: out.slice(-8000), stderr: err.slice(-4000) }, null, 2)}\n`);
  rmSync(root, { recursive: true, force: true });
}
const report = { generatedAt: new Date().toISOString(), authorizedModels: models, results, allResponded: results.every((item) => item.responseOk) };
writeFileSync(path.join(evidence, 'smoke.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (!report.allResponded) process.exitCode = 1;
