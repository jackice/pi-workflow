// H9 convergence child provider: deterministic implementer/reviewer for faux packed E2E.
export async function register(runtime, manifest) {
  const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(process.env.H1_PI_AI);
  const { appendFileSync, readFileSync, writeFileSync } = await import('node:fs');
  const log = (event, data = {}) => { if (process.env.H3_CHILD_LOG) appendFileSync(process.env.H3_CHILD_LOG, `${JSON.stringify({ event, ...data })}\n`); };
  const faux = fauxProvider({ provider: manifest.model.provider, api: 'faux', models: [{ id: manifest.model.id, reasoning: false }] });
  runtime.registerNativeProvider(faux.provider);
  const promptOf = (context) => {
    const messages = Array.isArray(context?.messages) ? context.messages : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role !== 'user') continue;
      const content = message.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) return content.map((item) => (typeof item?.text === 'string' ? item.text : '')).join('\n');
    }
    return '';
  };
  const seen = new Set();
  const reviewStateFile = process.env.H9_REVIEW_STATE;
  let reviewAttempts = 0;
  const passReview = JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'fixture review pass', findings: [] });
  const failReview = JSON.stringify({ version: 1, verdict: 'fail', dimensions: { spec: 'fail', quality: 'fail' }, summary: 'fixture review fail first', findings: [{ severity: 'high', message: 'fixture initial review failure' }] });
  const factory = async (context) => {
    const prompt = promptOf(context);
    const key = prompt.slice(0, 500);
    if (/independent fresh reviewer|Review package digest/iu.test(prompt)) {
      if (reviewStateFile !== undefined) {
        try { reviewAttempts = Number(JSON.parse(readFileSync(reviewStateFile, 'utf8')).count ?? 0); } catch { reviewAttempts = 0; }
      }
      reviewAttempts += 1;
      if (reviewStateFile !== undefined) {
        try { writeFileSync(reviewStateFile, JSON.stringify({ count: reviewAttempts })); } catch { /* 忽略状态写入失败 */ }
      }
      const verdict = process.env.H9_REVIEW_FAIL_FIRST === '1' && reviewAttempts === 1 ? 'fail' : 'pass';
      log('child_review', { verdict, attempt: reviewAttempts });
      return fauxAssistantMessage(verdict === 'pass' ? passReview : failReview);
    }
    if (seen.has(key)) return fauxAssistantMessage('DONE');
    seen.add(key);
    log('child_prompt', { prompt: prompt.slice(0, 300) });
    if (/Implement task task-b \(red/iu.test(prompt)) {
      return fauxAssistantMessage([
        fauxToolCall('write', { path: 'multiply.test.mjs', content: `import assert from 'node:assert/strict';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport * as calc from './calc.js';\nmkdirSync('.test-output', { recursive: true });\nconst report = { tests: [] };\ntry { assert.equal(calc.add(2, 3), 5, 'PREDECESSOR_ADD_NOT_RESTORED'); assert.equal(typeof calc.multiply, 'function', 'MULTIPLY_MISSING'); assert.equal(calc.multiply(3, 4), 12); assert.equal(calc.multiply(2, 5), 10); report.tests.push({ name: 'multiply-positive', status: 'passed' }); console.log('multiply pass'); } catch (error) { report.tests.push({ name: 'multiply-positive', status: 'failed', message: String(error.message) }); console.error(String(error.message)); process.exitCode = 1; }\nwriteFileSync('.test-output/multiply.json', JSON.stringify(report));\n` }),
        fauxToolCall('write', { path: 'all-tests.mjs', content: 'await import("./test.mjs");\nawait import("./multiply.test.mjs");\n' }),
      ], { stopReason: 'toolUse' });
    }
    if (/Implement task task-b \(green/iu.test(prompt)) {
      return fauxAssistantMessage([fauxToolCall('write', { path: 'calc.js', content: 'export const add = (a, b) => a + b;\nexport const multiply = (a, b) => a * b;\n' })], { stopReason: 'toolUse' });
    }
    if (/Implement task task-a \(green/iu.test(prompt)) {
      let current = '';
      try { current = readFileSync(process.cwd() + '/calc.js', 'utf8'); } catch { /* fixture */ }
      const content = current.includes('multiply') ? 'export const add = (a, b) => a + b;\nexport const multiply = (a, b) => a * b;\n' : 'export const add = (a, b) => a + b;\n';
      return fauxAssistantMessage([fauxToolCall('write', { path: 'calc.js', content })], { stopReason: 'toolUse' });
    }
    return fauxAssistantMessage('DONE');
  };
  faux.setResponses(Array.from({ length: 500 }, () => factory));
}
