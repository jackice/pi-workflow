// V3.2.0 H9 真实模型探针驱动：事件日志与状态快照，不注册 provider、不修改生产配置。
import { appendFileSync } from 'node:fs';

export default function v320RealDriver(pi) {
  const logFile = process.env.V320_REAL_LOG;
  const t0 = Date.now();
  let model = null;
  const log = (event, data = {}) => {
    if (!logFile) return;
    try { appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`); } catch { /* probe log best effort */ }
  };
  pi.on('session_start', (_payload, ctx) => {
    log('session_start', { cwd: ctx?.cwd, mode: ctx?.mode, hasUI: ctx?.hasUI });
    try { model = pi.getModel?.() ?? null; } catch { /* ignore */ }
  });
  pi.on('before_agent_start', (payload, ctx) => {
    const prompt = String(payload?.systemPrompt ?? '');
    log('before_agent_start', {
      messageType: payload?.messageType,
      promptLength: prompt.length,
      hasWorkflowSection: prompt.includes('## Workflow:'),
      hasWorkflowPlan: prompt.includes('## Workflow Plan'),
      hasAutoRouting: prompt.includes('## Workflow Auto routing'),
      promptTail: prompt.slice(-1200),
      cwd: ctx?.cwd,
    });
  });
  pi.on('tool_call', (payload) => {
    log('tool_call', { toolName: payload?.toolName, toolCallId: payload?.toolCallId, input: JSON.stringify(payload?.input ?? null).slice(0, 2000) });
  });
  pi.on('tool_result', (payload) => {
    const text = Array.isArray(payload?.content) ? payload.content.map((entry) => String(entry?.text ?? '')).join('\n') : '';
    log('tool_result', { toolName: payload?.toolName, toolCallId: payload?.toolCallId, isError: payload?.isError === true, text: text.slice(0, 2000) });
  });
  pi.on('message_end', (payload) => {
    const message = payload?.message;
    if (message?.role !== 'assistant') return;
    const parts = Array.isArray(message.content) ? message.content : [];
    const text = parts.filter((p) => p?.type === 'text').map((p) => String(p.text ?? '')).join('\n').slice(0, 2000);
    const calls = parts.filter((p) => p?.type === 'toolCall' || p?.type === 'tool_call').map((p) => p.name ?? p.toolName);
    log('assistant_message', { text, calls, usage: message.usage ?? null, stopReason: message.stopReason ?? null });
  });
  pi.on('agent_end', (payload) => log('agent_end', { aborted: payload?.aborted === true }));
  pi.on('agent_settled', () => log('agent_settled', {}));
  pi.on('session_compact', () => log('session_compact', {}));
  pi.on('session_tree', () => log('session_tree', {}));
  if (typeof pi.events?.on === 'function') {
    pi.events.on('workflow:projection:v2', (payload) => {
      log('projection_v2', {
        workflowId: payload?.workflowId,
        status: payload?.status,
        stageId: payload?.stageId,
        target: payload?.target,
        selection: payload?.selection,
        revision: payload?.revision,
        blockReason: payload?.blockReason,
      });
    });
  }
  pi.registerCommand('v320-real-snapshot', {
    description: 'Dump V3.2.0 H9 real-model host snapshot',
    async handler(_args, ctx) {
      const snapshot = {
        mode: ctx.mode,
        hasUI: ctx.hasUI,
        cwd: ctx.cwd,
        model,
        sessionId: ctx.sessionManager?.getSessionId?.(),
        leaf: ctx.sessionManager?.getLeafId?.(),
        activeTools: typeof pi.getActiveTools === 'function' ? pi.getActiveTools() : null,
      };
      log('v320_real_snapshot', snapshot);
      ctx.ui?.notify?.(`V320_REAL_SNAPSHOT:${JSON.stringify(snapshot)}`, 'info');
    },
  });
}
