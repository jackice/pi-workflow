// H3-03 scripted child provider: implement real green writes and review JSON.
export async function register(runtime, manifest) {
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
  const { appendFileSync, existsSync, writeFileSync } = await import('node:fs');
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  const promptOf = (context) => {
    const messages = Array.isArray(context?.messages) ? context.messages : [];
    const last = [...messages].reverse().find((message) => message?.role === 'user');
    return Array.isArray(last?.content) ? last.content.map((item) => item?.text ?? '').join('\n') : '';
  };
  let wrote = false;
  const reviewMarker = process.env.H3_REVIEW_FAIL_MARKER;
  const report = {
    version: 1,
    verdict: 'pass',
    dimensions: { spec: 'pass', quality: 'pass' },
    summary: 'scripted H3-03 review passed',
    findings: [],
  };
  faux.setResponses(Array.from({ length: 8 }, () => async (context) => {
    const task = String(manifest.task ?? '').length > 0 ? String(manifest.task) : promptOf(context);
    if (process.env.H3_CHILD_LOG) appendFileSync(process.env.H3_CHILD_LOG, `${JSON.stringify({ task, messages: context.messages?.map((message) => message.role) })}\n`);
    const isReview = /review|Review|审查/u.test(task);
    const isGreen = /\(green|green phase|Green|Fix calc|Add and export/iu.test(task);
    if (isReview) {
      if (process.env.H3_REVIEW_FAIL_ONCE === '1' && reviewMarker !== undefined && !existsSync(reviewMarker)) {
        writeFileSync(reviewMarker, 'failed-once\n');
        return fauxAssistantMessage(JSON.stringify({ ...report, verdict: 'fail', dimensions: { spec: 'fail', quality: 'fail' }, summary: 'scripted first review failure', findings: [{ severity: 'high', message: 'A23 forced review failure' }] }));
      }
      return fauxAssistantMessage(JSON.stringify(report));
    }
    if (!isGreen && !wrote && task.includes('multiply')) {
      wrote = true;
      return fauxAssistantMessage([
        fauxToolCall('write', { path: 'multiply.test.mjs', content: `import assert from 'node:assert/strict';\nimport * as calc from './calc.js';\ntry { assert.equal(calc.add(2, 3), 5, 'PREDECESSOR_ADD_NOT_RESTORED'); assert.equal(typeof calc.multiply, 'function', 'MULTIPLY_MISSING'); assert.equal(calc.multiply(3, 4), 12); assert.equal(calc.multiply(2, 5), 10); console.log('multiply pass'); } catch (error) { console.error(String(error.message)); process.exitCode = 1; }\n` }),
        fauxToolCall('write', { path: 'all-tests.mjs', content: `await import('./test.mjs');\nawait import('./multiply.test.mjs');\n` }),
      ], { stopReason: 'toolUse' });
    }
    if (isGreen && !wrote) {
      wrote = true;
      const content = task.includes('multiply')
        ? 'export const add = (a, b) => a + b;\nexport const multiply = (a, b) => a * b;\n'
        : 'export const add = (a, b) => a + b;\n';
      return fauxAssistantMessage([fauxToolCall('write', { path: 'calc.js', content })], { stopReason: 'toolUse' });
    }
    return fauxAssistantMessage('H3_03_CHILD_DONE');
  }));
}
