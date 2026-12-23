// H1-05 父会话探针：注册 faux provider，记录 Task 事件；facade 场景驱动真实 packed Facade。
export default async function h1ParentProbe(pi) {
  const { appendFileSync } = await import('node:fs');
  const logFile = process.env.H1_LOG;
  const t0 = Number(process.env.H1_T0 ?? Date.now());
  const log = (event, data = {}) => {
    if (!logFile) return;
    appendFileSync(logFile, `${JSON.stringify({ ms: Date.now() - t0, event, ...data })}\n`);
  };
  log('extension_load', { pid: process.pid });

  if (process.env.H1_FAUX === '1') {
    const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
    const faux = fauxProvider({ provider: 'faux-h1', api: 'faux', models: [{ id: 'faux-1', reasoning: false }] });
    pi.registerProvider('faux-h1', {
      name: 'H1 Faux',
      baseUrl: 'http://127.0.0.1:1',
      apiKey: 'faux-key',
      api: faux.api,
      models: [{ id: 'faux-1', name: 'Faux 1', reasoning: false }],
      streamSimple: (model, context, options) => faux.provider.streamSimple(model, context, options),
    });
    if (process.env.H1_SCENARIO === 'task-actions') {
      let step = 0;
      let foregroundRef;
      let backgroundRef;
      const call = (args) => fauxAssistantMessage([fauxToolCall('task', args)], { stopReason: 'toolUse' });
      const lastTaskText = (context) => {
        const results = context.messages.filter((message) => message.role === 'toolResult' && message.toolName === 'task');
        const last = results[results.length - 1];
        return Array.isArray(last?.content) ? last.content.map((item) => item.text ?? '').join('\n') : '';
      };
      const refOf = (text) => ({
        runId: text.match(/"runId"\s*:\s*"([^"]+)"/)?.[1],
        attemptId: text.match(/"attemptId"\s*:\s*"([^"]+)"/)?.[1],
      });
      let facadeCall = 0;
      const facade = (method, params, epoch) => new Promise((resolve) => {
        const id = `h1-task-${++facadeCall}`;
        const off = pi.events.on(`jackice:subagents:v2:reply:${id}`, (payload) => {
          off?.();
          log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
          resolve(payload);
        });
        pi.events.emit('jackice:subagents:v2:request', { v: 2, callId: id, method, params, ...(epoch === undefined ? {} : { epoch }) });
      });
      const factory = (context) => {
        const text = lastTaskText(context);
        switch (step++) {
          case 0: return call({ action: 'list' });
          case 1: return call({ action: 'run', goal: 'H1 task actions', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'H1_TASK_OK' }] });
          case 2: foregroundRef = refOf(text); return call({ action: 'status', ...foregroundRef });
          case 3: return call({ action: 'wait', ...foregroundRef });
          case 4: return call({ action: 'follow_up', ...foregroundRef, task: 'H1_FOLLOW' });
          case 5: return call({ action: 'run', goal: 'H1 delayed', mode: 'background', tasks: [{ agent: 'oracle', task: 'H1_DELAY H1_TASK_OK' }] });
          case 6: backgroundRef = refOf(text); return new Promise((resolve) => setTimeout(() => resolve(call({ action: 'steer', ...backgroundRef, message: 'H1_STEER' })), 800));
          case 7: return call({ action: 'cancel', ...backgroundRef });
          case 8: return call({ action: 'wait', ...backgroundRef });
          case 9: return (async () => {
            const hello = await facade('hello', {});
            await facade('confirmCleanup', { ...backgroundRef }, hello?.result?.epoch);
            return call({ action: 'resume', ...backgroundRef, task: 'H1_RESUME' });
          })();
          default: return fauxAssistantMessage('H1_TASK_ACTIONS_DONE');
        }
      };
      faux.setResponses(Array.from({ length: 12 }, () => factory));
      log('faux_registered', { responses: 'task-actions' });
    } else {
      const steps = JSON.parse(process.env.H1_RESPONSES ?? '[]');
      faux.setResponses(steps.map((step) => {
        if (typeof step === 'string') return fauxAssistantMessage(step);
        const content = step.text ?? '';
        const calls = (step.calls ?? []).map((call) => fauxToolCall(call.name, call.args ?? {}));
        return fauxAssistantMessage([...(content ? [content] : []), ...calls], { stopReason: calls.length > 0 ? 'toolUse' : 'stop' });
      }));
      log('faux_registered', { responses: steps.length });
    }
  }

  for (const event of ['tool_execution_start', 'tool_execution_end', 'tool_call', 'agent_settled', 'session_start', 'session_shutdown']) {
    pi.on(event, (payload) => {
      const summary = {};
      for (const key of ['toolName', 'toolCallId', 'isError', 'reason', 'aborted']) {
        if (payload && payload[key] !== undefined) summary[key] = payload[key];
      }
      if (event === 'tool_execution_start') summary.args = payload?.args;
      log(event, summary);
      return undefined;
    });
  }
  pi.on('tool_result', (payload) => {
    const text = Array.isArray(payload.content)
      ? payload.content.map((item) => typeof item?.text === 'string' ? item.text : '').join('\n').slice(0, 4000)
      : undefined;
    log('tool_result', { toolName: payload.toolName, isError: payload.isError, toolCallId: payload.toolCallId, ...(text === undefined ? {} : { text }) });
    return undefined;
  });

  if (process.env.H1_SCENARIO === 'controls') {
    const API_PREFIX = 'jackice:subagents:v2:';
    let call = 0;
    const request = (method, params = {}, options = {}) => new Promise((resolve) => {
      const id = options.id ?? `ctl-${++call}`;
      const topic = `${API_PREFIX}reply:${id}`;
      const off = pi.events.on(topic, (payload) => {
        off?.();
        log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
        resolve(payload);
      });
      pi.events.emit(`${API_PREFIX}request`, {
        v: 2, callId: id, method, params,
        ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
        ...(options.token === undefined ? {} : { controllerToken: options.token }),
      });
    });
    pi.on('session_start', () => {
      setTimeout(() => void (async () => {
        const checks = {};
        try {
          const hello = await request('hello');
          const epoch = hello?.result?.epoch;
          const owner = await request('owner.open', { operationId: 'ctl-owner', nonce: 'ctl-nonce' }, { epoch });
          const token = owner?.result?.token;
          const mutate = (method, params, options = {}) => request(method, params, { ...options, epoch: options.epoch ?? epoch, token: options.token ?? token });
          const refOf = (reply) => reply?.result?.runId === undefined ? undefined : { runId: reply.result.runId, attemptId: reply.result.attemptId };

          const a = await mutate('spawn', { agent: 'oracle', task: 'H1_DELAY A', mode: 'background' });
          const aRef = refOf(a);
          const aInspect = await request('inspect', aRef);
          const aCancel = await mutate('cancel', { ...aRef, commandId: 'ctl-cancel-a' });
          const aCancelReplay = await mutate('cancel', { ...aRef, commandId: 'ctl-cancel-a' });
          const aWait = await request('wait', aRef);
          checks.cancelDelivered = ['delivered', 'accepted'].includes(aCancel?.result?.state);
          checks.cancelReplaySame = aCancelReplay?.result?.state === aCancel?.result?.state && aCancelReplay?.result?.ref?.runId === aRef?.runId;
          checks.cancelTerminal = aWait?.result?.state === 'cancelled';
          checks.inspectExact = aInspect?.ok === true && aInspect?.result?.attemptId === aRef?.attemptId;

          const b = await mutate('spawn', { agent: 'oracle', task: 'H1_DELAY B', mode: 'background' });
          const bRef = refOf(b);
          await new Promise((resolve) => setTimeout(resolve, 1000));
          const bSteer = await mutate('steer', { ...bRef, message: 'H1_STEER', commandId: 'ctl-steer-b' });
          const bSteerReplay = await mutate('steer', { ...bRef, message: 'H1_STEER', commandId: 'ctl-steer-b' });
          const bCancel = await mutate('cancel', { ...bRef, commandId: 'ctl-cancel-b' });
          const bWait = await request('wait', bRef);
          checks.steerDelivered = bSteer?.result?.state === 'delivered';
          checks.steerReplaySame = bSteerReplay?.result?.state === bSteer?.result?.state;
          checks.backgroundCancelled = bCancel?.result?.state === 'delivered' && bWait?.result?.state === 'cancelled';
          const bCleanup = await mutate('confirmCleanup', bRef);
          checks.cleanupConfirmed = bCleanup?.result?.cleanup === 'confirmed';
          const bResume = await mutate('resume', { ...bRef, task: 'H1_RESUME', mode: 'background' });
          const bResumeRef = refOf(bResume);
          const oldInspect = await request('inspect', bRef);
          const newInspect = await request('inspect', bResumeRef);
          checks.resumeNewAttempt = bResumeRef !== undefined && bResumeRef.attemptId !== bRef?.attemptId;
          checks.historicalInspect = oldInspect?.ok === true && oldInspect?.result?.attemptId === bRef?.attemptId;
          checks.newInspect = newInspect?.ok === true && newInspect?.result?.attemptId === bResumeRef?.attemptId;
          const oldAttemptControl = await mutate('cancel', { ...bRef, commandId: 'ctl-old-attempt' });
          checks.oldAttemptRejected = oldAttemptControl?.ok === true && oldAttemptControl?.result?.state === 'rejected'
            && oldAttemptControl?.result?.ref?.attemptId === bRef?.attemptId && oldAttemptControl?.result?.ref?.attemptId !== bResumeRef?.attemptId;
          if (bResumeRef !== undefined) await request('wait', bResumeRef);

          const c = await mutate('spawn', { agent: 'oracle', task: 'H1_TASK_OK', mode: 'foreground' });
          const cRef = refOf(c);
          const cWait = await request('wait', cRef);
          const reuse = await mutate('reuse', { ...cRef });
          const follow = await mutate('followUp', { ...cRef, task: 'H1_FOLLOW', mode: 'foreground' });
          checks.reuseCreated = reuse?.ok === true && reuse?.result?.runId !== cRef?.runId;
          checks.followUpCreated = follow?.ok === true && follow?.result?.attemptId !== cRef?.attemptId;
          const reuseRef = reuse?.result?.runId === undefined ? undefined : { runId: reuse.result.runId, attemptId: reuse.result.attemptId };
          const followRef = follow?.result?.runId === undefined ? undefined : { runId: follow.result.runId, attemptId: follow.result.attemptId };
          for (const ref of [bResumeRef, reuseRef, followRef]) {
            if (ref === undefined) continue;
            await request('wait', ref);
            await mutate('confirmCleanup', ref);
          }

          const dup = await mutate('spawn', { agent: 'oracle', task: 'H1_DELAY D', mode: 'background' }, { id: 'ctl-dup-spawn' });
          const dupReplay = await mutate('spawn', { agent: 'oracle', task: 'H1_DELAY D', mode: 'background' }, { id: 'ctl-dup-spawn' });
          checks.spawnLostAckReplay = dup?.result?.runId === dupReplay?.result?.runId && dupReplay?.ok === true;
          const dRef = refOf(dup);
          const stale = await mutate('cancel', { ...dRef, commandId: 'ctl-stale' }, { epoch: 'stale-epoch' });
          checks.staleEpochRejected = stale?.ok === false && stale?.error?.code === 'STALE_EPOCH';
          const noToken = await request('cancel', { ...dRef, commandId: 'ctl-no-token' }, { epoch });
          checks.ownerTokenRequired = noToken?.ok === false && noToken?.error?.code === 'FORBIDDEN';
          const reattach = await mutate('reattach', dRef);
          checks.reattachAttachedRejected = reattach?.ok === false && (reattach?.error?.code === 'ALREADY_ATTACHED' || reattach?.error?.code === 'REATTACH_FAILED');
          await mutate('cancel', { ...dRef, commandId: 'ctl-cancel-d' });
          await request('wait', dRef);
          const dCleanup = await mutate('confirmCleanup', dRef);
          checks.cleanupD = dCleanup?.result?.cleanup === 'confirmed';
          await mutate('owner.release', { token });
          const close = await mutate('owner.close', { token });
          checks.ownerClosed = close?.ok === true;
          log('controls_done', { checks });
        } catch (error) {
          log('controls_error', { message: String(error), checks });
        }
      })(), 800);
    });
  }

  if (process.env.H1_SCENARIO === 'a10') {
    const API_PREFIX = 'jackice:subagents:v2:';
    let call = 0;
    const request = (method, params = {}, options = {}) => new Promise((resolve) => {
      const id = options.id ?? `a10-${++call}`;
      const off = pi.events.on(`${API_PREFIX}reply:${id}`, (payload) => {
        off?.();
        log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
        resolve(payload);
      });
      pi.events.emit(`${API_PREFIX}request`, {
        v: 2, callId: id, method, params,
        ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
      });
    });
    pi.on('session_start', () => {
      setTimeout(() => void (async () => {
        const checks = {};
        try {
          const { readFileSync, writeFileSync } = await import('node:fs');
          const hello = await request('hello');
          const epoch = hello?.result?.epoch;
          checks.capability = hello?.result?.capabilities?.readOnlyArtifactInput === true;
          const inputId = process.env.H1_A10_INPUT_ID;
          const digest = process.env.H1_A10_INPUT_DIGEST;
          const artifactPath = process.env.H1_A10_ARTIFACT_PATH;
          const input = { id: inputId, digest };
          const op = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
          const first = await request('delegate', { operationId: op, goal: 'A10 input', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'Read the trusted input and return H1_CHILD_OK.', access: 'read', inputs: [input] }] }, { epoch });
          const ref = first?.result?.receipt?.members?.[0]?.ref;
          checks.accepted = first?.ok === true && typeof ref?.runId === 'string';
          const inspected = ref === undefined ? undefined : await request('inspect', ref);
          const inputPaths = inspected?.result?.inputPaths;
          checks.staged = Array.isArray(inputPaths) && inputPaths.length === 1;
          checks.stagedContent = checks.staged && readFileSync(inputPaths[0], 'utf8') === process.env.H1_A10_INPUT_TEXT;
          const waited = ref === undefined ? undefined : await request('wait', ref);
          checks.foreground = waited?.ok === true && waited?.result?.state === 'succeeded';
          const replay = await request('delegate', { operationId: op, goal: 'A10 input', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'Read the trusted input and return H1_CHILD_OK.', access: 'read', inputs: [input] }] }, { epoch });
          checks.replaySame = replay?.ok === true && replay?.result?.receipt?.members?.[0]?.ref?.runId === ref?.runId;
          writeFileSync(artifactPath, 'A10_TAMPERED\n');
          const tamperedNew = await request('delegate', { operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', goal: 'A10 tampered', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'return H1_CHILD_OK', access: 'read', inputs: [input] }] }, { epoch });
          checks.tamperRejected = tamperedNew?.ok === false && tamperedNew?.error?.code === 'CONFLICT';
          const traversal = await request('delegate', { operationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', goal: 'A10 traversal', mode: 'foreground', tasks: [{ agent: 'oracle', task: 'return H1_CHILD_OK', access: 'read', inputs: [{ id: '../escape.md', digest }] }] }, { epoch });
          checks.pathRejected = traversal?.ok === false && traversal?.error?.code === 'INVALID_REQUEST';
          writeFileSync(artifactPath, process.env.H1_A10_INPUT_TEXT);
          const background = await request('delegate', { operationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', goal: 'A10 background', mode: 'background', tasks: [{ agent: 'oracle', task: 'return H1_CHILD_OK', access: 'read', inputs: [input] }] }, { epoch });
          const backgroundRef = background?.result?.receipt?.members?.[0]?.ref;
          const backgroundWait = backgroundRef === undefined ? undefined : await request('wait', backgroundRef);
          const backgroundInspect = backgroundRef === undefined ? undefined : await request('inspect', backgroundRef);
          checks.background = background?.ok === true && backgroundWait?.ok === true && backgroundWait?.result?.state === 'succeeded' && Array.isArray(backgroundInspect?.result?.inputPaths);
          log('a10_done', { checks, ref, inputPaths });
        } catch (error) {
          log('a10_error', { message: String(error), checks });
        }
      })(), 800);
    });
  }

  if (process.env.H1_SCENARIO === 'crash' || process.env.H1_SCENARIO === 'crash-recover') {
    const API_PREFIX = 'jackice:subagents:v2:';
    let call = 0;
    const request = (method, params = {}, options = {}) => new Promise((resolve) => {
      const id = options.id ?? `crash-${++call}`;
      const off = pi.events.on(`${API_PREFIX}reply:${id}`, (payload) => {
        off?.();
        log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
        resolve(payload);
      });
      pi.events.emit(`${API_PREFIX}request`, {
        v: 2, callId: id, method, params,
        ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
        ...(options.token === undefined ? {} : { controllerToken: options.token }),
      });
    });
    pi.on('session_start', () => {
      setTimeout(() => void (async () => {
        const checks = {};
        try {
          const hello = await request('hello');
          const epoch = hello?.result?.epoch;
          const owner = await request('owner.open', { operationId: 'crash-owner', nonce: 'crash-nonce' }, { epoch });
          const token = owner?.result?.token;
          if (process.env.H1_SCENARIO === 'crash') {
            // 先写入一个会话锚点，确保 SIGKILL 后新父进程能恢复同一 branch。
            pi.sendMessage({ customType: 'h1-crash-anchor', content: 'H1_CRASH_ANCHOR', display: false }, { triggerTurn: true });
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const spawned = await request('spawn', { agent: 'oracle', task: 'H1_DELAY crash', mode: 'background' }, { epoch, token });
            const ref = { runId: spawned?.result?.runId, attemptId: spawned?.result?.attemptId };
            checks.spawnAccepted = spawned?.ok === true && typeof ref.runId === 'string' && typeof ref.attemptId === 'string';
            // 等执行已从 admission 进入持久 run 后再模拟父进程崩溃。
            await new Promise((resolve) => setTimeout(resolve, 1000));
            log('crash_spawned', { ...ref, checks });
            log('crash_ready', { ...ref, checks });
            return;
          }
          const ref = { runId: process.env.H1_CRASH_RUN_ID, attemptId: process.env.H1_CRASH_ATTEMPT_ID };
          const inspect = await request('inspect', ref);
          checks.exactInspect = inspect?.ok === true && inspect?.result?.runId === ref.runId && inspect?.result?.attemptId === ref.attemptId;
          let waited;
          for (let attempt = 0; attempt < 40; attempt += 1) {
            waited = await request('wait', ref);
            if (waited?.ok === true && ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(waited.result?.state)) break;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          checks.runTerminal = waited?.ok === true && waited?.result?.state === 'succeeded';
          checks.outputPreserved = typeof waited?.result?.output === 'string' && waited.result.output.includes('H1_CHILD_OK');
          const list = await request('list');
          checks.singleRun = list?.ok === true && Array.isArray(list.result) && list.result.filter((run) => run.runId === ref.runId).length === 1;
          const cleanup = await request('confirmCleanup', ref, { epoch, token });
          checks.cleanupConfirmed = cleanup?.ok === true && cleanup?.result?.cleanup === 'confirmed';
          await request('owner.release', { token }, { epoch, token });
          const closed = await request('owner.close', { token }, { epoch, token });
          checks.ownerClosed = closed?.ok === true;
          log('crash_recovered', { ref, checks });
        } catch (error) {
          log('crash_error', { message: String(error), checks });
        }
      })(), 1200);
    });
  }

  if (process.env.H1_SCENARIO === 'facade') {
    const API_PREFIX = 'jackice:subagents:v2:';
    let call = 0;
    const request = (method, params = {}) => new Promise((resolve) => {
      const id = `h1-${++call}`;
      const topic = `${API_PREFIX}reply:${id}`;
      const off = pi.events.on(topic, (payload) => {
        off?.();
        log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error });
        resolve(payload);
      });
      pi.events.emit(`${API_PREFIX}request`, { v: 2, callId: id, method, params });
    });
    pi.on('session_start', () => {
      setTimeout(() => void (async () => {
        try {
          const hello = await request('hello');
          const epoch = hello?.result?.epoch;
          const emit = (method, params, controllerToken) => new Promise((resolve) => {
            const id = `h1-${++call}`;
            const topic = `${API_PREFIX}reply:${id}`;
            const off = pi.events.on(topic, (payload) => { off?.(); log('facade_reply', { method, id, ok: payload?.ok, result: payload?.result, error: payload?.error }); resolve(payload); });
            pi.events.emit(`${API_PREFIX}request`, { v: 2, callId: id, method, params, epoch, ...(controllerToken === undefined ? {} : { controllerToken }) });
          });
          await emit('listAgents', { id: 'reviewer' });
          const delegateOperation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
          await emit('delegate', { operationId: delegateOperation, goal: 'H1 packed delegate', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Return H1_CHILD_OK.', access: 'read' }] });
          await emit('getByOperation', { operationId: delegateOperation });
          await emit('delegate', { operationId: delegateOperation, goal: 'H1 packed delegate', mode: 'foreground', tasks: [{ agent: 'reviewer', task: 'Return H1_CHILD_OK.', access: 'read' }] });
          if (process.env.H1_STAGE_SKILL_DIGEST !== undefined) {
            const stage = await emit('delegate', {
              operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              goal: 'H1 stage skill',
              mode: 'foreground',
              tasks: [{ agent: 'oracle', task: 'Return H1_CHILD_OK.', access: 'read', stageSkill: { id: process.env.H1_STAGE_SKILL_ID ?? 'workflow-tdd', contentDigest: process.env.H1_STAGE_SKILL_DIGEST } }],
            });
            const ref = stage?.result?.receipt?.members?.[0]?.ref;
            if (ref !== undefined) await emit('wait', ref);
          }
          const owner = await emit('owner.open', { operationId: 'h1-owner', nonce: 'h1-nonce' });
          const controllerToken = owner?.result?.token;
          const spawn = await emit('spawn', { agent: 'reviewer', task: 'Return H1_CHILD_OK.', mode: 'foreground' }, controllerToken);
          const runId = spawn?.result?.runId;
          if (typeof runId === 'string') {
            await emit('inspect', { runId });
            await emit('wait', { runId });
            await emit('owner.release', { token: 'invalid-token-for-negative' });
          }
          const background = await emit('spawn', { agent: 'reviewer', task: 'Return H1_CHILD_OK.', mode: 'background' }, controllerToken);
          const backgroundId = background?.result?.runId;
          if (typeof backgroundId === 'string') await emit('wait', { runId: backgroundId });
          log('facade_done', { runId, backgroundId });
        } catch (error) {
          log('facade_error', { message: String(error) });
        }
      })(), 800);
    });
  }
}
