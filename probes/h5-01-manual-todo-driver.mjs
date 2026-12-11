import { appendFileSync } from 'node:fs';
export default function manualTodoDriver(pi) {
  pi.events?.on('jackice:session-todo:snapshot:v1', (event) => {
    if (process.env.H5_TODO_EVENT_LOG !== undefined) appendFileSync(process.env.H5_TODO_EVENT_LOG, `${JSON.stringify(event)}\n`);
  });
  pi.registerTool({
    name: 'h5_manual_todo',
    label: 'H5 manual Todo',
    description: 'Test-only: init and complete a real session_todo task.',
    parameters: {},
    async execute(_id, _params, _signal, _update, ctx) {
      const init = await ctx.executeTool('session_todo', { action: 'init', phases: [{ name: 'Phase', tasks: [{ content: 'manual task' }] }] });
      const taskId = init?.result?.details?.snapshot?.phases?.[0]?.tasks?.[0]?.id;
      if (typeof taskId !== 'string') return { content: [{ type: 'text', text: 'no task id' }], isError: true };
      const done = await ctx.executeTool('session_todo', { action: 'done', taskId });
      return { content: [{ type: 'text', text: `manual ${taskId} done=${done?.isError === false}` }], isError: done?.isError === true, details: { taskId } };
    },
  });
}
