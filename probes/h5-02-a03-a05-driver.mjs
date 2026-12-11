export default function a03a05Driver(pi) {
  let seq = 0;
  const request = (method, params = {}, options = {}) => new Promise((resolve, reject) => {
    const id = options.id ?? `a03-${++seq}`;
    const timer = setTimeout(() => { off?.(); reject(new Error(`timeout ${method}`)); }, 20000);
    const off = pi.events.on(`jackice:subagents:v2:reply:${id}`, (payload) => { clearTimeout(timer); off?.(); resolve(payload); });
    pi.events.emit('jackice:subagents:v2:request', { v: 2, callId: id, method, params, ...(options.epoch ? { epoch: options.epoch } : {}), ...(options.token ? { controllerToken: options.token } : {}) });
  });
  pi.registerTool({
    name: 'h5_a03_a05',
    label: 'H5 A03/A05',
    description: 'Test-only packed A03 replay and A05 batch-over-slot.',
    parameters: {},
    async execute(_id, _params, _signal, _update, ctx) {
      const hello = await request('hello');
      const epoch = hello?.result?.epoch;
      const owner = await request('owner.open', { operationId: 'a03-owner', nonce: 'a03-nonce' }, { epoch });
      const token = owner?.result?.token;
      const delegate = (operationId, tasks) => request('delegate', { operationId, goal: 'A03 replay', mode: 'background', tasks }, { epoch, token });
      const tasks = [{ agent: 'oracle', task: 'H1_DELAY A03_A', access: 'read' }, { agent: 'oracle', task: 'H1_DELAY A03_B', access: 'read' }];
      const first = await delegate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', tasks);
      const replay = await delegate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', tasks);
      const conflict = await delegate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', [{ agent: 'oracle', task: 'H1_DELAY A03_CHANGED', access: 'read' }]);
      for (const ref of (first?.result?.receipt?.members ?? []).map((member) => member.ref)) {
        await request('wait', ref);
        await request('confirmCleanup', ref, { epoch, token });
      }
      const refs = (reply) => reply?.result?.receipt?.members?.map((member) => `${member.ref?.runId}/${member.ref?.attemptId}`) ?? reply?.result?.members?.map((member) => `${member.ref?.runId}/${member.ref?.attemptId}`) ?? [];
      const result = {
        a03: {
          accepted: first?.ok === true,
          replayAccepted: replay?.ok === true,
          sameRefs: JSON.stringify(refs(first)) === JSON.stringify(refs(replay)),
          conflictRejected: conflict?.ok === false,
          refs: refs(first),
        },
        errors: { hello: hello?.error, owner: owner?.error, first: first?.error, replay: replay?.error, conflict: conflict?.error },
      };
      return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result, isError: !(result.a03.accepted && result.a03.sameRefs && result.a03.conflictRejected) };
    },
  });
}
